// The party room: friends join once (the host lets each one in), the host
// picks a game, everyone plays it, and then everyone comes back here.

import { Link, passKey, makePartyCode, normalizePartyCode, gameUrl, partyUrl } from '../shared/fire.js';
import { getClientId } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';

const GAMES = [
  { id: 'cards', name: 'Color Clash', em: '🃏', blurb: 'Match colors, empty your hand', bg: '#ff2bd6' },
  { id: 'draw', name: 'Doodlebop', em: '✏️', blurb: 'Draw it, guess it', bg: '#2bb673' },
  { id: 'emoji', name: 'Emoji Movie Guess', em: '🍿', blurb: 'Name the movie from emojis', bg: '#e63946' },
  { id: 'ludo', name: 'Ludo Knights', em: '⚔️', blurb: 'Race your knights home', bg: '#8f1d16' },
  { id: 'odd', name: 'Odd One Out', em: '🕵', blurb: 'Find the imposter', bg: '#2a2626' },
  { id: 'stat', name: 'Stat Attack', em: '⚡', blurb: 'Pick your best stat, win the cards', bg: '#6e1420' },
  { id: 'snakes', name: 'Dice Quest', em: '🎲', blurb: 'Race to the finish on 3 boards', bg: '#1f7a43' },
  { id: 'tycoon', name: 'Tycoon Town', em: '🏙️', blurb: 'Buy streets, build, collect rent', bg: '#1e3a8a' },
];
const gameName = (id) => GAMES.find((g) => g.id === id)?.name || 'a game';
const AV = ['#ff5a36', '#2f80ff', '#2bb673', '#7c5cff', '#ff4d9d', '#f0a500', '#00a8a8', '#8f1d16'];
const KEY_STORE = 'pg_party_key';
const LAST_STORE = 'pg_party_last'; // the last party this device was in

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function toast(t, ms = 3000) {
  const el = document.createElement('div');
  el.className = 'toast'; el.textContent = t;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), ms);
}

const S = {
  screen: 'loading', // start | ask | asking | denied | notfound | lobby | removed
  code: normalizePartyCode(new URLSearchParams(location.search).get('code')),
  name: localStorage.getItem('pg_name') || '',
  link: null, meta: null, members: {}, requests: {}, results: [],
  busy: false, err: '', showQr: false, status: { up: true, hostAway: false },
};

function saveName(n) {
  S.name = n;
  localStorage.setItem('pg_name', n);
  try { localStorage.setItem('doodlebop.name', JSON.stringify(n)); } catch {}
}
function readName(id = 'name') {
  const n = ($('#' + id)?.value || S.name).trim().slice(0, 16);
  if (!n) { S.err = 'Type your name first.'; render(); $('#' + id)?.focus(); return null; }
  saveName(n);
  return n;
}
const waitingFor = () => { try { return sessionStorage.getItem('pg_wait'); } catch { return null; } };

// ---------- rendering (each part only redraws when its HTML changes) ----------
const last = new Map();
function put(id, html) {
  const el = document.getElementById(id);
  if (!el || last.get(id) === html) return;
  last.set(id, html);
  el.innerHTML = html;
}
let frame = 0;
function render() {
  if (frame) return;
  frame = requestAnimationFrame(() => { frame = 0; draw(); });
}

function shell(kind) {
  if ($('#app').dataset.kind === kind) return;
  $('#app').dataset.kind = kind;
  last.clear();
  const top = `<div class="top"><a class="home" href="../">← All games</a><span id="status"></span></div>`;
  if (kind === 'lobby') {
    $('#app').innerHTML = `${top}<h1>Party room</h1><p class="sub" id="sub"></p>
      <section class="card" id="invite"></section>
      <section class="card requests" id="reqs" hidden></section>
      <section class="card" id="people"></section>
      <section class="card" id="pick"></section>
      <section class="card" id="board"></section>
      <div class="center" id="leave"></div>`;
  } else {
    $('#app').innerHTML = `${top}<h1>Party room</h1><p class="sub">Join once, play all night.</p><div id="body"></div>`;
  }
}

