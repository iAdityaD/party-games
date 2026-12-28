import { Room, makeCode } from './net.js';
import { HostGame } from './game.js';
import { Board } from './board.js';
import { celebrate as sharedCelebrate } from '../../shared/celebrate.js';
import { SETS, SET_IDS } from './words.js';
import { seatsHtml, inviteBody, readyCount } from '../../shared/lobby.js';
import { askLeave, initial } from '../../shared/ui.js';
const ALL_WORDS = [...new Set(SET_IDS.flatMap((id) => SETS[id].words))];

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const AVATAR_COLORS = ['#ff6b35', '#f7b801', '#3bb273', '#1fb5a8', '#3a86ff', '#8338ec', '#ff3e9a', '#7a4b2a'];
const INK = ['#22223b', '#ffffff', '#8d99ae', '#e63946', '#ff6b35', '#f7b801', '#ffe66d', '#3bb273', '#1fb5a8', '#3a86ff', '#1d3557', '#8338ec', '#ff8fab', '#7a4b2a', '#d4a373'];
const SIZES = [4, 8, 16, 30];

// ---------- identity ----------
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem('doodlebop.' + k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('doodlebop.' + k, JSON.stringify(v)); } catch { } },
};
// Same player id as the other games (and the party), so the party knows who you are.
let pid = localStorage.getItem('pg_cid');
if (!pid) { pid = 'c' + (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : String(Math.random()).slice(2)).slice(0, 10); localStorage.setItem('pg_cid', pid); }
const me = { name: store.get('name', ''), color: store.get('color', AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)]) };

// ---------- app state ----------
let room = null;
let game = null;      // HostGame while I'm the host
let view = null;      // latest state from the host
let mode = null;      // 'host' | 'client' | 'practice'
let deadlineAt = 0;   // local clock time the current phase ends
let phaseTotal = 1;
let lastTurnNo = -1;
let wakeLock = null;

const board = new Board($('#board'), (op) => toHost({ t: 'op', op }));

// ---------- helpers ----------
function show(id) { $$('.screen').forEach((s) => s.classList.toggle('active', s.id === id)); }
function toast(text, ms = 2600) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = text;
  $('#toasts').append(t); setTimeout(() => t.classList.add('out'), ms); setTimeout(() => t.remove(), ms + 400);
}
function joinUrl(code) { const u = new URL(location.href); u.search = '?room=' + code; u.hash = ''; return u.toString(); }
let audioCtx;
function beep(freqs, dur = 0.09) {
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    let t = audioCtx.currentTime;
    for (const f of freqs) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(audioCtx.destination); o.start(t); o.stop(t + dur); t += dur * 0.9;
    }
  } catch { }
}
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { }
}
document.addEventListener('visibilitychange', () => { if (mode && mode !== 'practice') keepAwake(); });

function toHost(msg) {
  if (mode === 'host' && game) game.onMessage(pid, msg);
  else if (mode === 'client' && room) room.send(msg);
}
function deliver(msg) {
  switch (msg.t) {
    case 'state': return onState(msg.s);
    case 'chat': return addChat(msg.m);
    case 'op': return board.apply(msg.op);
    case 'ops': return board.load(msg.ops || []);
    case 'full': toast('That room is full (8 players).'); return leaveRoom(true);
    case 'kicked': toast('The host removed you from the room.'); return leaveRoom(true);
    default:
  }
}

function setStatus(s) {
  const map = { host: ['You are hosting', 'ok'], connected: ['Connected', 'ok'], reconnecting: ['Reconnecting…', 'warn'], lost: ['Connection lost', 'bad'] };
  const [text, cls] = map[s] || ['', ''];
  $$('[data-status]').forEach((el) => { el.textContent = text; el.className = 'status-pill ' + cls; });
}

