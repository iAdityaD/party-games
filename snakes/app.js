import * as E from './engine.js';
import { boardSvg, pawnSvg } from './board.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'snakes';
const NAME_KEY = 'pg_name';
const BOT_NAMES = ['Ziggy', 'Pip', 'Coco', 'Rex', 'Lulu', 'Milo', 'Nova', 'Bingo', 'Tara', 'Dash'];
const RULES_HTML = `<ul>
  <li>Everyone starts on square <b>1</b>. Be the first to reach <b>100</b>.</li>
  <li>Tap the die to roll, and your token moves that many squares along the numbers, zig-zagging up the board.</li>
  <li>Land on the foot of a <b>ladder</b> and you climb to its top.</li>
  <li>Land on a <b>snake's head</b> and you slide down to its tail.</li>
  <li><b>Exact roll</b> (a room setting, on by default): you need the exact number to land on 100. A roll that goes past it leaves you where you are. With it off, any roll that reaches 100 wins.</li>
  <li>Any number of tokens can share a square.</li>
  <li>You have <b>20 seconds</b> to roll. If time runs out, the game rolls for you.</li>
  <li>Tap <b>🤖 Auto</b> under the die to let a bot roll for you. Tap it again to take back control.</li>
</ul>`;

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
  soloAnim: true,
};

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
function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  return {
    code: hs.code,
    phase: hs.phase,
    hostId: S.myId,
    you: cid,
    settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, online: s.bot ? true : isOnline(s.id) })),
    game: g ? { ...g, turnLeft: E.TURN_MS - (Date.now() - g.turnStartedAt) } : null,
  };
}
function changed() {
  S.lastChange = Date.now();
  S.room?.broadcast();
  S.view = makeView(S.myId);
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
    case 'roll': {
      if (!hs.game || hs.phase !== 'play') return;
      const r = E.apply(hs.game, cid, a);
      if (!r.ok) { if (cid === S.myId) toast(r.error); return; }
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
  S.view = makeView(S.myId);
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
  if (g.phase !== 'roll') return;
  const now = Date.now();
  const last = g.events.at(-1);
  const animEnd = Math.max(last ? last.at + last.ms : 0, S.lastChange);
  const cur = E.current(g);
  const doIt = () => { const r = E.apply(g, cur.id, { type: 'roll' }); if (r.ok) { if (g.phase === 'over') S.hs.phase = 'over'; changed(); } };
  if (cur.bot || cur.auto || !isOnline(cur.id)) {
    if (S.botFor !== S.lastChange) { S.botFor = S.lastChange; S.botPause = g.fast ? 250 : 650 + Math.random() * 450; }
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
  S.hs = freshHostState('SOLO');
  S.hs.settings.exact = S.soloExact;
  S.hs.settings.anim = S.soloAnim;
  for (let i = 0; i < S.soloTotal - 1; i++) S.hs.seats.push({ id: 'bot' + i, name: botName(), bot: true });
  hostAction(S.myId, { type: 'start' });
  keepAwake(true);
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
    S.mode = null; S.hs = null; S.view = null; S.modal = null; S.board = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

function act(a) {
  if (S.mode === 'solo' || S.mode === 'host') hostAction(S.myId, a);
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
    <span class="title">Snakes &amp; Ladders</span>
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
function boardBlock(val, isHost) {
  const list = Object.values(E.BOARDS);
  return `<div class="optblock"><div class="optlab"><b>Board</b><span class="muted">${list.length > 1 ? 'Pick where you race' : 'More boards are on the way'}</span></div><div class="chips">${list.map((b) => `<button class="chipbtn wide ${b.id === val ? 'on' : ''}" ${isHost ? `data-act="boardSet" data-v="${b.id}"` : 'disabled'}>${esc(b.name)} · ${b.ladders.length} 🪜 ${b.snakes.length} 🐍</button>`).join('')}</div></div>`;
}

function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const hero = [0, 1, 2, 3].map((c, i) => `<span class="hp" style="--i:${i}">${miniPawn(c, 56)}</span>`).join('');
  return `<div class="screen">
    <div class="hero"><div class="hpawns">${hero}</div><h1>Snakes <i>&amp;</i> <b>Ladders</b></h1><p class="muted" style="margin:6px 0 0">Climb the ladders, dodge the snakes, first to 100 wins. 1 to 8 players.</p></div>
    <div class="panel col">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to party <span style="letter-spacing:.12em">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col">
        <h3 style="margin:0">Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. Up to 8 players, and bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>Start a party</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col">
        <h3 style="margin:0">Play solo</h3>
        <p class="muted" style="margin:0">Race bots on this device.</p>
        <div class="optblock"><div class="optlab"><b>Players</b><span class="muted">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</span></div>
          <div class="chips">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="chipbtn ${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div></div>
        ${exactBlock('soloExact', S.soloExact)}
        ${animBlock('soloAnim', S.soloAnim)}
        <button class="btn violet" data-act="solo">Play vs bots</button>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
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

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  const myIdx = g.players.findIndex((p) => p.id === v.you);
  if (!S.board || S.board.gid !== g.gid || !document.getElementById('boardwrap')) {
    const def = E.boardOf(g.board);
    $app.innerHTML = header(S.mode === 'solo' ? '' : shareBtn()) + `<div class="screen game">
      <div class="players" id="hudPlayers"></div>
      <div class="boardwrap" id="boardwrap">${boardSvg(def)}<div class="lay" id="slTokens"></div><div class="lay" id="slFx"></div></div>
      <div class="tray" id="tray">
        <button class="diebtn" id="diebtn" data-act="roll" aria-label="Roll the die"><i class="diehalo"></i><div class="diehop"><div class="diescene">${DIE_HTML}</div></div><span class="tap">TAP</span></button>
        <div class="traytxt"><div class="banner" id="banner" aria-live="polite"></div><div class="timerbar" data-timer><i></i></div>${myIdx >= 0 ? '<button class="autobtn" id="autobtn" data-act="autoplay" aria-pressed="false">🤖 Auto <b>Off</b></button>' : ''}</div>
      </div>
    </div>`;
    buildTokens(g, def, myIdx);
    watchResize(); _ro?.disconnect(); _ro?.observe(document.getElementById('boardwrap'));
    S.lastEvN = g.events.at(-1)?.n ?? 0;
    S.q = Promise.resolve(); S.qLen = 0;
    S.dieRot = [0, 0];
    if (g.dice) setDie(g.dice);
  } else {
    const fresh = g.events.filter((e) => e.n > S.lastEvN);
    if (fresh.length) {
      const gap = fresh[0].n !== S.lastEvN + 1;
      S.lastEvN = fresh.at(-1).n;
      if (gap || document.hidden || S.qLen > 3) { S.skip = true; enqueue(async () => {}); }
      else for (const ev of fresh) enqueue(() => animateEvent(ev));
    }
  }
  if (!S.qLen) settle();
  updateHud(v);
}

function bannerText(v) {
  const g = v.game;
  if (g.phase === 'over') { const w = g.players.find((p) => p.id === g.winner); return w ? `<b>${esc(w.id === v.you ? 'You' : w.name)}</b> reached ${g.size}!` : ''; }
  if (S.qLen) {
    const ev = S.animEv;
    if (ev) {
      const p = g.players[ev.who];
      const who = p.id === v.you ? 'You' : esc(p.name);
      return `<b>${who}</b> rolled ${ev.d}`;
    }
  }
  const cur = g.players[g.turn];
  if (cur.id === v.you && !cur.auto) return '<b>Your turn!</b> Tap the die';
  return `<b>${esc(cur.name)}</b> is rolling…`;
}

function updateHud(v) {
  const g = v.game;
  const seatsOnline = Object.fromEntries(v.seats.map((s) => [s.id, s.online]));
  const cur = g.players[g.turn];
  const me = g.players.find((p) => p.id === v.you);
  const myTurn = cur.id === v.you && g.phase !== 'over' && !cur.auto;
  const busy = S.qLen > 0;
  const tk = g.gid + ':' + g.turn + ':' + g.seq + ':' + busy;
  if (S.turnKey !== tk) {
    S.turnKey = tk;
    S.turnDeadline = Date.now() + Math.min(E.TURN_MS + 4000, g.turnLeft ?? E.TURN_MS);
    runTimerBar();
    if (myTurn && !busy && S.prevTurn !== g.seq) { S.prevTurn = g.seq; sfx.turn(); try { navigator.vibrate?.(50); } catch {} }
  }
  const hp = document.getElementById('hudPlayers');
  hp.style.setProperty('--cols', g.players.length <= 2 ? 2 : 4);
  const showTurn = busy ? -1 : g.turn;
  const chips = g.players.map((p, i) => {
    const isT = i === showTurn && g.phase !== 'over';
    const sq = S.disp?.[i] ?? p.pos;
    return `<div class="pchip ${isT ? 'turn' : ''} ${seatsOnline[p.id] === false ? 'away' : ''}" style="--pc:${colorOf(p.color)}">
      <span class="pk" ${isT ? 'data-timer' : ''}>${miniPawn(p.color, 24)}</span>
      <span class="pt"><span class="pn">${esc(p.id === v.you ? 'You' : p.name)}</span><span class="psq">Square <b>${sq}</b></span></span>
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
  tray.classList.toggle('mine', canRoll);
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
  afterSettle(v);
}

// ---------- tokens ----------
function buildTokens(g, def, myIdx) {
  const layer = document.getElementById('slTokens');
  layer.innerHTML = g.players.map((p, pi) => `<div class="tok ${pi === myIdx ? 'me' : ''}" data-pi="${pi}"><div class="pin"><svg viewBox="0 0 40 48" aria-hidden="true">${pawnSvg(colorOf(p.color))}</svg></div></div>`).join('');
  const els = [...layer.children];
  els.forEach((el) => { el._pin = el.querySelector('.pin'); });
  const st = g.players.map(() => ({ x: 0, y: 0, lift: 0, sc: 1, sy: 1, rot: 0, op: 1 }));
  S.board = { gid: g.gid, def, els, st, g, myIdx };
  S.disp = g.players.map((p) => p.pos);
  measureBoard();
  layoutAll(false);
}

function measureBoard() {
  const b = S.board, w = document.getElementById('boardwrap');
  if (!b || !w) return;
  b.k = w.clientWidth / 1000;
  b.size = 52 * b.k;
  document.getElementById('slTokens').style.setProperty('--tks', b.size.toFixed(2) + 'px');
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
  el.style.transform = `translate3d(${(s.x * k - size / 2).toFixed(1)}px, ${(s.y * k - size * 0.92).toFixed(1)}px, 0)`;
  el._pin.style.transform = `translateY(${(-s.lift * k).toFixed(1)}px) rotate(${s.rot.toFixed(1)}deg) scale(${s.sc.toFixed(3)}, ${(s.sc * s.sy).toFixed(3)})`;
  if (el._o !== s.op) { el._o = s.op; el.style.opacity = s.op; }
}

/** Where each token stands: tokens sharing a square spread out across it. */
function targets() {
  const b = S.board, def = b.def;
  const groups = {};
  S.disp.forEach((sq, pi) => { (groups[sq] ||= []).push(pi); });
  const out = [];
  for (const [sq, list] of Object.entries(groups)) {
    const c = E.cellXY(def, Number(sq));
    const n = list.length;
    list.forEach((pi, i) => {
      if (n === 1) { out[pi] = { x: c.x, y: c.y + c.h * 0.3, sc: 1 }; return; }
      const cols = n <= 2 ? 2 : n <= 4 ? 2 : n <= 6 ? 3 : 4;
      const rows = Math.ceil(n / cols);
      const col = i % cols, row = Math.floor(i / cols);
      const sc = n <= 2 ? 0.85 : n <= 4 ? 0.7 : 0.58;
      out[pi] = { x: c.x + (col - (cols - 1) / 2) * (c.w / (cols + 0.4)), y: c.y + c.h * 0.36 - (rows - 1 - row) * c.h * 0.3, sc };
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
}

// ---------- animation helpers ----------
const easeIO = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
function tween(ms, fn, ease = easeIO) {
  return new Promise((res) => {
    if (reduceMotion || S.skip || ms <= 0) { fn(1); res(); return; }
    const t0 = performance.now();
    let done = false;
    const fin = () => { if (done) return; done = true; fn(1); res(); };
    const step = (now) => {
      if (done) return;
      if (S.skip) return fin();
      const t = Math.max(0, Math.min(1, (now - t0) / ms));
      fn(ease(t));
      if (t < 1) requestAnimationFrame(step); else fin();
    };
    requestAnimationFrame(step);
    setTimeout(fin, ms + 600); // never hang if frames stop (hidden tab)
  });
}
const wait = (ms) => (reduceMotion || S.skip ? Promise.resolve() : sleep(ms));

function enqueue(fn) {
  S.qLen++;
  S.q = S.q.then(fn).catch((e) => console.warn('[snakes anim]', e)).then(() => {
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
  const el = fx('ftext', x, y, 700, size * 1.3, { color, fontSize: (size * k).toFixed(1) + 'px', lineHeight: (size * 1.3 * k).toFixed(1) + 'px' });
  el.textContent = text;
  const up = -90 * k;
  play(el, [{ transform: 'translateY(0) scale(.6)', opacity: 1 }, { transform: `translateY(${up * 0.25}px) scale(1.1)`, opacity: 1, offset: 0.25 }, { transform: `translateY(${up * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.75 }, { transform: `translateY(${up}px) scale(1.1)`, opacity: 0 }], 1200);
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
function shake() {
  const w = document.getElementById('boardwrap');
  if (!w || reduceMotion || S.skip) return;
  w.classList.remove('shake'); void w.offsetWidth; w.classList.add('shake');
}

/** Foot point of a token standing alone on square n. */
function foot(n) {
  const c = E.cellXY(S.board.def, n);
  return { x: c.x, y: c.y + c.h * 0.3 };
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
  if (!die) return;
  const [rx, ry] = DIE_ROT[n];
  S.dieRot = [rx, ry];
  die.style.transition = 'none';
  die.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  S.shownDice = S.view?.game?.seq;
}
async function rollDie(n) {
  dieWaiting(false);
  const die = document.getElementById('die');
  if (!die) return;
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
  if (!b || ev.kind !== 'turn') return;
  S.animEv = ev;
  if (S.view) updateHud(S.view);
  const pi = ev.who;
  const s = b.st[pi];
  const color = colorOf(b.g.players[pi].color);
  const fast = b.g.fast;
  await rollDie(ev.d);
  S.shownDice = ev.n;
  if (ev.stay) {
    // overshoot: a little bump in place
    const need = b.g.size - ev.from;
    floatText(s.x, s.y - 70, `Need ${need}`, '#fff', 40);
    sfx.bump();
    await tween(fast ? 120 : 420, (e) => { s.rot = Math.sin(e * Math.PI * 4) * 12; s.lift = Math.sin(e * Math.PI) * 14; draw(pi); });
    s.rot = 0; s.lift = 0; draw(pi);
    return;
  }
  // step square by square (fast mode: one hop)
  if (fast) {
    S.disp[pi] = ev.land;
    await hop(pi, foot(ev.land), { lift: 60, ms: 260 });
  } else {
    for (let sq = ev.from + 1; sq <= ev.land; sq++) {
      sfx.step(sq - ev.from);
      await hop(pi, foot(sq));
      S.disp[pi] = sq;
    }
  }
  for (const j of ev.jumps || []) {
    if (j.kind === 'ladder') await animLadder(pi, j, color);
    else await animSnake(pi, j, color);
    S.disp[pi] = j.to;
  }
  S.disp[pi] = ev.to;
  if (ev.win) await animWin(pi, color);
  await layoutAll(true);
}

async function animLadder(pi, jump, color) {
  const s = S.board.st[pi];
  const A = foot(jump.from), B = foot(jump.to);
  sfx.climb();
  floatText(A.x, A.y - 80, 'Ladder!', '#ffe066', 44);
  sparks(A.x, A.y - 20, ['#fff', '#ffe066', color], 8, 60);
  const ms = S.board.g.fast ? 300 : E.CLIMB_MS;
  await tween(ms, (e) => {
    s.x = A.x + (B.x - A.x) * e;
    s.y = A.y + (B.y - A.y) * e;
    s.lift = Math.abs(Math.sin(e * Math.PI * 6)) * 8;
    s.sc = 1 + Math.sin(e * Math.PI) * 0.15;
    draw(pi);
  });
  s.lift = 0; s.sc = 1; draw(pi);
  sparks(B.x, B.y - 20, ['#fff', '#ffe066', color], 10, 80);
  await wait(200);
}

async function animSnake(pi, jump, color) {
  const s = S.board.st[pi];
  const pts = E.snakePath(S.board.def, jump.from, jump.to, 90);
  const off = foot(jump.from).y - E.cellXY(S.board.def, jump.from).y; // keep the feet on the body line
  sfx.hiss();
  floatText(s.x, s.y - 80, 'Snake!', '#ff8a8a', 44);
  shake();
  // a gulp: squash at the head, then slide down the body
  await tween(S.board.g.fast ? 60 : 220, (e) => { s.sy = 1 - Math.sin(e * Math.PI) * 0.35; draw(pi); });
  const ms = S.board.g.fast ? 320 : E.CLIMB_MS;
  await tween(ms, (e) => {
    const t = e * (pts.length - 1), i = Math.min(pts.length - 2, Math.floor(t)), u = t - i;
    s.x = pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u;
    s.y = pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u + off;
    s.rot = Math.sin(e * Math.PI * 5) * 18;
    s.sy = 1;
    draw(pi);
  }, (t) => t * t * (3 - 2 * t));
  s.rot = 0; draw(pi);
  sfx.thud();
  await wait(150);
}

async function animWin(pi, color) {
  const s = S.board.st[pi];
  sfx.win();
  sparks(s.x, s.y - 30, ['#ffd75a', '#fff', color], 14, 120);
  for (let k = 0; k < 2; k++) await tween(300, (e) => { s.lift = Math.sin(Math.PI * e) * 50; draw(pi); });
}

// ---------- modals ----------
function renderModal() {
  document.querySelector('.modal-bg')?.remove();
  const v = S.view;
  let html = '';
  if (S.modal === 'rules') {
    html = `<div class="modal panel col rules"><h3 style="margin:0">How to play Snakes &amp; Ladders</h3>${RULES_HTML}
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
    const mine = g.winner === v.you;
    if (S._celebrated !== g.gid) {
      S._celebrated = g.gid;
      S._celebrateUntil = Date.now() + 3600;
      setTimeout(() => celebrate(mine ? 'You!' : (w?.name || ''), { sub: mine ? `You reached ${g.size} first!` : `reached ${g.size} first!`, duration: 3000 }), 200);
      setTimeout(renderModal, 3700);
    }
    if (Date.now() < S._celebrateUntil) return;
    const isHost = S.mode === 'host' || S.mode === 'solo';
    const rows = E.standings(g).map((p, i) => `<div class="row standing">${miniPawn(p.color, 28)}<span class="grow">${i + 1}. ${esc(p.name)}${p.id === v.you ? ' (you)' : ''}</span><b>Square ${p.pos}</b></div>`).join('');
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
    case 'soloTotal': S.soloTotal = Number(t.dataset.v); render(); break;
    case 'soloExact': S.soloExact = t.dataset.v === '1'; render(); break;
    case 'soloAnim': S.soloAnim = t.dataset.v === '1'; render(); break;
    case 'exactSet': act({ type: 'setting', key: 'exact', value: t.dataset.v === '1' }); break;
    case 'animSet': act({ type: 'setting', key: 'anim', value: t.dataset.v === '1' }); break;
    case 'boardSet': act({ type: 'setting', key: 'board', value: t.dataset.v }); break;
    case 'animToggle': { const on = !!S.view?.game?.fast; act({ type: 'setting', key: 'anim', value: on }); toast(on ? 'Animations on' : 'Animations off: fast moves'); break; }
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave': if (S.mode !== 'solo' && S.view?.phase === 'play' && !window.confirm('Leave this game?')) return; leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Snakes & Ladders with me'); if (r === 'copied') toast('Link copied'); break; }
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
document.addEventListener('input', (e) => { if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); } });
document.addEventListener('visibilitychange', () => { if (document.hidden && S.qLen) S.skip = true; });
window.addEventListener('beforeunload', (e) => { if (S.mode === 'host' && !S.room?.navigating && S.hs?.phase === 'play') { e.preventDefault(); e.returnValue = ''; } });

// ---------- boot ----------
render();
const inviteCode = normalizeCode(new URLSearchParams(location.search).get('room'));
if (inviteCode && S.name) joinRoom(inviteCode);
window.__sl = S;
S.dbg = { changed, hostAction };
