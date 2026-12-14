import * as E from './engine.js';
import { boardSvg, pawnSvg, cardBox, arc, BEND } from './board.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'snakes';
const NAME_KEY = 'pg_name';
const PASS_KEY = 'pg_pass_names';
const BOT_NAMES = ['Ziggy', 'Pip', 'Coco', 'Rex', 'Lulu', 'Milo', 'Nova', 'Bingo', 'Tara', 'Dash'];
const RULES_COMMON = `
  <li>Tap the die to roll and move that many spaces. The first to reach the finish wins.</li>
  <li>Roll a <b>6</b> and you roll again. Roll a <b>third 6 in a row</b> and that roll doesn't count: you stay put and the turn passes.</li>
  <li><b>Exact roll</b> (a room setting, on by default): you need the exact number to land on the finish. A roll that goes past it leaves you where you are.</li>
  <li>You have <b>20 seconds</b> to roll or pick. If time runs out, the game does it for you.</li>
  <li>Tap <b>🤖 Auto</b> under the die to let a bot play for you. Tap it again to take back control.</li>`;
const RULES_BOARD = {
  classic: `<li><b>Classic:</b> a numbered 1 to 100 board. Land on the foot of a <b>ladder</b> to climb it, on a <b>snake's head</b> to slide down to its tail. Tokens can share a square.</li>`,
  wildwood: `<li><b>Wildwood Trail:</b> a 100-stone trail spiraling into the Hidden Clearing. <b>Green arrows</b> (vines, log bridges, tunnels) swing you ahead; <b>red trails</b> (quicksand, stampede, flood, rockfall) drag you back. A <b>net</b> (#) makes you skip your next turn.</li>
  <li>Land on a <b>?</b> stone and a new message appears on the <b>Message Stone</b>. Messages come from a shuffled set of 40, so the same stone says something different each time.</li>`,
  starfall: `<li><b>Starfall Run:</b> a 100-space route home to the Beacon. <b>Boost lanes</b> fire you ahead, <b>meteors</b> knock you back, the <b>wormhole</b> links two far-apart spaces both ways, and a <b>black hole</b> holds you for a turn.</li>
  <li>Land on a <b>★</b> space to flip a <b>mission card</b> from a shuffled deck of 40. Some cards hit every player, and some let you pick a player or a card.</li>`,
};
const rulesHtml = (board) => `<ul>${board ? RULES_BOARD[board] : Object.values(RULES_BOARD).join('')}${RULES_COMMON}</ul>`;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const S = {
  myId: getClientId(),
  name: localStorage.getItem(NAME_KEY) || '',
  mode: null, // solo | host | client
  room: null,
  hs: null,
  view: null,
  status: { level: 'ok', text: '' },
  modal: null,
  busy: false,
  joinError: '',
  lastChange: 0,
  board: null, // { gid, def, els, st, w }
  disp: null, // displayed square per player
  lastEvN: 0,
  qLen: 0,
  q: Promise.resolve(),
  skip: false,
  soloTotal: 4,
  soloExact: true,
  soloBoard: 'classic',
  soloAnim: true,
  pass: false, // pass and play: several people share this device
  passNames: loadPassNames(),
  passBots: 0,
  passYou: null,
};
function loadPassNames() {
  try { const a = JSON.parse(localStorage.getItem(PASS_KEY)); if (Array.isArray(a) && a.length >= 2) return a.slice(0, 8).map((x) => String(x || '').slice(0, 16)); } catch {}
  return ['', ''];
}

// ---------- utilities ----------
function toast(text, ms = 2200) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), ms);
}
function setUrlRoom(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}
const colorOf = (ci) => E.COLORS[ci % E.COLORS.length];
const miniPawn = (ci, size = 30) => `<svg class="mp" viewBox="0 0 40 48" width="${size}" height="${size}" aria-hidden="true">${pawnSvg(colorOf(ci))}</svg>`;

// ---------- host-side state ----------
function freshHostState(code) {
  return { code, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: { total: 4, exact: true, anim: true, board: E.DEFAULT_BOARD }, game: null, hostId: S.myId };
}
function isOnline(id) {
  if (id === S.myId || S.mode === 'solo') return true;
  return !!S.room?.members.get(id)?.connected;
}
/** In pass and play the screen belongs to whoever's turn it is (bots keep the last person's view). */
function viewerId() {
  if (!S.pass || !S.hs?.game) return S.myId;
  const cur = E.current(S.hs.game);
  if (cur && !cur.bot) S.passYou = cur.id;
  return S.passYou || S.hs.seats[0]?.id;
}
/** "You" labels only make sense when one person owns the screen. */
const isMe = (id, v) => !v.pass && id === v.you;
function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  return {
    code: hs.code,
    phase: hs.phase,
    hostId: S.myId,
    you: cid,
    pass: !!S.pass,
    settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, online: s.bot ? true : isOnline(s.id) })),
    game: g ? { ...g, turnLeft: E.TURN_MS - (Date.now() - g.turnStartedAt) } : null,
  };
}
function changed() {
  S.lastChange = Date.now();
  S.room?.broadcast();
  S.view = makeView(viewerId());
  render();
}
function botName() {
  const used = new Set(S.hs.seats.map((s) => s.name));
  return BOT_NAMES.find((n) => !used.has(n)) || 'Bot ' + (S.hs.seats.length + 1);
}
function totalOf(hs) {
  if (!hs.settings.total) hs.settings.total = Math.max(2, hs.seats.length);
  return hs.settings.total;
}
function addBot(hs) { hs.seats.push({ id: 'bot' + Math.random().toString(36).slice(2, 8), name: botName(), bot: true }); }
/** Keep humans + bots within the chosen total (bots give way first). */
function fitSeats(hs) {
  const humans = hs.seats.filter((x) => !x.bot).length;
  if (humans > totalOf(hs)) hs.settings.total = Math.min(E.MAX_PLAYERS, humans);
  while (hs.seats.length > hs.settings.total) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); if (i < 0) break; hs.seats.splice(i, 1); }
}

function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId;
  switch (a.type) {
    case 'addBot':
      if (!isHost || hs.phase !== 'lobby' || hs.seats.length >= totalOf(hs)) return;
      addBot(hs);
      return changed();
    case 'total':
      if (!isHost || hs.phase !== 'lobby') return;
      hs.settings.total = Math.max(2, Math.min(E.MAX_PLAYERS, totalOf(hs) + (Number(a.d) || 0)));
      fitSeats(hs);
      return changed();
    case 'bots': {
      if (!isHost || hs.phase !== 'lobby') return;
      const humans = hs.seats.filter((x) => !x.bot).length;
      const want = Math.max(0, Math.min(totalOf(hs) - humans, hs.seats.filter((x) => x.bot).length + (Number(a.d) || 0)));
      while (hs.seats.filter((x) => x.bot).length < want) addBot(hs);
      while (hs.seats.filter((x) => x.bot).length > want) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); hs.seats.splice(i, 1); }
      return changed();
    }
    case 'removeSeat':
      if (!isHost || hs.phase !== 'lobby' || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'setting':
      if (!isHost || (hs.phase !== 'lobby' && a.key !== 'anim')) return;
      if (a.key === 'anim') { hs.settings.anim = !!a.value; if (hs.game) hs.game.fast = !hs.settings.anim; return changed(); }
      if (a.key === 'exact') hs.settings.exact = !!a.value;
      if (a.key === 'board' && E.BOARDS[a.value]) hs.settings.board = a.value;
      return changed();
    case 'start':
    case 'again':
      if (!isHost || hs.seats.length < 2) return;
      hs.game = E.newGame(hs.seats, { board: hs.settings.board, exact: hs.settings.exact !== false, fast: hs.settings.anim === false });
      hs.phase = 'play';
      return changed();
    case 'autoplay': {
      // any player can hand their own turns to a bot and take them back
      const p = hs.game?.players.find((x) => x.id === cid);
      if (!p || p.bot || hs.phase !== 'play') return;
      p.auto = !!a.on;
      if (!p.auto && E.current(hs.game) === p) hs.game.turnStartedAt = Math.max(hs.game.turnStartedAt, Date.now());
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby';
      hs.game = null;
      return changed();
    case 'roll':
    case 'choose': {
      if (!hs.game || hs.phase !== 'play') return;
      const r = E.apply(hs.game, cid, a);
      if (!r.ok) { if (cid === S.myId || S.pass) toast(r.error); return; }
      if (hs.game.phase === 'over') hs.phase = 'over';
      return changed();
    }
  }
}

