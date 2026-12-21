// The party room: friends join once (the host lets each one in), the host
// picks a game, everyone plays it, and then everyone comes back here.

import { Link, passKey, makePartyCode, normalizePartyCode, gameUrl, partyUrl, shareUrl, NEARBY } from '../shared/fire.js';
import * as NR from '../shared/nearby.js';
import { setSession, session as nbSession, dropHub, savedHubCode } from '../shared/nearby-db.js';
import { getClientId } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { tallyWins, champion as champOf, topHtml, playersHtml, boardHtml, gamesHtml, modalHtml } from './view.js';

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
  busy: false, err: '', modal: null, status: { up: true, hostAway: false },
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
  if (kind === 'lobby') {
    // Top to bottom: Invite and Log off, players (with join requests), tonight's scores, games.
    $('#app').innerHTML = `<header id="top"></header>
      <section class="card" id="people"></section>
      <section class="card" id="board"></section>
      <section class="card" id="pick"></section>`;
  } else {
    $('#app').innerHTML = `<div class="top"><a class="home" href="../">← All games</a></div><h1>Party room</h1><p class="sub">Join once, play all night.</p><div id="body"></div>`;
  }
}

function draw() {
  if (S.screen === 'loading') { $('#app').dataset.kind = ''; $('#app').innerHTML = '<p class="loading">Loading…</p>'; return; }
  if (S.screen === 'lobby') return drawLobby();
  shell('form');
  const err = S.err ? `<p class="err">${esc(S.err)}</p>` : '';
  const nameField = `<label for="name">Your name</label><input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">`;
  let html = '';
  if (S.screen === 'start' && NEARBY) {
    html = offlineStartHtml(nameField, err);
  } else if (S.screen === 'start') {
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
        <p class="muted">The admin will get a message to let you in.</p>
        ${nameField}
        <button class="btn go wide" data-act="ask" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Asking…' : 'Ask to join'}</button>${err}
      </section>`;
  } else if (S.screen === 'asking') {
    html = `<section class="card stack center"><div class="big-emoji"><span class="spin">⏳</span></div>
        <h2>Waiting for the admin to let you in…</h2><p class="muted">Party ${esc(S.code)}. Keep this page open. If a game is on, the admin sees your request when it ends.</p>
        <button class="btn tiny" data-act="cancelAsk">Cancel</button></section>`;
  } else if (S.screen === 'denied') {
    html = `<section class="card stack center"><div class="big-emoji">🙅</div><h2>The admin didn't let you in</h2>
        <p class="muted">Check with them, then try again.</p><button class="btn" data-act="retry">Try again</button></section>`;
  } else if (S.screen === 'notfound') {
    html = `<section class="card stack center"><div class="big-emoji">🔍</div><h2>Party ${esc(S.code)} not found</h2>
        <p class="muted">Check the code with your admin. Parties close when everyone has left for 5 minutes, or 6 hours after they start.</p>
        <a class="btn" href="./">Start or join another party</a></section>`;
  } else if (S.screen === 'over') {
    const champ = champOf(S.results), tally = tallyWins(S.results);
    html = `<section class="card stack center"><div class="big-emoji">🎉</div><h2>That's a wrap!</h2>
        <p class="muted">The party's 6 hours are up.</p>
        ${champ ? `<p class="champ">👑 Champion of the night: <span>${esc(champ.names.join(' & '))}</span></p>
        <ul class="board">${tally.map(([n, w], i) => `<li><span class="crown">${i === 0 || w === tally[0][1] ? '👑' : i + 1}</span><span class="n">${esc(n)}</span><span>${w} win${w === 1 ? '' : 's'}</span></li>`).join('')}</ul>` : ''}
        <a class="btn go" href="./">Start a new party</a></section>`;
  } else if (S.screen === 'removed') {
    html = `<section class="card stack center"><div class="big-emoji">👋</div><h2>You're no longer in this party</h2>
        <p class="muted">The admin removed you, or the party closed.</p><a class="btn" href="./">Start or join another party</a></section>`;
  }
  put('body', html);
}

// ---------- offline parties (the app, no internet) ----------
const ago = (t) => Date.now() - t;
function offlineStartHtml(nameField, err) {
  const parties = [...NR.found.entries()].filter(([, p]) => ago(p.at) < 10 * 60000)
    .sort((a, b) => b[1].at - a[1].at);
  const list = parties.length
    ? `<ul class="nb-list">${parties.map(([ep, p]) => `<li><span class="nb-ic">🎉</span><span class="nb-who"><b>${esc(p.host)}'s party</b><small>Code ${esc(p.code)}</small></span><button class="btn blue" data-act="nbJoin" data-ep="${esc(ep)}" ${S.busy ? 'disabled' : ''}>Join</button></li>`).join('')}</ul>`
    : `<p class="muted nb-look"><span class="spin">📡</span> Looking for parties nearby…</p>`;
  const perm = S.nbPerm === false
    ? `<p class="err">Party Games needs the Nearby devices permission to find phones next to you. <button class="btn tiny" data-act="nbPerm">Allow</button></p>` : '';
  return `<section class="card stack"><h2>📡 Offline party</h2>
      <p class="muted">No internet needed. Phones in the same room find each other over Bluetooth and Wi-Fi. Keep everyone close to the host's phone.</p>
      ${nameField}${perm}
      ${S.mine ? `<button class="btn go wide" data-act="resume">Go back to your party ${esc(S.mine.code)}</button>
        <p class="muted small">It's still saved on this phone. <button class="btn tiny" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Starting…' : 'Start a new one instead'}</button></p>`
      : `<button class="btn go wide" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Starting…' : 'Start a party'}</button>`}${err}
    </section>
    <section class="card stack"><h2>Join a party nearby</h2>${list}
      <p class="muted small">Don't see it? Make sure the host has started the party and Bluetooth is on.</p>
    </section>`;
}

/** Look for parties nearby while the start screen is open. */
async function nbLook() {
  if (!NEARBY || S.screen !== 'start') return;
  S.nbPerm = await NR.ensurePermissions();
  if (!S.nbPerm) { render(); return; }
  try { await NR.discover(); } catch (e) { S.err = "Couldn't look for parties. Turn on Bluetooth and try again."; }
  render();
}
if (NEARBY) {
  NR.on((e) => { if ((e.type === 'found' || e.type === 'lost') && S.screen === 'start') render(); });
  setInterval(() => { if (S.screen === 'start') render(); }, 3000);
}

async function nbJoin(ep) {
  const p = NR.found.get(ep);
  if (!p || !readName() || S.busy) return;
  setSession({ code: p.code, hub: false, ep, name: S.name });
  S.code = p.code; S.err = ''; S.autoAsk = true;
  openCode();
}

/** Leave an offline party: stop the radio once the last words have gone out. */
function nbLeave(ended) {
  const hub = nbSession()?.hub;
  setTimeout(() => {
    NR.reset();
    if (hub || ended) dropHub();
    setSession(null);
  }, hub ? 1200 : 300);
}

function drawLobby() {
  shell('lobby');
  const L = S.link, meta = S.meta || {}, isHost = L?.role === 'host';
  const host = S.members[meta.host];
  const champ = champOf(S.results);
  put('top', topHtml({ code: S.code, isHost, st: S.status }));
  put('people', playersHtml({ members: S.members, requests: S.requests, me: L?.uid, hostUid: meta.host, isHost, champNames: champ?.names }));
  put('board', boardHtml(S.results));
  const wait = waitingFor() === `${S.code}:${meta.round}` && meta.game !== 'lobby';
  put('pick', gamesHtml({ isHost, game: meta.game, wait, hostName: host?.name, expired: S.expired }));
  drawModal(isHost);
}

/** Pop-ups in the party's own style (never the browser's confirm boxes). */
function drawModal(isHost = S.link?.role === 'host') {
  const m = S.modal;
  // A pop-up about a player closes if that player has gone, or if this device is no longer the admin.
  if (m && (m.kind === 'mkhost' || m.kind === 'kick') && (!isHost || !S.members[m.uid])) S.modal = null;
  const root = $('#modal');
  if (!S.modal) { root.hidden = true; root.innerHTML = ''; last.delete('modalBody'); return; }
  const k = S.modal;
  const html = modalHtml(k.kind, { code: S.code, qr: k.kind === 'invite' && !NEARBY ? qrSvg(shareUrl(S.code)) : '', isHost, name: S.members[k.uid]?.name, offline: NEARBY, hub: NEARBY && !!nbSession()?.hub });
  if (root.hidden || last.get('modalBody') !== html) {
    root.innerHTML = `<div class="mcard" role="dialog" aria-modal="true">${html}</div>`;
    last.set('modalBody', html);
    root.hidden = false;
    root.querySelector('.pill.go, .pill.danger, .pill')?.focus({ preventScroll: true });
  }
}
function openModal(kind, uid) { S.modal = { kind, uid }; drawModal(); }
function closeModal() { S.modal = null; drawModal(); }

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
        if (role === 'host' && old === 'client') toast(S.link?.owner() === S.link?.uid ? 'Welcome back! You are the admin again.' : 'You are the admin now.', 4000);
        else if (role === 'client' && old === 'host') toast(S.handing ? `${S.members[S.meta?.host]?.name || 'They'} is the admin now.` : 'Someone else is the admin now.', 4000);
        else if (role === old && role === 'client') toast(`${S.members[S.meta?.host]?.name || 'Someone'} is the admin now.`, 3500);
        S.handing = false;
        render();
      },
      status: (st) => { S.status = st; render(); },
      gone: () => { S.modal = null; drawModal(false); const over = S.link && S.link.timeLeft() <= 0; S.link?.close(); S.link = null; S.screen = over ? 'over' : 'removed'; render(); },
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
    if (S.autoAsk) { S.autoAsk = false; render(); return ask(); }
    // Offline, players only come back here from a game: if we're not in the party any more, it ended.
    if (NEARBY) S.screen = 'removed';
  } catch (e) { S.screen = NEARBY && !nbSession()?.hub ? 'start' : 'ask'; S.err = e.message; if (S.screen === 'start') nbLook(); }
  render();
}

async function create() {
  if (!readName() || S.busy) return;
  if (NEARBY) return createOffline();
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

/** Start an offline party: this phone holds it and the others connect to it. */
async function createOffline() {
  S.busy = true; S.err = ''; render();
  try {
    if (!(await NR.ensurePermissions())) { S.nbPerm = false; throw new Error('Allow Nearby devices so friends can find your party.'); }
    await NR.stopDiscovery();
    if (S.mine) { dropHub(); S.mine = null; }
    S.code = makePartyCode();
    setSession({ code: S.code, hub: true });
    const L = newLink();
    if (await L.create('offline')) { S.busy = false; return enterLobby(); }
    throw new Error("Couldn't start the party. Try again.");
  } catch (e) { S.err = e.message || String(e); }
  setSession(null);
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
  if (NEARBY) {
    const code = savedHubCode();
    if (code && S.screen === 'start') { S.mine = { code }; render(); }
    return;
  }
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
    case 'nbJoin': nbJoin(t.dataset.ep); break;
    case 'nbPerm': nbLook(); break;
    case 'share': shareLink(shareUrl(S.code), 'Join my party').then((r) => { if (r === 'copied') toast('Link copied'); }); break;
    case 'copy': if (await copyText(shareUrl(S.code))) toast('Link copied'); break;
    case 'invite': openModal('invite'); break;
    case 'logoff': openModal('logoff'); break;
    case 'closeModal': closeModal(); break;
    case 'yes': case 'no': {
      const uid = t.dataset.uid;
      L?.answer(uid, S.requests[uid] || {}, t.dataset.act === 'yes');
      break;
    }
    case 'mkhost': case 'kick': openModal(t.dataset.act, t.dataset.uid); break;
    case 'doMkhost': {
      const uid = S.modal?.uid, m = S.members[uid];
      closeModal();
      if (!m || !L) break;
      S.handing = true;
      if (!(await L.giveHost(uid))) { S.handing = false; toast(`Couldn't make ${m.name} the admin. Are they still here?`); }
      break;
    }
    case 'doKick': {
      const uid = S.modal?.uid;
      closeModal();
      if (uid && S.members[uid]) L?.kick(uid);
      break;
    }
    case 'pick': {
      if (L?.role === 'host') { L.setGame(t.dataset.g); return; }
      if (t.dataset.g === S.meta?.game) { try { sessionStorage.removeItem('pg_wait'); } catch {} location.assign(gameUrl(S.meta.game, S.code)); }
      break;
    }
    case 'tryJoin': try { sessionStorage.removeItem('pg_wait'); } catch {} follow(); break;
    case 'doLogoff':
      closeModal(); L?.close(); S.link = null; localStorage.removeItem(LAST_STORE);
      if (NEARBY) { nbLeave(false); setTimeout(() => location.assign('../'), 1300); break; }
      location.assign('../'); break;
    case 'doEnd':
      closeModal();
      if (L?.role === 'host' || (NEARBY && nbSession()?.hub)) await endParty(L);
      L?.close(); S.link = null; localStorage.removeItem(LAST_STORE);
      if (NEARBY) { nbLeave(true); setTimeout(() => location.assign('../'), 1300); break; }
      location.assign('../');
      break;
    case 'resume':
      S.code = S.mine.code; S.mine = null;
      if (NEARBY) setSession({ code: S.code, hub: true });
      openCode(); break;
    default:
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { closeModal(); return; }
  if (e.key !== 'Enter') return;
  if (e.target.id === 'code') $('[data-act="goCode"]')?.click();
  else if (e.target.id === 'pass' || (e.target.id === 'name' && S.screen === 'start')) create();
  else if (e.target.id === 'name' && S.screen === 'ask') ask();
});

$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

/** End the party for everyone. Offline, the hub phone can end it even when someone else is the admin. */
async function endParty(L) {
  if (L.role === 'host') return L.end();
  const { ref, remove } = await import('../shared/nearby-db.js');
  return remove(ref(null, `rooms/${S.code}`)).catch(() => {});
}

// ---------- boot ----------
if (NEARBY && S.code && !nbSession()) { S.code = ''; } // an old link: offline parties are joined from the list
if (S.code) openCode();
else { S.screen = 'start'; render(); checkMine(); nbLook(); }
window.__party = S;