function draw() {
  if (S.screen === 'loading') { $('#app').dataset.kind = ''; $('#app').innerHTML = '<p class="loading">Loading…</p>'; return; }
  if (S.screen === 'lobby') return drawLobby();
  shell('form');
  const err = S.err ? `<p class="err">${esc(S.err)}</p>` : '';
  const nameField = `<label for="name">Your name</label><input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">`;
  let html = '';
  if (S.screen === 'start') {
    const saved = localStorage.getItem(KEY_STORE);
    html = `<section class="card stack"><h2>🎉 Start a party</h2>
        <p class="muted">You'll get a party code to share. You let each friend in, then pick the games.</p>
        ${nameField}
        <label for="pass">Group passcode</label>
        ${saved && !S.changeKey ? `<p class="ok">✓ Passcode saved on this device <button class="btn tiny" data-act="changeKey">Change</button></p>` : `<input class="field" id="pass" type="password" placeholder="Only your group knows it" autocomplete="current-password">`}
        ${S.mine ? `<button class="btn go wide" data-act="resume">Go back to your party ${esc(S.mine.code)}</button>
          <p class="muted small">It's still open. <button class="btn tiny" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Starting…' : 'Start a new one instead'}</button></p>`
        : `<button class="btn go wide" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Starting…' : 'Start the party'}</button>`}${err}
      </section>
      <section class="card stack"><h2>Join a party</h2>
        <div class="row"><input class="field code-field grow" id="code" maxlength="8" placeholder="CODE" autocapitalize="characters" autocomplete="off"><button class="btn blue" data-act="goCode">Join</button></div>
      </section>`;
  } else if (S.screen === 'ask') {
    html = `<section class="card stack"><h2>Join party ${esc(S.code)}</h2>
        <p class="muted">The host will get a message to let you in.</p>
        ${nameField}
        <button class="btn go wide" data-act="ask" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Asking…' : 'Ask to join'}</button>${err}
      </section>`;
  } else if (S.screen === 'asking') {
    html = `<section class="card stack center"><div class="big-emoji"><span class="spin">⏳</span></div>
        <h2>Waiting for the host to let you in…</h2><p class="muted">Party ${esc(S.code)}. Keep this page open. If a game is on, the host sees your request when it ends.</p>
        <button class="btn tiny" data-act="cancelAsk">Cancel</button></section>`;
  } else if (S.screen === 'denied') {
    html = `<section class="card stack center"><div class="big-emoji">🙅</div><h2>The host didn't let you in</h2>
        <p class="muted">Check with them, then try again.</p><button class="btn" data-act="retry">Try again</button></section>`;
  } else if (S.screen === 'notfound') {
    html = `<section class="card stack center"><div class="big-emoji">🔍</div><h2>Party ${esc(S.code)} not found</h2>
        <p class="muted">Check the code with your host. Parties close when everyone has left for 5 minutes, or 6 hours after they start.</p>
        <a class="btn" href="./">Start or join another party</a></section>`;
  } else if (S.screen === 'over') {
    const champ = champion(), tally = tallyWins();
    html = `<section class="card stack center"><div class="big-emoji">🎉</div><h2>That's a wrap!</h2>
        <p class="muted">The party's 6 hours are up.</p>
        ${champ ? `<p class="champ">👑 Champion of the night: <span>${esc(champ.names.join(' & '))}</span></p>
        <ul class="board">${tally.map(([n, w], i) => `<li><span class="crown">${i === 0 || w === tally[0][1] ? '👑' : i + 1}</span><span class="n">${esc(n)}</span><span>${w} win${w === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : ''}
        <a class="btn go" href="./">Start a new party</a></section>`;
  } else if (S.screen === 'removed') {
    html = `<section class="card stack center"><div class="big-emoji">👋</div><h2>You're no longer in this party</h2>
        <p class="muted">The host removed you, or the party closed.</p><a class="btn" href="./">Start or join another party</a></section>`;
  }
  put('body', html);
  put('status', '');
}

function drawLobby() {
  shell('lobby');
  const L = S.link, meta = S.meta || {}, isHost = L?.role === 'host';
  const host = S.members[meta.host];
  const st = S.status;
  put('status', `<span class="status ${st.up && !st.hostAway ? '' : 'warn'}"><i></i>${!st.up ? 'Reconnecting…' : st.hostAway ? 'Host is away…' : isHost ? 'You are the host' : 'Connected'}</span>`);
  put('sub', isHost ? 'Share the code, let your friends in, then pick a game.' : `Hosted by ${esc(host?.name || 'the host')}.`);

  const url = partyUrl(S.code);
  put('invite', `<div class="codebox"><div class="code-big">${esc(S.code)}</div>
      ${S.showQr ? `<div class="qr">${qrSvg(url)}</div>` : ''}</div>
    <div class="row" style="justify-content:center;margin-top:14px">
      <button class="btn go" data-act="share">Share invite</button>
      <button class="btn" data-act="copy">Copy link</button>
      <button class="btn" data-act="qr">${S.showQr ? 'Hide QR' : 'Show QR'}</button></div>`);

  const pending = Object.entries(S.requests).filter(([, r]) => r && r.ok === undefined);
  const reqEl = $('#reqs');
  reqEl.hidden = !(isHost && pending.length);
  put('reqs', isHost && pending.length ? `<h2>🔔 Wants to join</h2>${pending.map(([uid, r]) => `<div class="req"><b>${esc(r.name || 'Player')}</b>
      <button class="btn tiny green" data-act="yes" data-uid="${esc(uid)}">✅ Let in</button>
      <button class="btn tiny" data-act="no" data-uid="${esc(uid)}">❌ No</button></div>`).join('')}` : '');

  const people = Object.entries(S.members).sort((a, b) => (a[1].joined || 0) - (b[1].joined || 0));
  const champ = champion();
  put('people', `<h2>👥 In the party (${people.length})</h2><ul class="people">${people.map(([uid, m], i) => `<li class="person ${m.online ? '' : 'off'}">
      <span class="av" style="background:${AV[i % AV.length]}">${esc((m.name || '?')[0].toUpperCase())}</span>
      <span class="nm">${esc(m.name)}${uid === L.uid ? ' (you)' : ''}</span>
      <span class="tag">${uid === meta.host ? '🏠' : ''}${champ && champ.names.includes(m.name) ? '👑' : ''}${m.online ? '' : ' away'}</span>
      ${isHost && uid !== L.uid && m.online ? `<button class="btn tiny mkhost" data-act="mkhost" data-uid="${esc(uid)}" aria-label="Make ${esc(m.name)} the host">🏠 Make host</button>` : ''}
      ${isHost && uid !== L.uid ? `<button class="kick" data-act="kick" data-uid="${esc(uid)}" aria-label="Remove ${esc(m.name)}">×</button>` : ''}</li>`).join('')}</ul>
    ${isHost && people.length > 1 ? `<p class="muted small">If you leave or lose connection, the next player becomes host on their own after about 15 seconds.${L.owner() === L.uid ? ' When you come back, you get hosting back.' : ''}</p>` : ''}`);

  const wait = waitingFor() === `${S.code}:${meta.round}` && meta.game !== 'lobby';
  if (S.expired) {
    put('pick', `<h2>⏰ The party is over</h2><p class="muted">The party's 6 hours are up. Here are the final scores. ${isHost ? 'The room closes in a minute.' : ''}</p><a class="btn go" href="./">Start a new party</a>`);
  } else
  put('pick', `<h2>🎮 ${isHost ? 'Pick a game' : 'Games'}</h2>
    <div class="games">${GAMES.map((g) => `<button class="pick ${meta.game === g.id ? 'on' : ''}" style="background:${g.bg}" data-act="pick" data-g="${g.id}" ${isHost || wait ? '' : 'disabled'}>
      <span class="em">${g.em}</span><b>${esc(g.name)}</b><small>${esc(g.blurb)}</small></button>`).join('')}</div>
    ${wait ? `<p class="waitnote">A game of ${esc(gameName(meta.game))} is on. You'll be in the next one. <button class="btn tiny" data-act="tryJoin">Try to join</button></p>`
      : isHost ? '' : `<p class="waitnote">Waiting for ${esc(host?.name || 'the host')} to pick a game…</p>`}`);

  put('leave', isHost ? '<button class="btn tiny" data-act="end">End party for everyone</button>' : '<button class="btn tiny" data-act="leave">Leave party</button>');
  const tally = tallyWins();
  put('board', `<h2>🏆 Tonight's scores</h2>${tally.length ? `${champ ? `<p class="champ">👑 Champion of the night: <span>${esc(champ.names.join(' & '))}</span></p>` : ''}
    <ul class="board">${tally.map(([n, w], i) => `<li><span class="crown">${i === 0 || w === tally[0][1] ? '👑' : i + 1}</span><span class="n">${esc(n)}</span><span>${w} win${w === 1 ? '' : 's'}</span></li>`).join('')}</ul>
    <ol class="history">${S.results.slice(-6).reverse().map((r) => `<li>${esc(gameName(r.g))}: ${esc(r.n)}</li>`).join('')}</ol>`
    : '<p class="muted">Win a game to get on the board.</p>'}`);
}