function onJoin(cid, name) {
  const hs = S.hs;
  const seat = hs.seats.find((s) => s.id === cid);
  if (seat) {
    seat.name = name;
    const p = hs.game?.players.find((p) => p.id === cid);
    if (p) p.name = name;
  } else if (hs.phase === 'lobby') {
    if (hs.seats.length >= totalOf(hs)) {
      const bi = hs.seats.map((x) => x.bot).lastIndexOf(true);
      if (bi >= 0) hs.seats.splice(bi, 1);
      else if (hs.settings.total < E.MAX_PLAYERS) hs.settings.total++;
      else return;
    }
    hs.seats.push({ id: cid, name });
    toast(`${name} joined`);
  }
  changed();
}
function onLeave(cid) {
  const seat = S.hs?.seats.find((s) => s.id === cid);
  if (seat) toast(`${seat.name} disconnected`);
  S.view = makeView(viewerId());
  render();
}
function canJoin(cid) {
  const hs = S.hs;
  if (!hs) return false;
  if (hs.seats.some((s) => s.id === cid)) return true;
  if (hs.phase !== 'lobby') return true; // can watch
  return hs.seats.length < E.MAX_PLAYERS || hs.seats.some((s) => s.bot);
}

const REMOTE_GRACE_MS = 2500;

// Host loop: bots and away players roll (with a pause so people can follow),
// and the turn timer rolls for anyone who runs out of time.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  if (g.phase !== 'roll' && g.phase !== 'choose') return;
  const now = Date.now();
  const last = g.events.at(-1);
  const animEnd = Math.max(last ? last.at + last.ms : 0, S.lastChange);
  const cur = E.current(g);
  const doIt = () => { const a = E.botMove(g); if (!a) return; const r = E.apply(g, cur.id, a); if (r.ok) { if (g.phase === 'over') S.hs.phase = 'over'; changed(); } };
  if (cur.bot || cur.auto || !isOnline(cur.id)) {
    if (S.botFor !== S.lastChange) { S.botFor = S.lastChange; S.botPause = g.fast ? 250 : (g.phase === 'choose' ? 900 : 650) + Math.random() * 450; }
    if (now >= animEnd + S.botPause) doIt();
    return;
  }
  // Players on other phones see the turn a little later, so they get a little longer.
  const remote = cur.id !== S.myId && S.mode === 'host';
  if (now - g.turnStartedAt >= E.TURN_MS + (remote ? REMOTE_GRACE_MS : 0)) doIt();
}, 150);

// Timer ring on the current player's chip, updated without re-rendering.
setInterval(() => {
  const left = Math.max(0, (S.turnDeadline || 0) - Date.now());
  const frac = Math.min(1, left / E.TURN_MS);
  const q = Math.round(frac * 60) / 60;
  document.querySelectorAll('[data-timer]').forEach((el) => {
    if (!el.classList.contains('timerbar') && el._t !== q) { el._t = q; el.style.setProperty('--t', q.toFixed(3)); }
    const low = left < 6000; if (el._low !== low) { el._low = low; el.classList.toggle('low', low); }
  });
}, 100);

/** The turn bar shrinks with one compositor animation. */
function runTimerBar() {
  const bar = document.querySelector('.timerbar i');
  if (!bar) return;
  bar._anim?.cancel();
  const left = Math.max(0, S.turnDeadline - Date.now());
  const frac = Math.min(1, left / E.TURN_MS);
  const hold = Math.max(0, left - E.TURN_MS);
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: `scaleX(${frac})`, offset: left ? hold / left : 0 }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
}

// ---------- starting / joining ----------
function requireName() {
  const el = document.getElementById('name');
  const n = (el ? el.value : S.name).trim().slice(0, 16);
  if (!n) { toast('Enter your name first'); el?.focus(); return null; }
  S.name = n;
  localStorage.setItem(NAME_KEY, n);
  return n;
}

function startSolo() {
  if (!requireName()) return;
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = false;
  S.hs = freshHostState('SOLO');
  S.hs.settings.exact = S.soloExact;
  S.hs.settings.anim = S.soloAnim;
  S.hs.settings.board = S.soloBoard;
  for (let i = 0; i < S.soloTotal - 1; i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}

function startPass() {
  const names = S.passNames.map((n, i) => (n || '').trim().slice(0, 16) || `Player ${i + 1}`);
  leaveRoom(false);
  S.mode = 'solo';
  S.pass = true;
  S.hs = freshHostState('SOLO');
  S.hs.seats = names.map((name, i) => ({ id: 'pp' + i, name }));
  S.passYou = 'pp0';
  S.hs.settings.exact = S.soloExact;
  S.hs.settings.anim = S.soloAnim;
  S.hs.settings.board = S.soloBoard;
  for (let i = 0; i < Math.min(S.passBots, E.MAX_PLAYERS - names.length); i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
}
function setPassCount(n) {
  n = Math.max(2, Math.min(E.MAX_PLAYERS, n));
  while (S.passNames.length < n) S.passNames.push('');
  S.passNames.length = n;
  S.passBots = Math.min(S.passBots, E.MAX_PLAYERS - n);
  localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames));
}
function passPanel() {
  const n = S.passNames.length;
  return `<div class="panel col" data-mode="pass">
        <h3 style="margin:0">Pass and play</h3>
        <p class="muted" style="margin:0">Everyone shares this phone or tablet. Pass it to whoever's turn it is.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">People on this device</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === n ? 'on' : ''}" data-act="passCount" data-v="${k}">${k}</button>`).join('')}</div></div>
        <div class="passnames">${S.passNames.map((nm, i) => `<label class="pname">${miniPawn(i, 26)}<input class="field" data-pass-name="${i}" maxlength="16" placeholder="Player ${i + 1}" value="${esc(nm)}" autocomplete="off" aria-label="Player ${i + 1} name"></label>`).join('')}</div>
        ${n < E.MAX_PLAYERS ? `<div class="optblock"><div class="optlab"><b>Bots</b><span class="muted">Optional extra racers</span></div>
          <div class="chips">${Array.from({ length: E.MAX_PLAYERS - n + 1 }, (_, k) => `<button class="chipbtn ${k === S.passBots ? 'on' : ''}" data-act="passBots" data-v="${k}">${k}</button>`).join('')}</div></div>` : ''}
        ${boardBlock(S.soloBoard, true, 'soloBoard')}
        ${exactBlock('soloExact', S.soloExact)}
        ${animBlock('soloAnim', S.soloAnim)}
        <button class="btn primary" data-act="pass">Start pass and play</button>
      </div>`;
}

const roomHandlers = {
  onAction: (cid, a) => hostAction(cid, a),
  getView: (cid) => makeView(cid),
  exportState: () => S.hs,
  onJoin, onLeave, canJoin,
  onState: (view) => { S.view = view; render(); },
  onStatus: (st) => { S.status = st; renderStatus(); },
  onReject: (reason) => { toast(reason, 4000); leaveRoom(); },
  onPromote: (state, o) => {
    S.mode = 'host';
    S.hs = state;
    S.hs.hostId = S.myId;
    if (!o?.resumed) toast('The host left, so you are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    toast('Another player took over hosting while you were away. You are back in as a player.', 4000);
  },
  onFresh: (code) => { S.mode = 'host'; S.hs = freshHostState(code); },
  onRole: () => renderStatus(),
};

async function createRoom() {
  if (!requireName() || S.busy) return;
  await Room.create({ game: GAME, name: S.name, handlers: roomHandlers }); // goes to the party page
}

async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a party code'); return; }
  if (!requireName() || S.busy) return;
  S.busy = true; S.joinError = ''; render();
  try {
    leaveRoom(false);
    const room = await Room.join({ game: GAME, code, name: S.name, handlers: roomHandlers });
    S.room = room;
    S.mode = room.role === 'host' ? 'host' : 'client';
    setUrlRoom(code);
    keepAwake(true);
    if (S.mode === 'host') changed(); else render();
  } catch (e) {
    S.joinError = e.message || String(e);
    toast(S.joinError, 4000);
  } finally { S.busy = false; render(); }
}

function leaveRoom(goMenu = true) {
  if (goMenu && S.room?.exitToParty()) return; // online games live in a party
  if (S.room) { try { S.room.close(); } catch {} }
  S.room = null;
  if (goMenu) {
    S.mode = null; S.pass = false; S.hs = null; S.view = null; S.modal = null; S.board = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

const PASS_TURN_ACTS = new Set(['roll', 'choose', 'autoplay']);
function act(a) {
  if (S.mode === 'solo' || S.mode === 'host') hostAction(S.pass && PASS_TURN_ACTS.has(a.type) ? S.view?.you : S.myId, a);
  else S.room?.send(a);
}

// ---------- rendering ----------
function renderStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (S.mode === 'solo' || !S.room) { el.innerHTML = ''; return; }
  const st = S.status || {};
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc((S.mode === 'host' ? 'Host · ' : '') + (st.text || ''))}</span>`;
}