// ---------- rooms ----------
function wireRoom(r) {
  r.successorRank = () => {
    if (!view) return -1;
    const line = view.players.filter((p) => p.online && p.pid !== view.hostPid).sort((a, b) => a.order - b.order);
    return line.findIndex((p) => p.pid === pid);
  };
  r.on('status', setStatus);
  r.on('connected', () => r.send({ t: 'hello', pid, name: me.name, color: me.color }));
  r.on('message', (from, msg) => {
    if (r.role === 'host') game && game.onMessage(from, msg);
    else deliver(msg);
  });
  r.on('leave', (p) => game && game.onLeave(p));
  r.on('back', (p) => game && game.onBack(p));
  r.on('promoted', (seq, o) => {
    becomeHost(view ? () => HostGame.fromView(view, hostOpts()) : o?.backup ? () => HostGame.restore(o.backup, hostOpts(), r.onlinePids()) : null);
    if (!o?.arrived) toast('You are the host now.', 4000);
  });
  r.on('demoted', () => {
    if (game) game.stop();
    game = null; mode = 'client';
    toast('Another player is hosting now. You are still in the game as a player.', 4500);
  });
}

function hostOpts() {
  return { myPid: pid, code: room.code, sendTo: (to, m) => (to === pid ? queueMicrotask(() => deliver(m)) : room.sendTo(to, m)), save: (b) => room?.saveState(b) };
}

function becomeHost(make) {
  mode = 'host';
  if (game) game.stop();
  game = make ? make() : new HostGame(hostOpts());
  game.onMessage(pid, { t: 'hello', pid, name: me.name, color: me.color });
  // Anyone already connected (handoff) says hello on connect.
}

function saveSession() { sessionStorage.setItem('doodlebop.room', room ? room.code : ''); }

async function createRoom() {
  if (!readName()) return;
  busy(true, 'Creating room…');
  room = new Room(); wireRoom(room);
  try {
    for (let i = 0; ; i++) {
      try { await room.host(makeCode(), 0); break; } catch (e) { if (e.type !== 'unavailable-id' || i > 4) throw e; }
    }
    becomeHost();
    saveSession();
    history.replaceState(null, '', joinUrl(room.code));
    keepAwake();
  } catch (e) {
    console.error(e); toast('Could not create a room. Check your internet and try again.');
    room.destroy(); room = null;
  } finally { busy(false); }
}

async function joinRoom(code) {
  if (!readName()) return;
  code = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length < 4 || code.length > 8) { toast('Check the party code.'); return; }
  busy(true);
  $('#connCode').textContent = code;
  show('connecting');
  room = new Room(); wireRoom(room); mode = 'client';
  try {
    await room.join(code, pid, me.name);
    saveSession();
    history.replaceState(null, '', joinUrl(code));
    keepAwake();
  } catch (e) {
    console.error(e);
    toast(e.type === 'peer-unavailable' || e.type === 'timeout' ? `Room ${code} was not found. Check the code with your host.` : 'Could not connect. Check your internet and try again.', 4000);
    room.destroy(); room = null; mode = null;
    show('home');
  } finally { busy(false); }
}

function leaveRoom(silent) {
  if (room && room.exitToParty && mode !== 'practice') { room.exitToParty(); return; } // online games live in a party
  if (game) game.stop();
  if (room) room.destroy();
  game = null; room = null; view = null; mode = null; lastTurnNo = -1;
  document.body.classList.remove('celebrating');
  sessionStorage.removeItem('doodlebop.room');
  clearInterval(practice.t);
  history.replaceState(null, '', location.pathname);
  board.enabled = false; board.load([]);
  $('#chatLog').innerHTML = '';
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  setupHome();
  show('home');
}

window.addEventListener('pagehide', () => { if (game && mode === 'host' && !room?.navigating) game.flush(true); });
window.addEventListener('beforeunload', (e) => {
  if (mode === 'host') game?.flush(true);
  if (mode === 'host' && game && !room?.navigating && game.online().length > 1) { e.preventDefault(); e.returnValue = ''; }
});