function tallyWins() {
  const t = new Map();
  for (const r of S.results) for (const n of String(r.n || '').split(/\s*(?:,|&)\s*/)) if (n) t.set(n, (t.get(n) || 0) + 1);
  return [...t.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
function champion() {
  const t = tallyWins();
  if (!t.length) return null;
  return { names: t.filter(([, w]) => w === t[0][1]).map(([n]) => n), wins: t[0][1] };
}

// ---------- party link ----------
function newLink() {
  S.link?.close();
  S.link = new Link({
    code: S.code, chan: 'lobby', cid: getClientId(), name: S.name,
    h: {
      meta: (m) => { S.meta = m; follow(); render(); },
      members: (m) => { S.members = m; render(); },
      requests: (r) => {
        const fresh = Object.entries(r).filter(([u, x]) => x && x.ok === undefined && !(u in S.requests && S.requests[u]?.ok === undefined));
        S.requests = r; render();
        if (fresh.length) { toast(`🔔 ${fresh.map(([, x]) => x.name).join(', ')} wants to join`); try { navigator.vibrate?.(120); } catch {} }
      },
      results: (list) => { S.results = list; render(); },
      role: (role, old) => {
        if (role === 'host' && old === 'client') toast(S.link?.owner() === S.link?.uid ? 'Welcome back! You are the host again.' : 'You are the host now.', 4000);
        else if (role === 'client' && old === 'host') toast(S.handing ? `${S.members[S.meta?.host]?.name || 'They'} is the host now.` : 'Someone else is hosting now.', 4000);
        else if (role === old && role === 'client') toast(`${S.members[S.meta?.host]?.name || 'Someone'} is the host now.`, 3500);
        S.handing = false;
        render();
      },
      status: (st) => { S.status = st; render(); },
      gone: () => { const over = S.link && S.link.timeLeft() <= 0; S.link?.close(); S.link = null; S.screen = over ? 'over' : 'removed'; render(); },
      expired: () => { if (!S.expired) { S.expired = true; render(); } },
    },
  });
  return S.link;
}

/** When a game is on, everyone goes to it (unless we were told to wait for the next one). */
function follow() {
  const m = S.meta;
  if (!m || S.screen !== 'lobby' || m.game === 'lobby') return;
  if (waitingFor() === `${S.code}:${m.round}`) return;
  S.leaving = true;
  location.assign(gameUrl(m.game, S.code));
}

async function enterLobby() {
  S.screen = 'lobby';
  localStorage.setItem(LAST_STORE, S.code);
  history.replaceState(null, '', partyUrl(S.code));
  keepAwake(true);
  render();
  follow();
}

async function openCode() {
  S.screen = 'loading'; render();
  const L = newLink();
  try {
    if (await L.enter()) return enterLobby();
    S.screen = 'ask';
  } catch (e) { S.screen = 'ask'; S.err = e.message; }
  render();
}

async function create() {
  if (!readName() || S.busy) return;
  let key = S.changeKey ? null : localStorage.getItem(KEY_STORE);
  const pass = $('#pass')?.value;
  if (!key) {
    if (!pass || !pass.trim()) { S.err = 'Type the group passcode.'; render(); $('#pass')?.focus(); return; }
    key = await passKey(pass);
  }
  S.busy = true; S.err = ''; render();
  try {
    if (S.mine) await endOld(S.mine.code);
    for (let i = 0; i < 3; i++) {
      S.code = makePartyCode();
      const L = newLink();
      if (await L.create(key)) {
        localStorage.setItem(KEY_STORE, key);
        S.changeKey = false;
        S.busy = false;
        return enterLobby();
      }
      // Denied: almost always a wrong passcode (codes rarely clash).
      if (i === 0) { S.err = "That passcode isn't right. Ask your group for it."; localStorage.removeItem(KEY_STORE); S.changeKey = true; break; }
    }
  } catch (e) { S.err = e.message || String(e); }
  S.link?.close(); S.link = null; S.code = '';
  S.busy = false; render();
}

/** Close a party this device hosts (when starting a fresh one). */
async function endOld(code) {
  const L = new Link({ code, chan: 'lobby', cid: getClientId(), name: S.name, h: {} });
  try { if (await L.enter()) { await waitRole(L); await L.end(); } } catch {}
  L.close();
  S.mine = null;
  localStorage.removeItem(LAST_STORE);
}
function waitRole(L) {
  return new Promise((res) => { const t0 = Date.now(); const k = () => (L.role || Date.now() - t0 > 3000 ? res() : setTimeout(k, 50)); k(); });
}

/** Is the last party this device hosted still open? */
async function checkMine() {
  const code = localStorage.getItem(LAST_STORE);
  if (!code) return;
  const L = new Link({ code, chan: 'lobby', cid: getClientId(), name: S.name, h: {} });
  const m = await L.peek();
  if (m && m.host === L.uid && S.screen === 'start') { S.mine = { code }; render(); }
}

async function ask() {
  if (!readName() || S.busy) return;
  S.busy = true; S.err = ''; render();
  try {
    const L = newLink();
    const res = await L.request(() => { S.busy = false; S.screen = 'asking'; render(); });
    S.busy = false;
    if (res === 'none') { S.screen = 'notfound'; render(); return; }
    if (res !== true) { if (S.screen === 'asking') { S.screen = 'denied'; render(); } return; }
    const L2 = newLink();
    if (await L2.enter()) return enterLobby();
    S.screen = 'denied';
  } catch (e) { S.busy = false; S.err = e.message || String(e); S.screen = 'ask'; }
  render();
}

// ---------- clicks ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const L = S.link;
  switch (t.dataset.act) {
    case 'create': create(); break;
    case 'changeKey': S.changeKey = true; render(); break;
    case 'goCode': {
      const c = normalizePartyCode($('#code').value);
      if (!c) { $('#code').focus(); return; }
      readName();
      S.code = c; S.err = ''; openCode(); break;
    }
    case 'ask': ask(); break;
    case 'cancelAsk': S.link?.close(); S.link = null; S.screen = 'ask'; render(); break;
    case 'retry': S.screen = 'ask'; S.err = ''; render(); break;
    case 'share': shareLink(partyUrl(S.code), 'Join my party').then((r) => { if (r === 'copied') toast('Link copied'); }); break;
    case 'copy': if (await copyText(partyUrl(S.code))) toast('Link copied'); break;
    case 'qr': S.showQr = !S.showQr; render(); break;
    case 'yes': case 'no': {
      const uid = t.dataset.uid;
      L?.answer(uid, S.requests[uid] || {}, t.dataset.act === 'yes');
      break;
    }
    case 'mkhost': {
      const m = S.members[t.dataset.uid];
      if (!m || !L || !confirm(`Make ${m.name} the host? They will pick the games and let people in.`)) break;
      S.handing = true;
      if (!(await L.giveHost(t.dataset.uid))) { S.handing = false; toast(`Couldn't hand over. Is ${m.name} still here?`); }
      break;
    }
    case 'kick': {
      const m = S.members[t.dataset.uid];
      if (m && confirm(`Remove ${m.name} from the party?`)) L?.kick(t.dataset.uid);
      break;
    }
    case 'pick': {
      if (L?.role === 'host') { L.setGame(t.dataset.g); return; }
      if (t.dataset.g === S.meta?.game) { try { sessionStorage.removeItem('pg_wait'); } catch {} location.assign(gameUrl(S.meta.game, S.code)); }
      break;
    }
    case 'tryJoin': try { sessionStorage.removeItem('pg_wait'); } catch {} follow(); break;
    case 'leave': if (confirm('Leave this party?')) { L?.close(); S.link = null; localStorage.removeItem(LAST_STORE); location.assign('../'); } break;
    case 'end':
      if (confirm('End the party for everyone? Tonight\'s scores will be cleared.')) {
        await L?.end(); L?.close(); S.link = null; localStorage.removeItem(LAST_STORE); location.assign('../');
      }
      break;
    case 'resume': S.code = S.mine.code; S.mine = null; openCode(); break;
    default:
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'code') $('[data-act="goCode"]')?.click();
  else if (e.target.id === 'pass' || (e.target.id === 'name' && S.screen === 'start')) create();
  else if (e.target.id === 'name' && S.screen === 'ask') ask();
});

// ---------- boot ----------
if (S.code) openCode();
else { S.screen = 'start'; render(); checkMine(); }
window.__party = S;