function header(extra = '') {
  const g = S.view?.game;
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">Dice Quest</span>
    <span class="grow"></span>
    <span id="status"></span>
    ${extra}
    ${(S.mode === 'host' || S.mode === 'solo') && S.view?.phase !== 'lobby' && g ? `<button class="btn small ghost" data-act="animToggle" id="animbtn" aria-label="Animations on or off" title="Animations ${g.fast ? 'off' : 'on'}">${g.fast ? '⚡' : '✨'}</button>` : ''}
    <button class="btn small ghost" data-act="mute" aria-label="Sound on or off" id="mutebtn">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small helpbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}
const shareBtn = () => `<button class="btn small" data-act="share" aria-label="Invite players">Invite</button>`;

function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : 'game';
  else if (S.mode) screen = 'connecting';
  if (screen === 'game') {
    renderGame(v);
  } else {
    S.board = null;
    if (screen === 'lobby') document.body.dataset.board = v.settings.board || E.DEFAULT_BOARD; else delete document.body.dataset.board;
    if (screen === 'menu') $app.innerHTML = header() + menuHtml();
    else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen" style="justify-content:center;text-align:center"><p class="muted">Connecting to the party…</p></div>`;
    else $app.innerHTML = header(shareBtn()) + lobbyHtml(v);
  }
  S.screen = screen;
  renderStatus();
  renderModal();
}

const onOff = (act, on, onLabel = 'On', offLabel = 'Off') => `<div class="chips"><button class="chipbtn wide ${on ? 'on' : ''}" data-act="${act}" data-v="1">${onLabel}</button><button class="chipbtn wide ${!on ? 'on' : ''}" data-act="${act}" data-v="0">${offLabel}</button></div>`;
const exactBlock = (act, on) => `<div class="optblock"><div class="optlab"><b>Exact roll to win</b><span class="muted">${on ? 'Land on 100 exactly. Overshoot and you stay put.' : 'Any roll that reaches 100 wins.'}</span></div>${onOff(act, on)}</div>`;
const animBlock = (act, on) => `<div class="optblock"><div class="optlab"><b>Animations</b><span class="muted">Off makes every move almost instant</span></div>${onOff(act, on, '✨ On', '⚡ Off')}</div>`;
const BOARD_INFO = {
  classic: { em: '🐍', blurb: 'Numbers 1 to 100, 8 ladders and 8 snakes' },
  wildwood: { em: '🌴', blurb: 'Jungle trail, vines, quicksand and 40 messages' },
  starfall: { em: '🚀', blurb: 'Space route, boosts, meteors, a wormhole and 40 missions' },
};
function boardBlock(val, isHost, act = 'boardSet') {
  return `<div class="optblock"><div class="optlab"><b>Board</b></div><div class="boardpick">${Object.values(E.BOARDS).map((b) => `<button class="bpick bp-${b.id} ${b.id === val ? 'on' : ''}" ${isHost ? `data-act="${act}" data-v="${b.id}"` : 'disabled'} aria-pressed="${b.id === val}"><span class="em">${BOARD_INFO[b.id]?.em || '🎲'}</span><b>${esc(b.name)}</b><small>${BOARD_INFO[b.id]?.blurb || ''}</small></button>`).join('')}</div></div>`;
}