// ---------- home ----------
function readName() {
  const n = $('#nameInput').value.trim().slice(0, 16);
  if (!n) { toast('Type a name first.'); $('#nameInput').focus(); return false; }
  me.name = n; store.set('name', n); return true;
}
let busyEl;
function busy(on, text) {
  $$('#home button').forEach((b) => { b.disabled = on; });
  if (on && text) { busyEl = document.createElement('div'); busyEl.className = 'toast'; busyEl.textContent = text; $('#toasts').append(busyEl); } else if (busyEl) { busyEl.remove(); busyEl = null; }
}
function setupHome() {
  $('#nameInput').value = me.name;
  const cp = $('#colorPick');
  cp.innerHTML = AVATAR_COLORS.map((c) => `<button type="button" class="swatch${c === me.color ? ' on' : ''}" role="radio" aria-checked="${c === me.color}" style="--c:${c}" data-c="${c}" aria-label="color ${c}"></button>`).join('');
  const code = new URLSearchParams(location.search).get('room');
  const valid = code && /^[A-Za-z0-9]{4,8}$/.test(code);
  $('#invite').hidden = !valid;
  $('#homeActions').hidden = !!valid;
  if (valid) $('#inviteCode').textContent = code.toUpperCase();
}
$('#colorPick').addEventListener('click', (e) => {
  const b = e.target.closest('[data-c]'); if (!b) return;
  me.color = b.dataset.c; store.set('color', me.color);
  $$('#colorPick .swatch').forEach((s) => { s.classList.toggle('on', s === b); s.setAttribute('aria-checked', s === b); });
});
$('#btnCreate').onclick = createRoom;
$('#joinForm').onsubmit = (e) => { e.preventDefault(); joinRoom($('#codeInput').value); };
$('#btnAccept').onclick = () => joinRoom($('#inviteCode').textContent);
$('#btnPractice').onclick = startPractice;
$('#codeInput').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });

// ---------- share ----------
async function share() {
  if (!room) return;
  const url = joinUrl(room.code);
  if (navigator.share) {
    try { await navigator.share({ title: 'Doodlebop', text: `Come draw with me! Room ${room.code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copyLink();
}
async function copyLink() {
  if (!room) return;
  const url = joinUrl(room.code);
  try { await navigator.clipboard.writeText(url); toast('Invite link copied.'); } catch { openModal('invite'); toast('Copy the link or show the QR code.'); }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-action]'); if (!a) return;
  if (a.dataset.action === 'share') share();
  if (a.dataset.action === 'copy') copyLink();
  if (a.dataset.action === 'leave') {
    // Leaving a round that is going: ask first, in the game's own pop-up.
    const live = room && mode !== 'practice' && view && view.phase !== 'lobby' && view.phase !== 'over';
    if (live) askLeave(mode).then((yes) => { if (yes) leaveRoom(false); });
    else leaveRoom(mode === 'practice');
  }
  if (a.dataset.action === 'invite') openModal('invite');
  if (a.dataset.action === 'rules') openModal('rules');
});
// The invite and rules pop-ups use the shared lobby's data-act buttons.
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]'); if (!a) return;
  if (a.dataset.act === 'shareNative') share();
  if (a.dataset.act === 'copy') copyLink();
  if (a.dataset.act === 'closeModal') closeModal();
  if (a.dataset.act === 'removeSeat') toHost({ t: 'kick', pid: a.dataset.id });
});
$('#drawModal').addEventListener('click', (e) => { if (e.target.id === 'drawModal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#drawModal').hidden) closeModal(); });

const RULES_HTML = `<ul>
  <li>Players take turns to draw. The drawer picks one of three words, then has the draw time (a room setting) to draw it.</li>
  <li>Everyone else types guesses in the chat. A right guess scores more the sooner it comes, with a bonus for the first to get it.</li>
  <li>The drawer scores a share of every right guess, so draw clearly!</li>
  <li>As time runs down, a few letters of the word fill in. A guess that is really close is marked, and letters you got right fill in for you only.</li>
  <li>Once you've guessed, your chat is only seen by the drawer and others who got it.</li>
  <li>The turn ends when everyone has guessed or time runs out. After every round (everyone draws once), the highest score wins.</li>
  <li>The host picks the rounds, the draw time and the word sets, and can add their own words.</li>
</ul>`;
function openModal(kind) {
  if (kind === 'invite' && !room) return;
  const body = $('#drawModalBody');
  body.classList.toggle('rules', kind === 'rules');
  body.innerHTML = kind === 'invite'
    ? inviteBody({ code: room.code, qr: qrSvgText(room.code) })
    : `<h3>How to play</h3>${RULES_HTML}<button class="btn primary" data-act="closeModal">Got it</button>`;
  $('#drawModal').hidden = false;
}
function closeModal() { $('#drawModal').hidden = true; }

function qrSvgText(code) {
  if (typeof qrcode !== 'function') return '';
  const q = qrcode(0, 'M'); q.addData(joinUrl(code)); q.make();
  return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
}

// ---------- state rendering ----------
function onState(s) {
  const prev = view;
  view = s;
  deadlineAt = performance.now() + s.remaining;
  if (!prev || prev.phase !== s.phase || prev.turnNo !== s.turnNo) phaseTotal = Math.max(1, s.remaining);
  if (s.phase === 'lobby') { show('lobby'); renderLobby(); return; }
  show('game');
  $('#game').classList.remove('practice');
  renderGame(prev);
}

function playerChip(p, extra = '') {
  return `<span class="avatar" style="--c:${p.color}">${esc(initial(p.name))}</span><span class="pname">${esc(p.name)}${p.pid === pid ? ' <em>(you)</em>' : ''}</span>${extra}`;
}

// Same layout as every other game: players see a short summary, the I'm ready button and the
// players; the host sees the settings, the players and the Start button.
function renderLobby() {
  const s = view;
  const isHost = s.hostPid === pid;
  const ps = [...s.players].sort((a, b) => a.order - b.order);
  const online = ps.filter((p) => p.online).length;
  const seats = ps.map((p) => ({ id: p.pid, name: p.name, online: p.online, ready: p.ready, color: p.color }));
  const lv = { seats, you: pid, hostId: s.hostPid };
  $('#lobbyCount').textContent = `${online}/8`;
  $('#lobbyPlayers').innerHTML = seatsHtml({ v: lv, isHost, total: seats.length, avatar: (p) => `<span class="avatar" style="--c:${esc(p.color)}">${esc(initial(p.name))}</span>` });
  const rc = readyCount(seats.filter((p) => p.online), s.hostPid);
  $('#lbCount').textContent = rc.of ? `${rc.ready} of ${rc.of} ready` : '';
  $('#lbCount').classList.toggle('all', rc.of > 0 && rc.ready === rc.of);

  // players: short summary, settings in a few words, and the ready button
  $('#lbAbout').hidden = isHost;
  $('#lbReadyBox').hidden = isHost;
  if (!isHost) {
    const sel = (s.settings.sets || []).filter((id) => SETS[id]).map((id) => SETS[id].name);
    const custom = s.settings.customCount || 0;
    const sets = s.settings.customOnly && custom >= 3 ? 'Host\'s own words' : (sel.length > 2 ? `${sel.slice(0, 2).join(', ')} +${sel.length - 2}` : sel.join(', ')) + (custom && !s.settings.customOnly ? ` + ${custom} custom` : '');
    $('#lbFacts').innerHTML = [['Rounds', s.settings.rounds], ['Draw time', `${s.settings.drawTime} s`], ['Word sets', sets]]
      .map(([k, v]) => `<span class="lb-fact"><small>${esc(k)}</small><b>${esc(v)}</b></span>`).join('');
    const mine = ps.find((p) => p.pid === pid);
    const rb = $('#btnReady');
    rb.textContent = mine?.ready ? '✓ Ready' : "I'm ready";
    rb.classList.toggle('lb-isready', !!mine?.ready);
    rb.classList.toggle('primary', !mine?.ready);
    rb.setAttribute('aria-pressed', String(!!mine?.ready));
    $('#lbReadyNote').textContent = mine?.ready ? 'Tap again if you need a moment. The host starts the game.' : 'Tap when you are set. The game can start once everyone is ready.';
  }

  // host: settings and the Start button
  $('#hostSettings').hidden = !isHost;
  $('#startBar').hidden = !isHost;
  if (isHost) {
    const chips = (vals, cur, key, fmt) => vals.map((n) => `<button type="button" class="chip${n === cur ? ' on' : ''}" data-key="${key}" data-v="${n}" aria-pressed="${n === cur}">${fmt(n)}</button>`).join('');
    $('#setRounds').innerHTML = chips([1, 2, 3, 4, 5, 6], s.settings.rounds, 'rounds', (n) => n);
    $('#setTime').innerHTML = chips([45, 60, 80, 100, 120], s.settings.drawTime, 'drawTime', (n) => n + ' s');
    renderSets(s, isHost);
    // Start only lights up once every player here has tapped I'm ready.
    const notReady = rc.of && rc.ready < rc.of;
    $('#btnStart').disabled = online < 2 || notReady;
    $('#btnStart').textContent = online < 2 ? 'Need 2 players' : notReady ? `Waiting · ${rc.ready}/${rc.of} ready` : '▶ Start game';
    $('#lobbyNote').textContent = online < 2 ? 'Waiting for at least one more player to join…' : notReady ? 'Starts when everyone is ready' : `${online} players`;
  }
}
$('#btnReady').onclick = () => { const mine = view?.players.find((p) => p.pid === pid); toHost({ t: 'ready', on: !mine?.ready }); };
$('#hostSettings .settings').addEventListener('click', (e) => {
  const b = e.target.closest('[data-key]'); if (!b || !view || view.hostPid !== pid) return;
  toHost({ t: 'settings', [b.dataset.key]: +b.dataset.v });
});

// ---------- word sets ----------
function parseCustom(text) { return text.split(/[\n,]+/).map((w) => w.trim()).filter(Boolean); }
function renderSets(s, isHost) {
  const sel = new Set(s.settings.sets || []);
  const allOn = SET_IDS.every((id) => sel.has(id));
  $('#setChips').innerHTML = `<button class="chip all${allOn ? ' on' : ''}" data-set="*" ${isHost ? '' : 'disabled'}>🎲 All mixed</button>` +
    SET_IDS.map((id) => `<button class="chip${sel.has(id) ? ' on' : ''}" data-set="${id}" ${isHost ? '' : 'disabled'}>${SETS[id].icon} ${esc(SETS[id].name)}</button>`).join('');
  const custom = isHost ? (s.settings.custom || []).length : (s.settings.customCount || 0);
  const words = s.settings.customOnly && custom >= 3 ? custom : [...sel].reduce((n, id) => n + SETS[id].words.length, 0) + custom;
  $('#setsSummary').textContent = `· ${words} words${custom ? ` (${custom} custom${s.settings.customOnly ? ', only these' : ''})` : ''}`;
  $('#customBox').hidden = !isHost;
  const ta = $('#customWords');
  if (isHost && document.activeElement !== ta && !ta.dataset.dirty) ta.value = (s.settings.custom || []).join('\n');
  $('#customOnly').classList.toggle('on', !!s.settings.customOnly);
  $('#customOnly').setAttribute('aria-pressed', String(!!s.settings.customOnly));
}
$('#setChips').addEventListener('click', (e) => {
  const b = e.target.closest('[data-set]'); if (!b || !view || view.hostPid !== pid) return;
  let sel = new Set(view.settings.sets || []);
  if (b.dataset.set === '*') sel = SET_IDS.every((id) => sel.has(id)) ? new Set(['everyday']) : new Set(SET_IDS);
  else if (sel.has(b.dataset.set)) { if (sel.size > 1 || (view.settings.custom || []).length >= 3) sel.delete(b.dataset.set); }
  else sel.add(b.dataset.set);
  toHost({ t: 'settings', sets: [...sel] });
});
let customT;
$('#customWords').addEventListener('input', (e) => {
  e.target.dataset.dirty = '1';
  clearTimeout(customT);
  customT = setTimeout(() => { toHost({ t: 'settings', custom: parseCustom(e.target.value) }); delete e.target.dataset.dirty; }, 400);
});
$('#customOnly').onclick = () => toHost({ t: 'settings', customOnly: !view?.settings.customOnly });
$('#btnStart').onclick = () => toHost({ t: 'start' });

function renderGame(prev) {
  const s = view;
  const drawer = s.players.find((p) => p.pid === s.drawerPid);
  const iDraw = s.drawerPid === pid;
  const drawing = s.phase === 'drawing';
  $('#roundLabel').textContent = s.phase === 'over' ? 'Game over' : `Round ${s.round} of ${s.settings.rounds}`;

  // word / hint
  const wh = $('#wordHint');
  if (drawing && iDraw) wh.innerHTML = `<span class="draw-this">Draw:</span> <b>${esc(s.word)}</b>`;
  else if (drawing && s.hint) wh.innerHTML = `<span class="letters">${[...s.hint].map((c, i) => (c === ' ' ? '<i class="gap"></i>' : /[a-z0-9_]/i.test(c) ? `<i${s.mine?.includes(i) ? ' class="mine" title="Right letter from your guess"' : ''}>${c === '_' ? '' : esc(c)}</i>` : `<i class="punct">${esc(c)}</i>`)).join('')}</span><sup>${s.hint.split(' ').map((w) => w.replace(/[^a-z0-9_]/gi, '').length).filter(Boolean).join(' ')}</sup>`;
  else if (s.phase === 'choosing') wh.textContent = iDraw ? 'Pick a word' : `${drawer ? drawer.name : 'Someone'} is choosing…`;
  else wh.textContent = '';

  // players
  const ranked = [...s.players].sort((a, b) => b.score - a.score || a.order - b.order);
  $('#playerList').innerHTML = ranked.map((p, i) => {
    const cls = [p.online ? '' : 'away', p.pid === s.drawerPid ? 'drawer' : '', s.guessed.includes(p.pid) ? 'guessed' : '', s.phase === 'over' && p.score === ranked[0].score ? 'winner' : ''].join(' ');
    const badge = p.pid === s.drawerPid ? '<span class="badge" title="Drawing">✏️</span>' : s.guessed.includes(p.pid) ? '<span class="badge" title="Guessed">✓</span>' : '';
    return `<div class="pl ${cls}"><span class="rank">#${i + 1}</span>${playerChip(p)}<span class="score">${p.score}</span>${badge}</div>`;
  }).join('');

  // board + tools
  const turnChanged = s.turnNo !== lastTurnNo;
  lastTurnNo = s.turnNo;
  board.enabled = drawing && iDraw;
  $('#tools').hidden = !(drawing && iDraw);
  const input = $('#chatInput');
  input.placeholder = drawing && iDraw ? 'Chat (only people who guessed can see it)' : drawing && s.guessed.includes(pid) ? 'You got it! Chat with others who guessed' : 'Type your guess…';
  if (turnChanged && s.phase === 'choosing' && iDraw) { navigator.vibrate?.(120); beep([523, 659, 784]); }
  if (prev && prev.phase === 'drawing' && s.phase === 'drawing' && !prev.guessed.includes(pid) && s.guessed.includes(pid)) beep([784, 1047], 0.12);

  renderOverlay(drawer, iDraw);
  if (s.phase === 'over' && (!prev || prev.phase !== 'over')) celebrate(s);
}

function renderOverlay(drawer, iDraw) {
  const s = view; const ov = $('#overlay');
  let html = '';
  const isHost = s.hostPid === pid;
  if (s.phase === 'choosing') {
    html = iDraw && s.choices
      ? `<h2>Your turn to draw!</h2><p>Pick a word:</p><div class="choices">${s.choices.map((w, i) => `<button class="btn primary" data-pick="${i}">${esc(w)}</button>`).join('')}</div>`
      : `<div class="spinner"></div><h2>${esc(drawer ? drawer.name : 'Someone')} is picking a word</h2>`;
  } else if (s.phase === 'reveal') {
    const lt = s.lastTurn || {};
    const reason = { time: "Time's up!", all: 'Everyone got it!', 'drawer-left': 'The drawer left.', skipped: 'Turn skipped.', empty: 'Everyone else left.', handoff: 'Reconnecting everyone…' }[lt.reason] || '';
    html = `<p class="reason">${reason}</p>${lt.word ? `<h2>The word was <span class="answer">${esc(lt.word)}</span></h2>` : ''}<ul class="gains">${(lt.gains || []).map((g) => { const p = s.players.find((x) => x.pid === g.pid); return p ? `<li>${playerChip(p)}<b>+${g.pts}</b>${g.drawer ? '<small>drawer</small>' : ''}</li>` : ''; }).join('') || '<li class="none">Nobody guessed it this time.</li>'}</ul>`;
  } else if (s.phase === 'over') {
    const ranked = [...s.players].sort((a, b) => b.score - a.score || a.order - b.order);
    const medal = ['🥇', '🥈', '🥉'];
    const top = ranked.length ? ranked[0].score : 0;
    const winners = ranked.filter((p) => p.score === top);
    const iWon = winners.some((p) => p.pid === pid);
    html = `<div class="winner-banner">
      <div class="winner-avatars">${winners.map((p) => `<div class="winner-one"><span class="crown" aria-hidden="true">👑</span><span class="avatar big" style="--c:${p.color}">${esc(initial(p.name))}</span></div>`).join('')}</div>
      <div class="winner-name">${winners.map((p) => esc(p.name)).join(' &amp; ')}</div>
      <div class="winner-sub">${iWon ? (winners.length > 1 ? 'You tied for first' : 'You win') : winners.length > 1 ? 'tie for first' : 'wins'} with ${top} points!</div>
    </div><ol class="podium">${ranked.map((p, i) => `<li class="${p.score === top ? 'win' : ''}"><span class="medal">${((r) => medal[r] || '#' + (r + 1))(ranked.filter((q) => q.score > p.score).length)}</span>${playerChip(p)}<b>${p.score}</b></li>`).join('')}</ol>${isHost ? '<div class="choices"><button class="btn primary" data-again>Play again</button></div>' : '<p>Waiting for the host to start another game…</p>'}`;
  }
  ov.hidden = !html;
  ov.innerHTML = html;
  ov.className = 'overlay ' + s.phase;
}
$('#overlay').addEventListener('click', (e) => {
  const b = e.target.closest('[data-pick]'); if (b) toHost({ t: 'pick', i: +b.dataset.pick });
  if (e.target.closest('[data-again]')) toHost({ t: 'again' });
});

// ---------- winner celebration ----------
function celebrate(s) {
  const top = Math.max(...s.players.map((p) => p.score));
  const iWon = s.players.some((p) => p.pid === pid && p.score === top);
  beep(iWon ? [523, 659, 784, 1047, 784, 1047] : [523, 659, 784], 0.14);
  const winners = s.players.filter((p) => p.score === top);
  const names = winners.map((p) => p.name).join(' & ');
  const sub = iWon ? (winners.length > 1 ? 'You tied for first!' : 'You win!') : winners.length > 1 ? 'tie for first!' : 'wins!';
  // Full-screen moment first, then the results card fades in underneath.
  document.body.classList.add('celebrating');
  setTimeout(() => sharedCelebrate(names, { sub, duration: 4200 }), 300);
  setTimeout(() => document.body.classList.remove('celebrating'), 4400);
}

// timer
function tickTimer() {
  requestAnimationFrame(tickTimer);
  if (!$('#game').classList.contains('active')) return;
  let left, total;
  if (mode === 'practice') { if (!practice.timed) { $('#timerText').textContent = '∞'; $('#timerRing').style.strokeDashoffset = 0; return; } left = Math.max(0, practice.end - performance.now()); total = practice.total; }
  else { if (!view) return; left = Math.max(0, deadlineAt - performance.now()); total = phaseTotal; if (view.phase === 'over') left = 0; }
  const secs = Math.ceil(left / 1000);
  const t = $('#timerText');
  if (t.textContent !== String(secs)) {
    t.textContent = secs;
    const urgent = secs <= 10 && (mode === 'practice' || view.phase === 'drawing');
    $('#timer').classList.toggle('urgent', urgent);
  }
  const off = (94.25 * (1 - left / total)).toFixed(1);
  const ring = $('#timerRing');
  if (ring.dataset.off !== off && performance.now() - (ring._t || 0) > 200) { ring._t = performance.now(); ring.dataset.off = off; ring.style.strokeDashoffset = off; }
}
requestAnimationFrame(tickTimer);

// ---------- chat ----------
// Ids of the chat lines shown lately: a line delivered twice is shown once.
const shownChat = new Set();
function addChat(m) {
  if (m.id) {
    if (shownChat.has(m.id)) return;
    shownChat.add(m.id);
    if (shownChat.size > 300) shownChat.delete(shownChat.values().next().value);
  }
  const log = $('#chatLog');
  const div = document.createElement('div');
  div.className = 'line ' + m.kind;
  if (m.kind === 'msg' || m.kind === 'secret') div.innerHTML = `<b style="color:${m.color}">${esc(m.name)}</b> ${esc(m.text)}`;
  else div.textContent = m.text;
  if (m.kind === 'correct' && m.pid !== pid) beep([660, 880], 0.07);
  const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.append(div);
  while (log.children.length > 150) log.firstChild.remove();
  if (stick) log.scrollTop = log.scrollHeight;
}
$('#chatForm').onsubmit = (e) => {
  e.preventDefault();
  const i = $('#chatInput'); const text = i.value.trim();
  if (!text) return;
  toHost({ t: 'chat', text, id: Math.random().toString(36).slice(2, 12) }); i.value = '';
};

// ---------- tools ----------
function setupTools() {
  $('#palette').innerHTML = INK.map((c) => `<button class="swatch ink" style="--c:${c}" data-ink="${c}" aria-label="color ${c}"></button>`).join('');
  $('#sizes').innerHTML = SIZES.map((w) => `<button class="size" data-size="${w}" aria-label="size ${w}"><i style="--w:${Math.max(4, w * 0.8)}px"></i></button>`).join('');
  const sync = () => {
    $$('[data-ink]').forEach((b) => b.classList.toggle('on', b.dataset.ink === board.color && board.tool !== 'eraser'));
    $$('[data-size]').forEach((b) => b.classList.toggle('on', +b.dataset.size === board.size));
    $$('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === board.tool));
  };
  $('#tools').addEventListener('click', (e) => {
    const ink = e.target.closest('[data-ink]'); if (ink) { board.color = ink.dataset.ink; if (board.tool === 'eraser') board.tool = 'pen'; }
    const sz = e.target.closest('[data-size]'); if (sz) board.size = +sz.dataset.size;
    const tl = e.target.closest('[data-tool]'); if (tl) board.tool = tl.dataset.tool;
    const act = e.target.closest('[data-act]');
    if (act && act.dataset.act === 'undo') board.undo();
    if (act && act.dataset.act === 'clear') board.wipe();
    sync();
  });
  sync();
  window.addEventListener('keydown', (e) => {
    if (!board.enabled) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); board.undo(); }
  });
}
setupTools();

// ---------- practice ----------
const practice = { timed: true, end: 0, total: 60000, t: 0 };
function startPractice() {
  mode = 'practice';
  view = null;
  show('game');
  $('#game').classList.add('practice');
  $('#overlay').hidden = true;
  $('#tools').hidden = false;
  $('#playerList').innerHTML = '';
  $('#roundLabel').textContent = 'Practice';
  board.enabled = true;
  nextPracticeWord();
  clearInterval(practice.t);
  practice.t = setInterval(() => {
    if (mode === 'practice' && practice.timed && performance.now() > practice.end) { toast("Time's up! Here's a new word."); nextPracticeWord(); }
  }, 500);
}
function nextPracticeWord() {
  const w = ALL_WORDS[Math.floor(Math.random() * ALL_WORDS.length)];
  $('#practiceWord').textContent = w;
  $('#wordHint').innerHTML = `<span class="draw-this">Draw:</span> <b>${esc(w)}</b>`;
  board.load([]);
  practice.end = performance.now() + practice.total;
}
$('#btnNextWord').onclick = nextPracticeWord;
$('#btnPracticeTime').onclick = (e) => { practice.timed = !practice.timed; e.target.textContent = practice.timed ? 'No timer' : '60 s timer'; practice.end = performance.now() + practice.total; };

// ---------- boot ----------
setupHome();
show('home');
// Came back to a tab that was in a room (e.g. after a reload): offer to rejoin.
const was = sessionStorage.getItem('doodlebop.room');
if (was && !new URLSearchParams(location.search).get('room')) { history.replaceState(null, '', joinUrl(was)); setupHome(); }
// Sent here by the party: jump straight in.
{ const c = new URLSearchParams(location.search).get('room'); if (c && /^[A-Za-z0-9]{4,8}$/.test(c) && me.name) joinRoom(c); }
window.__doodlebop = { get view() { return view; }, get mode() { return mode; }, board, get room() { return room; } };