function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const hero = [0, 1, 2, 3].map((c, i) => `<span class="hp" style="--i:${i}">${miniPawn(c, 56)}</span>`).join('');
  return `<div class="screen">
    <div class="hero"><div class="hpawns">${hero}</div><h1>Dice <b>Quest</b></h1><p class="muted" style="margin:6px 0 0">Roll and race to the finish on three boards: classic snakes and ladders, a jungle trail or a space route. 1 to 8 players.</p></div>
    <div class="panel col" data-mode="online solo">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to party <span style="letter-spacing:.12em">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col" data-mode="online">
        <h3 style="margin:0">Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. Up to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>Start a party</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Race bots on this device.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div></div>
        ${boardBlock(S.soloBoard, true, 'soloBoard')}
        ${exactBlock('soloExact', S.soloExact)}
        ${animBlock('soloAnim', S.soloAnim)}
        <button class="btn violet" data-act="solo">Play vs bots</button>
      </div>
      ${passPanel()}
    </div>
    <details class="panel rules"><summary>How to play</summary>${rulesHtml(null)}</details>
  </div>`;
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host';
  const url = S.room ? S.room.shareUrl() : '';
  const n = v.seats.length;
  const total = Math.max(n, v.settings.total || n);
  const humans = v.seats.filter((s) => !s.bot).length;
  const bots = n - humans;
  const open = total - n;
  const seats = v.seats.map((s, i) => `<div class="seat ${s.bot ? 'botseat' : ''}">${miniPawn(i, 32)}
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">🤖 BOT</span>' : ''}${!s.online ? '<span class="tag off">OFFLINE</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat for a player' : 'Remove player'}">${s.bot ? 'Open seat' : '✕'}</button>` : ''}</div>`).join('')
    + Array.from({ length: open }, () => `<div class="seat openseat"><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>
      ${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  const stepper = (act, val, min, max, label, sub) => `<div class="row stepper-row"><span class="grow"><b>${label}</b><br><span class="muted" style="font-size:14px">${sub}</span></span>
      <span class="stepper"><button class="btn small" data-act="${act}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${act}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;
  const exact = v.settings.exact !== false;
  return `<div class="screen lobby">
    <div class="panel col">
      ${isHost ? stepper('total', total, Math.max(2, humans), E.MAX_PLAYERS, 'Total players', `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
        + stepper('bots', bots, 0, total - humans, 'Bots', open ? 'Open seats wait for friends to join' : 'A friend who joins takes a bot\'s seat') : `<h3 style="margin:0">Players (${n}/${total})</h3>`}
      <div class="col" style="gap:8px">${seats}</div>
      ${boardBlock(v.settings.board || E.DEFAULT_BOARD, isHost)}
      ${isHost ? exactBlock('exactSet', exact) + animBlock('animSet', v.settings.anim !== false) : `<p class="muted" style="margin:0;font-size:14px">Exact roll to win: <b>${exact ? 'On' : 'Off'}</b></p>`}
      ${isHost ? `<button class="btn primary" data-act="start" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Waiting for players… (or add a bot)' : `Start game with ${n} players`}</button>
        ${open && n >= 2 ? `<p class="muted" style="margin:0;font-size:13px;text-align:center">${open} open seat${open > 1 ? 's' : ''} will be left out if you start now.</p>` : ''}`
      : `<p class="muted" style="text-align:center;margin:6px 0">Waiting for the host to start…</p>`}
    </div>
    <div class="panel col" style="text-align:center">
      <div class="muted" style="font-weight:700">Party code</div>
      <div class="code-big">${esc(v.code)}</div>
      <div class="qr">${url ? qrSvg(url) : ''}</div>
      <div class="row" style="justify-content:center;flex-wrap:wrap"><button class="btn primary" data-act="shareNative">Share invite</button><button class="btn" data-act="copy">Copy link</button></div>
      <p class="muted" style="margin:0;font-size:14px">Friends can scan the code or open the link. You can switch apps to share. Everyone reconnects when you come back.</p>
    </div>
  </div>`;
}

// ---------- game screen ----------
const DIE_ROT = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
const dieFace = (n, cls) => `<div class="face ${cls}">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => `<i class="${PIPS[n].includes(k) ? 'on' : ''}"></i>`).join('')}</div>`;
const DIE_HTML = `<div class="die3d" id="die">${dieFace(1, 'f1')}${dieFace(2, 'f2')}${dieFace(6, 'f6')}${dieFace(5, 'f5')}${dieFace(3, 'f3')}${dieFace(4, 'f4')}</div>`;
const miniDie = (n) => `<span class="minidie">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => `<i class="${PIPS[n]?.includes(k) ? 'on' : ''}"></i>`).join('')}</span>`;

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  const myIdx = g.players.findIndex((p) => p.id === v.you);
  if (!S.board || S.board.gid !== g.gid || !document.getElementById('boardwrap')) {
    const def = E.boardOf(g.board);
    const cb = cardBox(def);
    document.body.dataset.board = def.id;
    $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + `<div class="screen game b-${def.id}">
      <div class="players" id="hudPlayers"></div>
      <div class="boardwrap" id="boardwrap">${boardSvg(def)}
        ${cb ? `<div class="cardbox ${cb.cls}" id="cardbox" style="left:${cb.x / 10}%;top:${cb.y / 10}%;width:${cb.w / 10}%;height:${cb.h / 10}%"><b class="ch">${cb.cls === 'stone' ? 'Message Stone' : '★ Mission card'}</b><span class="ct" id="cardtext">${cb.cls === 'stone' ? 'Land on a ? stone to read the jungle’s message.' : 'Land on a ★ space to draw a mission.'}</span></div>` : ''}
        <div class="lay" id="slTokens"></div><div class="lay" id="slFx"></div><div class="cardpop" id="cardpop" hidden></div></div>
      <div class="tray" id="tray">
        <button class="diebtn" id="diebtn" data-act="roll" aria-label="Roll the die"><i class="diehalo"></i><div class="diehop"><div class="diescene">${DIE_HTML}</div></div><span class="tap">TAP</span></button>
        <div class="traytxt"><div class="banner" id="banner" aria-live="polite"></div><div class="timerbar" data-timer><i></i></div>${myIdx >= 0 ? '<button class="autobtn" id="autobtn" data-act="autoplay" aria-pressed="false">🤖 Auto <b>Off</b></button>' : ''}</div>
      </div>
      <div class="choice" id="choice" hidden></div>
    </div>`;
    buildTokens(g, def, myIdx);
    watchResize(); _ro?.disconnect(); _ro?.observe(document.getElementById('boardwrap'));
    S.lastEvN = g.events.at(-1)?.n ?? 0;
    S.q = Promise.resolve(); S.qLen = 0;
    S.dieRot = [0, 0];
    if (g.dice) setDie(g.dice);
    showCard(g.card);
  } else {
    const fresh = g.events.filter((e) => e.n > S.lastEvN);
    if (fresh.length) {
      const gap = fresh[0].n !== S.lastEvN + 1;
      S.lastEvN = fresh.at(-1).n;
      if (gap || document.hidden || S.qLen > 3) { S.skip = true; stopAnims(); enqueue(async () => {}); }
      else for (const ev of fresh) enqueue(() => animateEvent(ev));
    }
  }
  if (!S.qLen) settle();
  updateHud(v);
}

const nameOf = (g, pi, v) => (isMe(g.players[pi].id, v) ? 'You' : esc(g.players[pi].name));
function bannerText(v) {
  const g = v.game;
  if (g.phase === 'over' && !S.qLen) { const w = g.players.find((p) => p.id === g.winner); return w ? `<b>${esc(isMe(w.id, v) ? 'You' : w.name)}</b> reached the finish!` : ''; }
  const ev = S.animEv;
  if (S.qLen && ev) {
    if (ev.kind === 'skip') return `<b>${nameOf(g, ev.who, v)}</b> ${isMe(g.players[ev.who].id, v) ? 'skip' : 'skips'} this turn`;
    if (ev.d) return `<b>${nameOf(g, ev.who, v)}</b> ${ev.picked ? 'picked' : 'rolled'} ${ev.d}${ev.d2 ? ` and ${ev.d2}` : ''}`;
    return `<b>${nameOf(g, ev.who, v)}</b> made a pick`;
  }
  const cur = g.players[g.turn];
  if (g.phase === 'choose' && g.choice) return cur.id === v.you && !cur.auto ? `<b>${v.pass ? esc(cur.name) + ', your pick' : 'Your pick'}:</b> ${esc(g.choice.prompt)}` : `<b>${esc(cur.name)}</b> is picking…`;
  if (cur.id === v.you && !cur.auto) return `<b>${v.pass ? esc(cur.name) + "'s turn!" : 'Your turn!'}</b> Tap the die${modText(cur.mod) ? ` <span class="modtag">${modText(cur.mod)}</span>` : ''}`;
  return `<b>${esc(cur.name)}</b> is rolling…`;
}
const modText = (m) => (!m ? '' : m.k === 'double' ? '×2 roll' : m.k === 'half' ? '½ roll' : m.k === 'low2' ? 'lower of 2 dice' : m.k === 'cap' ? `max ${m.n}` : m.k === 'reverse' ? 'backward' : m.k === 'choose' ? 'pick 1–6' : '');

function updateHud(v) {
  const g = v.game;
  const def = E.boardOf(g.board);
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  const cur = g.players[g.turn];
  const me = g.players.find((p) => p.id === v.you);
  const myTurn = cur.id === v.you && g.phase !== 'over' && !cur.auto;
  const busy = S.qLen > 0;
  const tk = g.gid + ':' + g.turn + ':' + g.seq + ':' + g.phase + ':' + busy;
  if (S.turnKey !== tk) {
    S.turnKey = tk;
    S.turnDeadline = Date.now() + Math.min(E.TURN_MS + 6000, g.turnLeft ?? E.TURN_MS);
    runTimerBar();
    if (myTurn && !busy && S.prevTurn !== g.seq) { S.prevTurn = g.seq; sfx.turn(); try { navigator.vibrate?.(50); } catch {} }
  }
  const hp = document.getElementById('hudPlayers');
  hp.style.setProperty('--cols', g.players.length <= 2 ? 2 : 4);
  const showTurn = busy ? -1 : g.turn;
  const chips = g.players.map((p, i) => {
    const isT = i === showTurn && g.phase !== 'over';
    const sq = S.disp?.[i] ?? p.pos;
    const badges = (p.shield ? '<i title="Shield">🛡️</i>' : '') + (p.skip ? '<i title="Skips next turn">💤</i>' : '') + (p.mod ? `<i title="${modText(p.mod)}">✨</i>` : '');
    return `<div class="pchip ${isT ? 'turn' : ''} ${seatsOnline[p.id] === false ? 'away' : ''}" style="--pc:${colorOf(p.color)}">
      <span class="pk" ${isT ? 'data-timer' : ''}>${miniPawn(p.color, 24)}</span>
      <span class="pt"><span class="pn">${esc(isMe(p.id, v) ? 'You' : p.name)}</span><span class="psq">${def.words.space} <b>${sq}</b>${badges ? `<span class="bdg">${badges}</span>` : ''}</span></span>
      ${p.bot ? '<span class="tag">BOT</span>' : p.auto ? '<span class="tag auto">AUTO</span>' : seatsOnline[p.id] === false ? '<span class="tag off">AWAY</span>' : ''}
    </div>`;
  }).join('');
  if (hp._h !== chips) { hp._h = chips; hp.innerHTML = chips; }
  const tray = document.getElementById('tray');
  const shownColor = busy && S.animEv ? g.players[S.animEv.who].color : cur.color;
  if (tray._pc !== shownColor) { tray._pc = shownColor; tray.style.setProperty('--pc', colorOf(shownColor)); }
  const canRoll = myTurn && g.phase === 'roll' && !busy;
  const db = document.getElementById('diebtn');
  db.classList.toggle('can', canRoll);
  // Still tappable while the last move finishes animating: the roll goes once it's done.
  db.disabled = !(myTurn && g.phase === 'roll') || db.classList.contains('wait');
  if (!(myTurn && g.phase === 'roll')) dieWaiting(false);
  tray.classList.toggle('mine', canRoll || (myTurn && g.phase === 'choose' && !busy));
  tray.classList.toggle('botturn', !!cur.bot || !!cur.auto || g.phase === 'over' || busy);
  const bn = document.getElementById('banner');
  const bt = bannerText(v);
  if (bn && bn._h !== bt) { bn._h = bt; bn.innerHTML = bt; }
  const ab = document.getElementById('animbtn');
  if (ab) { ab.textContent = g.fast ? '⚡' : '✨'; ab.title = 'Animations ' + (g.fast ? 'off' : 'on'); }
  const autoBtn = document.getElementById('autobtn');
  if (autoBtn) {
    const on = !!me?.auto;
    if (autoBtn._on !== on) { autoBtn._on = on; autoBtn.classList.toggle('on', on); autoBtn.setAttribute('aria-pressed', on); autoBtn.innerHTML = `🤖 Auto <b>${on ? 'On' : 'Off'}</b>`; }
    autoBtn.hidden = g.phase === 'over';
  }
  renderChoice(v, myTurn && g.phase === 'choose' && !busy);
  afterSettle(v);
}

/** The pick panel: a player, one of two cards, or a number. */
function renderChoice(v, mine) {
  const el = document.getElementById('choice');
  if (!el) return;
  const g = v.game, c = g.choice;
  let h = '';
  if (mine && c && S.sentChoice !== g.seq) {
    const def = E.boardOf(g.board);
    let opts;
    if (c.kind === 'number') opts = c.options.map((n) => `<button class="copt num" data-act="pick" data-v="${n}" aria-label="Move ${n}">${miniDie(n)}<b>${n}</b></button>`).join('');
    else if (c.kind === 'card') opts = c.options.map((i) => `<button class="copt card ${cardBox(def)?.cls || ''}" data-act="pick" data-v="${i}">${esc(def.cards[i].text)}</button>`).join('');
    else opts = c.options.map((pi) => { const p = g.players[pi]; return `<button class="copt who" data-act="pick" data-v="${pi}" style="--pc:${colorOf(p.color)}">${miniPawn(p.color, 26)}<span><b>${esc(p.name)}</b><small>${def.words.space} ${p.pos}</small></span></button>`; }).join('');
    h = `<div class="cprompt">${esc(c.prompt)}</div><div class="copts ${c.kind}">${opts}</div>`;
  }
  if (el._h === h) return;
  el._h = h;
  el.innerHTML = h;
  el.hidden = !h;
  if (h && !reduceMotion) el.animate([{ transform: 'translateY(16px) scale(.96)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.2,1.4,.4,1)' });
}

/** Shrink the card text until the whole message fits its box in the middle of the board. */
function fitCard() {
  const box = document.getElementById('cardbox');
  if (!box || !S.board?.k) return;
  let size = Math.max(10, 24 * S.board.k);
  box.style.fontSize = size.toFixed(1) + 'px';
  for (let i = 0; i < 14 && (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1) && size > 7; i++) {
    size *= 0.92;
    box.style.fontSize = size.toFixed(1) + 'px';
  }
}

/** Show a card's text in the middle of the board. */
function showCard(card) {
  const box = document.getElementById('cardbox'), t = document.getElementById('cardtext');
  if (!box || !t || !card) return;
  box.style.setProperty('--pc', colorOf(S.board.g.players[card.by]?.color ?? 0));
  if (t.textContent !== card.text) { t.textContent = card.text; fitCard(); }
}

/**
 * A freshly drawn card pops up big over the board for 3 seconds, so everyone
 * can read it, then settles into the box in the middle before anything moves.
 */
async function popCard(card, ms) {
  const pop = document.getElementById('cardpop');
  const def = S.board.def, p = S.board.g.players[card.by];
  const box = cardBox(def);
  if (!pop) { showCard(card); await wait(ms); return; }
  const mine = !!S.view && isMe(p.id, S.view);
  pop.className = 'cardpop ' + (box?.cls || '');
  pop.style.setProperty('--pc', colorOf(p.color));
  pop.innerHTML = `<div class="cpcard"><div class="cphead">${box?.cls === 'stone' ? '🪨 ' + esc(def.words.card) : '★ ' + esc(def.words.card)}</div>
    <div class="cptext">${esc(card.text)}</div>
    <div class="cpwho">${miniPawn(p.color, 22)}<span>${mine ? 'Your card' : esc(p.name) + "'s card"}</span></div>
    <div class="cpbar"><i></i></div></div>`;
  pop.hidden = false;
  const el = pop.firstElementChild;
  if (reduceMotion || S.skip) { showCard(card); await wait(ms); pop.hidden = true; return; }
  const inMs = 350, outMs = 400, hold = Math.max(800, ms - inMs - outMs);
  el.animate(box?.cls === 'stone'
    ? [{ transform: 'scale(.3) translateY(40px)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.7 }, { transform: 'scale(1)', opacity: 1 }]
    : [{ transform: 'rotateY(90deg) scale(.4)', opacity: 0 }, { transform: 'rotateY(0) scale(1.06)', opacity: 1, offset: 0.7 }, { transform: 'scale(1)', opacity: 1 }], { duration: inMs, easing: 'ease-out', fill: 'forwards' });
  pop.querySelector('.cpbar i').animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: inMs + hold, easing: 'linear', fill: 'forwards' });
  await wait(inMs + hold);
  showCard(card);
  const cb = document.getElementById('cardbox');
  if (cb) { cb.classList.add('glow'); setTimeout(() => cb.classList.remove('glow'), 1600); }
  await new Promise((r) => { const a = el.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.35)', opacity: 0 }], { duration: outMs, easing: 'ease-in', fill: 'forwards' }); a.onfinish = r; setTimeout(r, outMs + 200); });
  pop.hidden = true;
}

// ---------- tokens ----------
function buildTokens(g, def, myIdx) {
  const layer = document.getElementById('slTokens');
  layer.innerHTML = g.players.map((p, pi) => `<div class="tok ${pi === myIdx ? 'me' : ''}" data-pi="${pi}"><div class="pin"><svg viewBox="0 0 40 48" aria-hidden="true">${pawnSvg(colorOf(p.color))}</svg></div></div>`).join('');
  const els = [...layer.children];
  els.forEach((el) => { el._pin = el.querySelector('.pin'); });
  const st = g.players.map(() => ({ x: 0, y: 0, lift: 0, sc: 1, sy: 1, rot: 0, op: 1 }));
  S.board = { gid: g.gid, def, els, st, g, myIdx, tk: def.kind === 'grid' ? 82 : 68 };
  S.disp = g.players.map((p) => p.pos);
  measureBoard();
  layoutAll(false);
}

function measureBoard() {
  const b = S.board, w = document.getElementById('boardwrap');
  if (!b || !w) return;
  b.k = w.clientWidth / 1000;
  b.size = b.tk * b.k;
  document.getElementById('slTokens').style.setProperty('--tks', b.size.toFixed(2) + 'px');
  const cb = document.getElementById('cardbox');
  if (cb) fitCard();
  b.st.forEach((_, pi) => draw(pi));
}
let _ro = null;
function watchResize() {
  if (_ro || !window.ResizeObserver) return;
  _ro = new ResizeObserver(() => { if (S.board && document.getElementById('boardwrap')) { measureBoard(); layoutAll(false); } });
}

function draw(pi) {
  const b = S.board;
  const s = b.st[pi], el = b.els[pi];
  if (!el || !b.k) return;
  const k = b.k, size = b.size;
  const o = `translate3d(${(s.x * k - size / 2).toFixed(1)}px, ${(s.y * k - size * 0.92).toFixed(1)}px, 0)`;
  const p = `translateY(${(-s.lift * k).toFixed(1)}px) rotate(${s.rot.toFixed(1)}deg) scale(${s.sc.toFixed(3)}, ${(s.sc * s.sy).toFixed(3)})`;
  if (S.rec) {
    // A tween is being sampled: record this frame instead of painting it.
    const list = S.rec.get(pi) || [];
    if (list.length && list[list.length - 1].offset === S.recT) list.pop();
    list.push({ offset: S.recT, o, p, op: s.op });
    S.rec.set(pi, list);
    return;
  }
  el.style.transform = o;
  el._pin.style.transform = p;
  if (el._o !== s.op) { el._o = s.op; el.style.opacity = s.op; }
}

/** Foot point of a token standing alone on space n. */
function foot(n) {
  const c = E.spaceXY(S.board.def, n);
  return S.board.def.kind === 'grid' ? { x: c.x, y: c.y + c.h * 0.3 } : { x: c.x, y: c.y + 8 };
}

/** Where each token stands: tokens sharing a space spread out across it. */
function targets() {
  const b = S.board, def = b.def;
  const groups = {};
  S.disp.forEach((sq, pi) => { (groups[sq] ||= []).push(pi); });
  const out = [];
  for (const [sq, list] of Object.entries(groups)) {
    const f0 = foot(Number(sq));
    const c = E.spaceXY(def, Number(sq));
    const n = list.length;
    list.forEach((pi, i) => {
      if (n === 1) { out[pi] = { ...f0, sc: 1 }; return; }
      const cols = n <= 4 ? 2 : n <= 6 ? 3 : 4;
      const rows = Math.ceil(n / cols);
      const col = i % cols, row = Math.floor(i / cols);
      const sc = n <= 2 ? 0.8 : n <= 4 ? 0.66 : 0.55;
      const w = def.kind === 'grid' ? c.w / (cols + 0.4) : 22;
      const h = def.kind === 'grid' ? c.h * 0.3 : 16;
      out[pi] = { x: f0.x + (col - (cols - 1) / 2) * w, y: f0.y + (def.kind === 'grid' ? 0.06 * c.h : 6) - (rows - 1 - row) * h, sc };
    });
  }
  return out;
}

function layoutAll(animate = true, skip = -1) {
  const b = S.board;
  if (!b) return Promise.resolve();
  const T = targets();
  const moves = [];
  b.st.forEach((s, pi) => {
    if (pi === skip) return;
    const t = T[pi];
    if (!animate || reduceMotion) { Object.assign(s, { x: t.x, y: t.y, sc: t.sc, lift: 0, rot: 0, sy: 1, op: 1 }); draw(pi); return; }
    if (Math.abs(s.x - t.x) + Math.abs(s.y - t.y) + Math.abs(s.sc - t.sc) < 0.05) return;
    moves.push({ s, pi, x0: s.x, y0: s.y, c0: s.sc, t });
  });
  b.st.forEach((_, pi) => { b.els[pi].style.zIndex = Math.round(T[pi].y * 4) + (pi === b.myIdx ? 1 : 0); });
  if (!moves.length) return Promise.resolve();
  return tween(220, (e) => { for (const m of moves) { m.s.x = m.x0 + (m.t.x - m.x0) * e; m.s.y = m.y0 + (m.t.y - m.y0) * e; m.s.sc = m.c0 + (m.t.sc - m.c0) * e; draw(m.pi); } });
}

/** After animations: make sure the board shows exactly the latest state. */
function settle() {
  const g = S.view?.game;
  if (!g || !S.board || S.board.gid !== g.gid) return;
  S.board.g = g;
  S.disp = g.players.map((p) => p.pos);
  S.board.st.forEach((s) => { s.rot = 0; s.sy = 1; s.lift = 0; s.op = 1; });
  layoutAll(true);
  if (g.dice && S.shownDice !== g.seq) setDie(g.dice);
  showCard(g.card);
}

// ---------- animation helpers ----------
const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/**
 * Animate tokens on the GPU. fn(e) moves tokens and calls draw(); instead of running it every
 * frame on the main thread, it is sampled up front into keyframes that the compositor plays.
 */
const liveAnims = new Set();
function stopAnims() { for (const a of [...liveAnims]) a.finish(); }
function gpuAnim(el, frames, ms) {
  for (const a of el._anims || []) a.cancel();
  const a = el.animate(frames, { duration: ms, easing: 'linear' });
  el._anims = [a];
  liveAnims.add(a);
  return a.finished.catch(() => {}).finally(() => liveAnims.delete(a));
}
function tween(ms, fn, ease = easeIO) {
  if (reduceMotion || S.skip || ms <= 0 || !S.board?.k) { fn(1); return Promise.resolve(); }
  const n = Math.max(2, Math.min(120, Math.round(ms / 16)));
  const rec = new Map();
  S.rec = rec;
  try { for (let i = 0; i <= n; i++) { S.recT = i / n; fn(ease(i / n)); } } finally { S.rec = null; }
  const runs = [];
  for (const [pi, frames] of rec) {
    const el = S.board.els[pi];
    if (!el) continue;
    draw(pi); // the resting style is the end state; the animation plays over it
    el._o = frames[frames.length - 1].op;
    runs.push(gpuAnim(el, frames.map((f) => ({ offset: f.offset, transform: f.o, opacity: f.op })), ms));
    runs.push(gpuAnim(el._pin, frames.map((f) => ({ offset: f.offset, transform: f.p })), ms));
  }
  return Promise.race([Promise.all(runs), wait(ms + 600)]); // never hang if a tab stops animating
}
const wait = (ms) => (reduceMotion || S.skip ? Promise.resolve() : sleep(ms));

function enqueue(fn) {
  S.qLen++;
  S.q = S.q.then(fn).catch((e) => console.warn('[dice race anim]', e)).then(() => {
    S.qLen--;
    if (!S.qLen) { S.skip = false; S.animEv = null; settle(); if (S.view?.game) updateHud(S.view); renderModal(); }
  });
}

/** Once the screen has caught up, roll if the player already tapped the die. */
function afterSettle(v) {
  if (!S.mode || S.qLen || !v?.game) return;
  const g = v.game;
  if (g.players[g.turn]?.id !== v.you || g.players[g.turn].auto || g.phase === 'over') { S.wantRoll = false; return; }
  if (g.phase === 'roll' && S.wantRoll) { S.wantRoll = false; act({ type: 'roll' }); dieWaiting(true); }
}

/** The die wiggles from the tap until the roll comes back, so a tap always shows. */
function dieWaiting(on) {
  const db = document.getElementById('diebtn');
  if (!db) return;
  db.classList.toggle('wait', on);
  clearTimeout(S.dieWaitT);
  if (on) S.dieWaitT = setTimeout(() => db.classList.remove('wait'), 4000);
}

const fxOn = () => !reduceMotion && !S.skip && S.board?.k;
function fx(cls, x, y, w, h, style = {}) {
  const k = S.board.k;
  const el = document.createElement('i');
  el.className = 'fx ' + cls;
  Object.assign(el.style, { left: (x * k - (w * k) / 2).toFixed(1) + 'px', top: (y * k - (h * k) / 2).toFixed(1) + 'px', width: (w * k).toFixed(1) + 'px', height: (h * k).toFixed(1) + 'px' }, style);
  document.getElementById('slFx')?.appendChild(el);
  return el;
}
function play(el, frames, ms, easing = 'ease-out') {
  const a = el.animate(frames, { duration: ms, easing, fill: 'forwards' });
  a.onfinish = () => el.remove();
  return a;
}
function floatText(x, y, text, color, size = 46) {
  if (!fxOn()) return;
  const k = S.board.k;
  x = Math.max(160, Math.min(840, x));
  y = Math.max(60, y);
  const el = fx('ftext', x, y, 700, size * 1.3, { color, fontSize: (size * k).toFixed(1) + 'px', lineHeight: (size * 1.3 * k).toFixed(1) + 'px' });
  el.textContent = text;
  const up = -90 * k;
  play(el, [{ transform: 'translateY(0) scale(.6)', opacity: 1 }, { transform: `translateY(${up * 0.25}px) scale(1.1)`, opacity: 1, offset: 0.25 }, { transform: `translateY(${up * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.75 }, { transform: `translateY(${up}px) scale(1.1)`, opacity: 0 }], 1800);
}
function sparks(x, y, colors, n = 10, dist = 80) {
  if (!fxOn()) return;
  const k = S.board.k;
  for (let i = 0; i < n; i++) {
    const a = (360 * i) / n + Math.random() * 20;
    const r = dist * (0.6 + Math.random() * 0.6) * k;
    const el = fx('spark', x, y, 50, 9, { background: colors[i % colors.length] });
    play(el, [{ transform: `rotate(${a}deg) translateX(0) scaleX(.4)`, opacity: 1 }, { transform: `rotate(${a}deg) translateX(${r}px) scaleX(1)`, opacity: 0 }], 520);
  }
}
function ring(x, y, color, r = 70, ms = 600) {
  if (!fxOn()) return;
  const el = fx('ringfx', x, y, r * 2, r * 2, { borderColor: color });
  play(el, [{ transform: 'scale(.1)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], ms);
}
function shake() {
  const w = document.getElementById('boardwrap');
  if (!w || reduceMotion || S.skip) return;
  w.classList.remove('shake'); void w.offsetWidth; w.classList.add('shake');
}

async function hop(pi, to, { lift = 34, ms = E.STEP_MS - 15 } = {}) {
  const s = S.board.st[pi];
  const x0 = s.x, y0 = s.y, c0 = s.sc;
  S.board.els[pi].style.zIndex = 99999;
  await tween(ms, (e) => {
    s.x = x0 + (to.x - x0) * e;
    s.y = y0 + (to.y - y0) * e;
    s.lift = Math.sin(Math.PI * e) * lift;
    s.sy = e < 0.15 ? 1 - e * 0.8 : e > 0.85 ? 1 - (1 - e) * 0.8 : 1.05;
    s.sc = c0 + (1 - c0) * e;
    draw(pi);
  }, (t) => t);
  s.sy = 1; s.lift = 0; draw(pi);
}

// ---------- dice ----------
function setDie(n) {
  const die = document.getElementById('die');
  if (!die || !DIE_ROT[n]) return;
  const [rx, ry] = DIE_ROT[n];
  S.dieRot = [rx, ry];
  die.style.transition = 'none';
  die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  S.shownDice = S.view?.game?.seq;
}
async function rollDie(n) {
  dieWaiting(false);
  const die = document.getElementById('die');
  if (!die || !DIE_ROT[n]) return;
  sfx.roll();
  if (reduceMotion || S.skip) { setDie(n); return; }
  const [rx, ry] = DIE_ROT[n];
  const sx = 720 + 360 * Math.floor(Math.random() * 2), sy = 720 + 360 * Math.floor(Math.random() * 2);
  const from = `rotateX(${S.dieRot[0]}deg) rotateY(${S.dieRot[1]}deg)`;
  const to = `rotateX(${rx + sx}deg) rotateY(${ry + sy}deg)`;
  const hopEl = document.querySelector('#diebtn .diehop');
  die.style.transition = 'none';
  die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  S.dieRot = [rx, ry];
  const ms = S.board?.g?.fast ? 350 : 800;
  const anim = die.animate([{ transform: from }, { transform: to }], { duration: ms, easing: 'cubic-bezier(.2,.75,.3,1)' });
  hopEl?.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(-26px) rotate(-8deg)', offset: 0.3 }, { transform: 'translateY(0) rotate(4deg)', offset: 0.75 }, { transform: 'translateY(-5px)', offset: 0.88 }, { transform: 'translateY(0)' }], { duration: ms, easing: 'ease-out' });
  await new Promise((r) => { anim.onfinish = r; setTimeout(r, ms + 200); });
  sfx.land();
}

// ---------- event animation ----------
async function animateEvent(ev) {
  const b = S.board;
  if (!b) return;
  S.animEv = ev;
  if (S.view) updateHud(S.view);
  const fast = b.g.fast;
  if (ev.kind === 'skip') {
    const s = b.st[ev.who];
    sfx.bump();
    floatText(s.x, s.y - 70, 'Skipped 💤', '#d6c8ff', 40);
    ring(s.x, s.y - 20, '#b9a6ff', 60, 700);
    await tween(fast ? 200 : 900, (e) => { s.rot = Math.sin(e * Math.PI * 3) * 8; s.sy = 1 - Math.sin(e * Math.PI) * 0.15; draw(ev.who); });
    s.rot = 0; s.sy = 1; draw(ev.who);
    return;
  }
  if (ev.d) await rollDie(ev.d);
  S.shownDice = ev.n;
  for (const st of ev.steps || []) {
    await animStep(st, ev);
    if (S.view) updateHud(S.view);
  }
  await layoutAll(true);
}

async function animStep(st, ev) {
  const b = S.board, fast = b.g.fast;
  const pcol = (pi) => colorOf(b.g.players[pi].color);
  const s = st.pi != null ? b.st[st.pi] : null;
  switch (st.t) {
    case 'walk': {
      const dir = Math.sign(st.to - st.from);
      if (fast) { S.disp[st.pi] = st.to; await hop(st.pi, foot(st.to), { lift: 60, ms: 260 }); break; }
      for (let sq = st.from + dir; dir > 0 ? sq <= st.to : sq >= st.to; sq += dir) {
        sfx.step(Math.abs(sq - st.from), dir < 0);
        await hop(st.pi, foot(sq));
        S.disp[st.pi] = sq;
      }
      break;
    }
    case 'jump': await animJump(st, pcol(st.pi)); S.disp[st.pi] = st.to; break;
    case 'stay':
      floatText(s.x, s.y - 70, `Need ${st.need}`, '#fff', 40);
      sfx.bump();
      await tween(fast ? 120 : 420, (e) => { s.rot = Math.sin(e * Math.PI * 4) * 12; s.lift = Math.sin(e * Math.PI) * 14; draw(st.pi); });
      s.rot = 0; s.lift = 0; draw(st.pi);
      break;
    case 'trap': {
      const def = b.def;
      sfx.trap(def.id === 'starfall');
      floatText(s.x, s.y - 70, def.words.trap || 'Trapped!', '#d6c8ff', 40);
      if (fxOn()) {
        const el = fx(def.id === 'starfall' ? 'vortex' : 'net', s.x, s.y - 18, 110, 110);
        play(el, [{ transform: 'scale(.2) rotate(0)', opacity: 0 }, { transform: 'scale(1.1) rotate(200deg)', opacity: 1, offset: 0.4 }, { transform: 'scale(1) rotate(320deg)', opacity: 0.9, offset: 0.8 }, { transform: 'scale(.6) rotate(400deg)', opacity: 0 }], fast ? 300 : 700);
      }
      await tween(fast ? 150 : 600, (e) => { s.sc = 1 - Math.sin(e * Math.PI) * 0.35; s.rot = Math.sin(e * Math.PI * 4) * 10; draw(st.pi); });
      s.sc = 1; s.rot = 0; draw(st.pi);
      break;
    }
    case 'card': {
      sfx.card();
      const g = b.g;
      void g;
      await popCard({ i: st.i, text: st.text, by: st.pi }, E.CARD_MS - 100);
      sparks(500, 500, ['#fff', '#ffe066', pcol(st.pi)], 10, 150);
      break;
    }
    case 'shield':
      sfx.shield();
      floatText(s.x, s.y - 70, '🛡️ Shield!', '#9fe8ff', 40);
      ring(s.x, s.y - 20, '#9fe8ff', 70, 700);
      await wait(fast ? 200 : 650);
      break;
    case 'note': {
      const t = b.st[st.pi];
      floatText(t.x, t.y - 70, st.text, '#fff6c9', 34);
      sfx.note();
      await wait(fast ? 250 : 650);
      break;
    }
    case 'gamble': {
      floatText(s.x, s.y - 60, `🎲 ${st.d}`, '#fff', 44);
      sfx.roll();
      await wait(fast ? 300 : 700);
      floatText(s.x, s.y - 20, st.delta > 0 ? `+${st.delta}` : st.delta < 0 ? `${st.delta}` : 'Safe!', st.delta >= 0 ? '#b7ff5a' : '#ff8a8a', 40);
      await wait(fast ? 100 : 350);
      break;
    }
    case 'rolls': {
      sfx.roll();
      st.rolls.forEach((r, pi) => { const t = b.st[pi]; floatText(t.x, t.y - 60 - pi * 4, `🎲 ${r}`, r === st.low ? '#ff8a8a' : '#fff', 34); });
      await wait(fast ? 900 : 1600);
      break;
    }
    case 'mass': {
      sfx.whoosh(st.moves.some((m) => m.to < m.from));
      const list = st.moves.map((m) => ({ ...m, s: b.st[m.pi], a: { x: b.st[m.pi].x, y: b.st[m.pi].y }, z: foot(m.to) }));
      for (const m of list) { b.els[m.pi].style.zIndex = 99990; floatText(m.a.x, m.a.y - 60, `${m.to > m.from ? '+' : '−'}${Math.abs(m.to - m.from)}`, m.to > m.from ? '#b7ff5a' : '#ff8a8a', 34); }
      await tween(fast ? 250 : 700, (e) => { for (const m of list) { m.s.x = m.a.x + (m.z.x - m.a.x) * e; m.s.y = m.a.y + (m.z.y - m.a.y) * e; m.s.lift = Math.sin(e * Math.PI) * 60; draw(m.pi); } });
      for (const m of list) { m.s.lift = 0; S.disp[m.pi] = m.to; draw(m.pi); }
      break;
    }
    case 'swap': {
      sfx.swap();
      const A = b.st[st.a], B = b.st[st.b];
      const a0 = { x: A.x, y: A.y }, b0 = { x: B.x, y: B.y };
      const a1 = foot(st.pb), b1 = foot(st.pa);
      floatText((a0.x + b0.x) / 2, Math.min(a0.y, b0.y) - 60, 'Swap!', '#ffe066', 44);
      await tween(fast ? 250 : 900, (e) => {
        A.x = a0.x + (a1.x - a0.x) * e; A.y = a0.y + (a1.y - a0.y) * e; A.lift = Math.sin(e * Math.PI) * 90;
        B.x = b0.x + (b1.x - b0.x) * e; B.y = b0.y + (b1.y - b0.y) * e; B.lift = Math.sin(e * Math.PI) * 50;
        A.rot = e * 360; B.rot = -e * 360; draw(st.a); draw(st.b);
      });
      A.lift = B.lift = A.rot = B.rot = 0;
      S.disp[st.a] = st.pb; S.disp[st.b] = st.pa;
      draw(st.a); draw(st.b);
      break;
    }
    case 'win':
      await animWin(st.pi, pcol(st.pi));
      break;
  }
}

async function animJump(st, color) {
  const b = S.board, s = b.st[st.pi], pi = st.pi, fast = b.g.fast;
  const A = foot(st.from), B = foot(st.to);
  const ms = fast ? 320 : E.JUMP_MS;
  const up = st.to > st.from;
  const words = { ladder: 'Ladder!', snake: 'Snake!', wormhole: 'Wormhole!' };
  floatText(A.x, A.y - 80, (words[st.kind] || st.label || (up ? 'Shortcut!' : 'Oops!')) + (st.kind === 'shortcut' || st.kind === 'hazard' ? '!' : ''), up ? '#ffe066' : st.kind === 'wormhole' ? '#e0b8ff' : '#ff8a8a', 42);
  b.els[pi].style.zIndex = 99999;
  if (st.kind === 'ladder') {
    sfx.climb();
    sparks(A.x, A.y - 20, ['#fff', '#ffe066', color], 8, 60);
    await tween(ms, (e) => { s.x = A.x + (B.x - A.x) * e; s.y = A.y + (B.y - A.y) * e; s.lift = Math.abs(Math.sin(e * Math.PI * 6)) * 8; s.sc = 1 + Math.sin(e * Math.PI) * 0.15; draw(pi); });
    s.lift = 0; s.sc = 1; draw(pi);
    sparks(B.x, B.y - 20, ['#fff', '#ffe066', color], 10, 80);
  } else if (st.kind === 'snake') {
    const pts = E.snakePath(b.def, st.from, st.to, 90);
    const off = A.y - E.cellXY(b.def, st.from).y;
    sfx.hiss();
    shake();
    await tween(fast ? 60 : 220, (e) => { s.sy = 1 - Math.sin(e * Math.PI) * 0.35; draw(pi); });
    await tween(ms, (e) => {
      const t = e * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(t)), u = t - i;
      s.x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u;
      s.y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u + off;
      s.rot = Math.sin(e * Math.PI * 5) * 18; s.sy = 1;
      draw(pi);
    }, (t) => t * t * (3 - 2 * t));
    s.rot = 0; draw(pi);
    sfx.thud();
  } else if (st.kind === 'wormhole') {
    sfx.warp();
    if (fxOn()) { const el = fx('vortex', A.x, A.y - 18, 120, 120); play(el, [{ transform: 'scale(.2) rotate(0)', opacity: 0 }, { transform: 'scale(1.1) rotate(300deg)', opacity: 1, offset: 0.5 }, { transform: 'scale(.3) rotate(600deg)', opacity: 0 }], ms); }
    await tween(ms * 0.45, (e) => { s.sc = 1 - e * 0.95; s.rot = e * 540; s.op = 1 - e * 0.8; draw(pi); });
    s.x = B.x; s.y = B.y; draw(pi);
    if (fxOn()) { const el = fx('vortex', B.x, B.y - 18, 120, 120); play(el, [{ transform: 'scale(.3) rotate(0)', opacity: 0 }, { transform: 'scale(1.1) rotate(-300deg)', opacity: 1, offset: 0.5 }, { transform: 'scale(.2) rotate(-600deg)', opacity: 0 }], ms); }
    await tween(ms * 0.55, (e) => { s.sc = 0.05 + e * 0.95; s.rot = 540 + e * 180; s.op = 0.2 + e * 0.8; draw(pi); });
    s.sc = 1; s.rot = 0; s.op = 1; draw(pi);
    ring(B.x, B.y - 18, '#c77dff', 70, 600);
  } else {
    // shortcut, boost, hazard, meteor: fly along the arrow's curve
    const c = arc([A.x, A.y], [B.x, B.y], BEND[st.kind] ?? (up ? 0.3 : -0.3));
    if (up) { sfx.climb(); sparks(A.x, A.y - 20, ['#fff', st.kind === 'boost' ? '#5ff2ff' : '#7fd46b', color], 8, 60); }
    else {
      sfx.hiss(st.kind === 'meteor');
      shake();
      if (st.kind === 'meteor' && fxOn()) { const m = fx('meteor', A.x + 140, A.y - 240, 60, 60); play(m, [{ transform: 'translate(0,0) scale(.6)', opacity: 1 }, { transform: `translate(${-140 * b.k}px, ${220 * b.k}px) scale(1.2)`, opacity: 1 }], fast ? 150 : 380, 'ease-in'); await wait(fast ? 150 : 380); sparks(A.x, A.y - 20, ['#fff', '#ffb34a', '#ff5a4a'], 12, 90); }
    }
    const lift = up ? 50 : 20;
    await tween(ms, (e) => {
      const u = 1 - e;
      s.x = u * u * A.x + 2 * u * e * c.c[0] + e * e * B.x;
      s.y = u * u * A.y + 2 * u * e * c.c[1] + e * e * B.y;
      s.lift = Math.sin(e * Math.PI) * lift;
      s.rot = up ? Math.sin(e * Math.PI) * -12 : e * 360;
      s.sc = 1 + Math.sin(e * Math.PI) * (up ? 0.25 : 0.1);
      draw(pi);
    }, up ? easeIO : (t) => t * t);
    s.rot = 0; s.sc = 1; s.lift = 0; draw(pi);
    if (up) sparks(B.x, B.y - 20, ['#fff', '#ffe066', color], 10, 80);
    else { sfx.thud(); ring(B.x, B.y - 10, '#ff8a8a', 60, 500); }
  }
  await wait(fast ? 60 : 200);
}

async function animWin(pi, color) {
  const s = S.board.st[pi];
  S.board.els[pi].style.zIndex = 99999;
  sfx.win();
  sparks(s.x, s.y - 30, ['#ffd75a', '#fff', color], 14, 120);
  ring(s.x, s.y - 20, '#ffd75a', 90, 800);
  for (let k = 0; k < 2; k++) await tween(300, (e) => { s.lift = Math.sin(Math.PI * e) * 50; draw(pi); });
}

// ---------- modals ----------
function renderModal() {
  document.querySelector('.modal-bg')?.remove();
  const v = S.view;
  let html = '';
  if (S.modal === 'rules') {
    html = `<div class="modal panel col rules"><h3 style="margin:0">How to play</h3>${rulesHtml(S.view?.game?.board || S.view?.settings?.board)}
      <button class="btn primary" data-act="closeModal">Got it</button></div>`;
  } else if (S.modal === 'invite' && S.room) {
    const url = S.room.shareUrl();
    html = `<div class="modal panel col" style="text-align:center"><div class="muted" style="font-weight:700">Party code</div><div class="code-big">${esc(S.room.code)}</div>
      <div class="qr">${qrSvg(url)}</div>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="shareNative">Share</button><button class="btn" data-act="copy">Copy link</button></div>
      <button class="btn ghost" data-act="closeModal">Close</button></div>`;
  } else if (v?.game && v.phase === 'over' && v.game.winner) {
    const g = v.game;
    if (S.qLen) return; // shown once the last move has played out
    const w = g.players.find((p) => p.id === g.winner);
    const mine = isMe(g.winner, v);
    if (S._celebrated !== g.gid) {
      S._celebrated = g.gid;
      S._celebrateUntil = Date.now() + 3600;
      setTimeout(() => celebrate(mine ? 'You!' : (w?.name || ''), { sub: mine ? `You reached ${g.size} first!` : `reached ${g.size} first!`, duration: 3000 }), 200);
      setTimeout(renderModal, 3700);
    }
    if (Date.now() < S._celebrateUntil) return;
    const isHost = S.mode === 'host' || S.mode === 'solo';
    const rows = E.standings(g).map((p, i) => `<div class="row standing">${miniPawn(p.color, 28)}<span class="grow">${i + 1}. ${esc(p.name)}${isMe(p.id, v) ? ' (you)' : ''}</span><b>Square ${p.pos}</b></div>`).join('');
    html = `<div class="modal panel col winner"><h2 style="font-size:40px;margin:0;text-align:center">${winnerNameHtml(w?.name || '')}</h2><p style="text-align:center;margin:0;font-weight:800">${mine ? `You reached ${g.size} first!` : `reached ${g.size} first!`}</p>
      <div class="col" style="gap:6px">${rows}</div>
      ${isHost ? `<button class="btn primary" data-act="again">Play again</button>${S.mode === 'host' ? '<button class="btn" data-act="toLobby">Back to lobby</button>' : ''}` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next game…</p>'}
      <button class="btn ghost" data-act="leave">Leave</button></div>`;
  }
  if (!html) return;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = html;
  document.body.appendChild(bg);
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  switch (t.dataset.act) {
    case 'solo': startSolo(); break;
    case 'pass': startPass(); break;
    case 'passCount': setPassCount(Number(t.dataset.v)); render(); break;
    case 'passBots': S.passBots = Number(t.dataset.v); render(); break;
    case 'soloTotal': S.soloTotal = Number(t.dataset.v); render(); break;
    case 'soloExact': S.soloExact = t.dataset.v === '1'; render(); break;
    case 'soloAnim': S.soloAnim = t.dataset.v === '1'; render(); break;
    case 'exactSet': act({ type: 'setting', key: 'exact', value: t.dataset.v === '1' }); break;
    case 'animSet': act({ type: 'setting', key: 'anim', value: t.dataset.v === '1' }); break;
    case 'soloBoard': S.soloBoard = t.dataset.v; render(); break;
    case 'pick': { const g = S.view?.game; if (!g) break; S.sentChoice = g.seq; renderChoice(S.view, false); try { navigator.vibrate?.(15); } catch {} act({ type: 'choose', v: Number(t.dataset.v) }); break; }
    case 'boardSet': act({ type: 'setting', key: 'board', value: t.dataset.v }); break;
    case 'animToggle': { const on = !!S.view?.game?.fast; act({ type: 'setting', key: 'anim', value: on }); toast(on ? 'Animations on' : 'Animations off: fast moves'); break; }
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': if ((S.mode !== 'solo' || S.pass) && S.view?.phase === 'play' && !window.confirm('Leave this game?')) return; leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Dice Quest with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'autoplay': {
      const me = S.view?.game?.players.find((p) => p.id === S.view.you);
      if (!me) break;
      const on = !me.auto;
      me.auto = on; // show it at once; the host's copy follows
      S.wantRoll = false;
      act({ type: 'autoplay', on });
      if (S.view) updateHud(S.view);
      toast(on ? 'Auto play on: a bot rolls for you' : 'Auto play off: you roll', 2000);
      break;
    }
    case 'total': act({ type: 'total', d: Number(t.dataset.d) }); break;
    case 'bots': act({ type: 'bots', d: Number(t.dataset.d) }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'roll':
      if (t.disabled) break;
      t.classList.remove('can');
      if (S.qLen) { S.wantRoll = true; dieWaiting(true); break; }
      if (S.mode === 'client') dieWaiting(true);
      act({ type: 'roll' });
      break;
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
  if ((e.key === ' ' || e.key === 'Enter') && S.screen === 'game' && !e.target.closest('input,select,button')) {
    const db = document.getElementById('diebtn');
    if (db && !db.disabled) { e.preventDefault(); db.click(); }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
  const pi = e.target.dataset?.passName;
  if (pi != null) { S.passNames[Number(pi)] = e.target.value.slice(0, 16); localStorage.setItem(PASS_KEY, JSON.stringify(S.passNames)); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && S.qLen) { S.skip = true; stopAnims(); } });
window.addEventListener('beforeunload', (e) => { if (S.mode === 'host' && !S.room?.navigating && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; } });

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__sl = S;
S.dbg = { changed, hostAction };
