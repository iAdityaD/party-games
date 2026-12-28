import * as E from './engine.js';
import { botPick, botDelay } from './bots.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { lobbyHtml as sharedLobby, inviteBody, inviteButton, setReady, clearReady, allReady } from '../shared/lobby.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';
import { toast, askLeave, connectingHtml, screenShown, initial } from '../shared/ui.js';

const GAME = 'pit';
const SAVE_KEY = 'pg_pit_host';
const NAME_KEY = 'pg_name';
const SETTINGS_KEY = 'pg_pit_settings';
const BOT_NAMES = ['Ruby', 'Max', 'Zara', 'Leo', 'Mia', 'Kabir', 'Noor', 'Arjun', 'Ivy'];
const COLORS = ['#38e1ff', '#ff3b5c', '#ffc24d', '#3ddc97', '#b78cff', '#ff8fd1', '#ff8a3d', '#9be15d'];
const MEDALS = ['🥇', '🥈', '🥉'];

const RULES_HTML = `<ul>
  <li>The arena is a round <b>pit</b> made of rings, one inside the other. Everyone has a laser. <b>Last one standing wins.</b></li>
  <li><b>Pick your spot and angle.</b> Before the timer ends, drag your token to where you want to stand (you can move a set distance each round) and tap or drag anywhere else to aim. Nobody can see the other players while choosing.</li>
  <li><b>Reveal and fire.</b> When the timer ends, everyone appears at once and every laser fires. No dodging: you stay where you chose. Lasers go <b>straight and never bounce</b>. Each one stops at the cage wall or at the first player it touches, so someone in front can shield you.</li>
  <li>Hit by a laser? <b>You're out.</b> Not hit? You go on to the next level.</li>
  <li><b>The outer ring cracks</b> after every volley and drops into the pit when the next timer ends. Move inward in time, or fall!</li>
  <li>When only the centre is left, it holds for ${E.FINAL_VOLLEYS} more volleys, then drops too. Anyone still standing then shares the win. If the last players knock each other out together, they share the win as well.</li>
  <li>The host picks how many <b>levels</b> (rings) the pit has, the pick time and how sharp the bots are.</li>
</ul>`;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  myId: getClientId(),
  name: localStorage.getItem(NAME_KEY) || '',
  mode: null, // 'solo' | 'host' | 'client'
  room: null,
  hs: null,
  view: null,
  status: { level: 'ok', text: '' },
  modal: null,
  busy: false,
  joinError: '',
  soloTotal: 4,
  deadline: 0,
  dur: 1,
  botPlan: new Map(),
  pick: null,      // this player's own pick on this device: { key, x, y, a }
  fireAt: 0,       // when this device saw the reveal start
};

function setUrlRoom(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}
function loadSettings() {
  try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (s) return E.clampSettings(s); } catch {}
  return E.clampSettings({});
}
function saveSettings(st) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch {} }

// ---------- host side ----------
function freshHostState(code) {
  return { code, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: loadSettings(), game: null, hostId: S.myId };
}
function isOnline(id) {
  if (id === S.myId || S.mode === 'solo') return true;
  const seat = S.hs?.seats.find((s) => s.id === id);
  if (seat?.bot) return true;
  return !!S.room?.members.get(id)?.connected;
}
const totalOf = (hs) => Math.max(E.MIN_PLAYERS, Math.min(E.MAX_PLAYERS, hs.settings.total || E.MIN_PLAYERS));
function botName(hs) {
  const used = new Set(hs.seats.map((s) => s.name));
  return BOT_NAMES.find((n) => !used.has(n)) || 'Bot ' + (hs.seats.length + 1);
}
function addBot(hs) { hs.seats.push({ id: 'bot' + Math.random().toString(36).slice(2, 8), name: botName(hs), bot: true }); }
function fitSeats(hs) {
  const humans = hs.seats.filter((x) => !x.bot).length;
  if (humans > totalOf(hs)) hs.settings.total = Math.min(E.MAX_PLAYERS, humans);
  while (hs.seats.length > totalOf(hs)) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); if (i < 0) break; hs.seats.splice(i, 1); }
}

/** What one player may see. During a pick, other players' spots and angles stay hidden. */
function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  const v = {
    code: hs.code, phase: hs.phase, hostId: S.myId, you: cid, settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, ready: !!s.ready, bot: !!s.bot, online: isOnline(s.id) })),
  };
  if (!g) return v;
  const now = Date.now();
  const hide = g.phase === 'pick';
  v.game = {
    gid: g.gid, phase: g.phase, left: Math.max(0, g.ends - now), dur: g.dur,
    volley: g.volley, levels: g.levels, dropped: g.dropped, crack: g.crack,
    finalDrop: g.dropped >= g.levels - 1 && g.finals >= E.FINAL_VOLLEYS,
    players: g.players.map((p) => {
      const o = { id: p.id, name: p.name, bot: p.bot, alive: p.alive, out: p.out, hits: p.hits, locked: !!g.locked[p.id] };
      if (!hide || p.id === cid) Object.assign(o, { x: p.x, y: p.y, a: p.a });
      return o;
    }),
    mine: g.picks[cid] || null,
    last: hide ? null : g.last,
    winners: g.winners,
  };
  if (g.phase === 'over') v.game.standings = E.standings(g);
  return v;
}

function persist() {
  if (S.mode !== 'host') return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ code: S.hs.code, epoch: S.room?.epoch || 0, hs: S.hs, at: Date.now() })); } catch {}
}
function changed() {
  persist();
  S.room?.broadcast();
  S.view = makeView(S.myId);
  render();
}
function syncPhase() {
  const g = S.hs.game;
  if (g && g.phase === 'over' && S.hs.phase !== 'over') S.hs.phase = 'over';
}

function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId;
  const lobby = hs.phase === 'lobby';
  switch (a.type) {
    case 'total':
      if (!isHost || !lobby) return;
      hs.settings.total = Math.max(E.MIN_PLAYERS, Math.min(E.MAX_PLAYERS, totalOf(hs) + (Number(a.d) || 0)));
      fitSeats(hs); saveSettings(hs.settings);
      return changed();
    case 'bots': {
      if (!isHost || !lobby) return;
      const humans = hs.seats.filter((x) => !x.bot).length;
      const want = Math.max(0, Math.min(totalOf(hs) - humans, hs.seats.filter((x) => x.bot).length + (Number(a.d) || 0)));
      while (hs.seats.filter((x) => x.bot).length < want) addBot(hs);
      while (hs.seats.filter((x) => x.bot).length > want) { const i = hs.seats.map((x) => x.bot).lastIndexOf(true); hs.seats.splice(i, 1); }
      return changed();
    }
    case 'addBot':
      if (!isHost || !lobby || hs.seats.length >= totalOf(hs)) return;
      addBot(hs);
      return changed();
    case 'removeSeat':
      if (!isHost || !lobby || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'setting': {
      if (!isHost || !lobby) return;
      const st = hs.settings;
      if (a.key === 'levels') st.levels = +a.value;
      else if (a.key === 'time') st.time = +a.value;
      else if (a.key === 'bots') st.bots = a.value;
      else return;
      hs.settings = { ...E.clampSettings(st), total: st.total };
      saveSettings(hs.settings);
      return changed();
    }
    case 'lobbyReady':
      if (setReady(hs, cid, a.on)) return changed();
      return;
    case 'start':
    case 'again': {
      if (!isHost) return;
      if (a.type === 'start' && S.mode === 'host' && !allReady(hs, isOnline)) { toast('Wait until everyone taps I\'m ready'); return; }
      if (hs.seats.length < E.MIN_PLAYERS) { toast(`You need at least ${E.MIN_PLAYERS} players. Add a bot!`); return; }
      clearReady(hs);
      hs.game = E.newGame(hs.seats, hs.settings, Date.now());
      hs.phase = 'play';
      S.botPlan.clear();
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby'; hs.game = null;
      return changed();
    default: {
      const g = hs.game;
      if (!g || hs.phase !== 'play') return;
      if (E.act(g, cid, a, { now: Date.now() })) return;
      // A pick changes nothing anyone else can see, so only the picker needs a fresh view.
      if (a.type === 'pick') { persist(); if (cid === S.myId) { S.view = makeView(S.myId); } else S.room?.broadcast(); return; }
      changed();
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
      else if (totalOf(hs) < E.MAX_PLAYERS) hs.settings.total = totalOf(hs) + 1;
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
  changed();
}
function canJoin(cid) {
  const hs = S.hs;
  if (!hs) return false;
  if (hs.seats.some((s) => s.id === cid)) return true;
  return hs.phase === 'lobby' && hs.seats.length < E.MAX_PLAYERS;
}

// Host clock: the pick deadline, the reveal, bots, and picks for players who are away.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  let dirty = false;
  if (g.phase === 'pick') {
    for (const p of E.alive(g)) {
      if (!p.bot) continue;
      const key = g.gid + ':' + g.volley;
      let plan = S.botPlan.get(p.id);
      if (!plan || plan.key !== key) { plan = { key, due: now + botDelay(g), done: false }; S.botPlan.set(p.id, plan); }
      if (plan.done || now < plan.due) continue;
      plan.done = true;
      const k = botPick(g, p.id);
      if (k) { E.act(g, p.id, { type: 'pick', ...k }, { now }); E.act(g, p.id, { type: 'lock' }, { now }); dirty = true; }
    }
  }
  // A player who is away gets a bot's pick at the lock, so they don't just stand still and fall.
  const autoPick = (p) => (isOnline(p.id) ? null : botPick(g, p.id));
  if (E.tick(g, { now, autoPick })) dirty = true;
  if (dirty) { syncPhase(); changed(); }
}, 100);

// ---------- start / join ----------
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
  S.hs.settings.total = S.soloTotal;
  while (S.hs.seats.length < S.soloTotal) addBot(S.hs);
  keepAwake(true);
  changed();
}

const roomHandlers = {
  onAction: (cid, a) => hostAction(cid, a),
  getView: (cid) => makeView(cid),
  exportState: () => ({ ...S.hs, clock: Date.now() }),
  onJoin, onLeave, canJoin,
  onState: (view) => { S.view = view; render(); },
  onStatus: (st) => { S.status = st; renderStatus(); },
  onReject: (reason) => { toast(reason, 4000); leaveRoom(); },
  onPromote: (state, o) => {
    S.mode = 'host';
    const shift = state.clock ? Date.now() - state.clock : 0;
    if (state.game) { state.game.ends += shift; state.game.phaseAt += shift; }
    delete state.clock;
    S.hs = state;
    S.hs.hostId = S.myId;
    S.botPlan.clear();
    if (!o?.resumed) toast('You are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player is hosting now. You are still in the game as a player.', 4000);
  },
  onFresh: (code) => { S.mode = 'host'; S.hs = freshHostState(code); },
  onRole: () => renderStatus(),
};

async function createRoom() {
  if (!requireName() || S.busy) return;
  S.busy = true; render();
  try {
    leaveRoom(false);
    const room = await Room.create({ game: GAME, name: S.name, handlers: roomHandlers });
    S.room = room;
    S.mode = 'host';
    S.hs = freshHostState(room.code);
    fitSeats(S.hs);
    setUrlRoom(room.code);
    keepAwake(true);
    changed();
  } catch {
    toast("Couldn't open a room. Check your internet and try again.", 4000);
  } finally { S.busy = false; render(); }
}

async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a room code'); return; }
  if (!requireName() || S.busy) return;
  S.busy = true; S.joining = code; S.joinError = ''; render();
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
  } finally { S.busy = false; S.joining = null; render(); }
}

function leaveRoom(goMenu = true) {
  if (goMenu && S.room?.exitToParty()) return; // online games live in a party
  if (S.room) { try { S.room.close(); } catch {} }
  if (goMenu && S.mode === 'host') localStorage.removeItem(SAVE_KEY);
  S.room = null;
  if (goMenu) {
    S.mode = null; S.hs = null; S.view = null; S.modal = null;
    setUrlRoom(null);
    keepAwake(false);
    render();
  }
}

function act(a) {
  if (S.mode === 'solo' || S.mode === 'host') hostAction(S.myId, a);
  else S.room?.send(a);
}

// ---------- rendering helpers ----------
function renderStatus() {
  const el = document.getElementById('status');
  if (!el) return;
  if (S.mode === 'solo' || !S.room) { el.innerHTML = ''; return; }
  const st = S.status || {};
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc(st.text || '')}</span>`;
}

function header() {
  const invite = S.room ? inviteButton() : '';
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">🎯<span class="tx"> Shooting Pit</span></span>
    <span class="grow"></span>
    <span id="status"></span>
    ${invite}
    <button class="btn small iconbtn" data-act="mute" aria-label="Sound">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small iconbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}

const people = (v) => v.game?.players || v.seats;
const seatIndex = (v, id) => Math.max(0, people(v).findIndex((s) => s.id === id));
const colorOf = (v, id) => COLORS[seatIndex(v, id) % COLORS.length];
const nameOf = (v, id) => people(v).find((s) => s.id === id)?.name || 'Someone';
const youOr = (v, id) => (id === v.you ? 'You' : nameOf(v, id));
function avatar(v, id, cls = '') {
  const p = people(v).find((s) => s.id === id);
  return `<span class="av ${cls}" style="--c:${colorOf(v, id)}">${p?.bot ? '🤖' : esc(initial(p?.name))}</span>`;
}
function setHtml(id, html) {
  const el = document.getElementById(id);
  if (el && el._html !== html) { el.innerHTML = html; el._html = html; return true; }
  return false;
}

let shown = '';
function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : v.phase === 'over' ? 'over' : 'game';
  else if (S.mode || S.joining) screen = 'connecting';
  document.body.dataset.screen = screen;
  if (screen === 'game') renderGame(v);
  else {
    const key = screen === 'over' ? 'over:' + v.game.gid + ':' + S.mode : screen + JSON.stringify(v || {}) + S.busy + S.joinError + S.soloTotal;
    if (key !== shown || screen === 'menu') {
      const keepName = document.getElementById('name')?.value;
      if (screen === 'menu') $app.innerHTML = header() + menuHtml();
      else if (screen === 'connecting') $app.innerHTML = header() + connectingHtml(S.joining || S.room?.code);
      else if (screen === 'lobby') $app.innerHTML = header() + lobbyHtml(v);
      else $app.innerHTML = header() + overHtml(v);
      if (keepName !== undefined && document.getElementById('name')) document.getElementById('name').value = keepName;
      shown = key;
    }
  }
  screenShown(screen);
  renderStatus();
  renderModal();
  if (screen === 'over' && S._celebrated !== v.game.gid) {
    S._celebrated = v.game.gid;
    const w = v.game.winners || [];
    const iWon = w.includes(v.you);
    if (iWon) sfx.win(); else sfx.lose();
    const names = w.map((id) => (id === v.you ? 'You' : nameOf(v, id)));
    setTimeout(() => celebrate(names.length === 1 ? (iWon ? 'You!' : names[0]) : names.join(' & '), { sub: names.length > 1 ? 'share the win!' : iWon ? 'Last one standing!' : 'wins!' }), 700);
  }
}

// ---------- menu ----------
function heroSvg() {
  return `<svg viewBox="0 0 200 200" aria-hidden="true">
    <defs><radialGradient id="hpit"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#0a1a2c"/></radialGradient></defs>
    <circle cx="100" cy="100" r="96" fill="url(#hpit)" stroke="#38e1ff" stroke-width="3"/>
    <circle cx="100" cy="100" r="80" fill="#2a0c16" stroke="#ff3b5c" stroke-width="1.5" class="crack"/>
    <circle cx="100" cy="100" r="60" fill="#12243a" stroke="#38e1ff88" stroke-width="1.5"/>
    <circle cx="100" cy="100" r="40" fill="#162c46" stroke="#38e1ff88" stroke-width="1.5"/>
    <circle cx="100" cy="100" r="20" fill="#1b3555" stroke="#38e1ff88" stroke-width="1.5"/>
    <line x1="70" y1="78" x2="190" y2="128" stroke="#38e1ff" stroke-width="3" stroke-linecap="round" class="beam"/>
    <line x1="132" y1="122" x2="12" y2="70" stroke="#ff3b5c" stroke-width="3" stroke-linecap="round" class="beam b2"/>
    <circle cx="70" cy="78" r="9" fill="#38e1ff"/><circle cx="132" cy="122" r="9" fill="#ff3b5c"/><circle cx="104" cy="150" r="9" fill="#ffc24d"/>
  </svg>`;
}
function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  return `<div class="screen">
    <div class="hero">
      ${heroSvg()}
      <h1>Shooting <b>Pit</b></h1>
      <p class="muted">Pick a secret spot and a shooting angle. Everyone fires at once, the outer ring falls away, and the last one standing wins.</p>
    </div>
    <div class="panel col" data-mode="online solo">
      <label class="lbl" for="name">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3>You're invited to party <span class="code-inline">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col" data-mode="online">
        <h3>Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. 2 to 8 players, each on their own phone. Bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening…' : 'Start a party'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3>Practice with bots</h3>
        <p class="muted" style="margin:0">Play on this phone against bots.</p>
        <div><div class="lbl">Players</div><div class="seg">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div>
        <p class="muted small" style="margin-top:6px">You + ${S.soloTotal - 1} bot${S.soloTotal === 2 ? '' : 's'}</p></div>
        <button class="btn violet" data-act="solo">Play with bots</button>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
  </div>`;
}

// ---------- lobby ----------
function ringsSvg(n) {
  const rs = Array.from({ length: n }, (_, i) => (n - i) / n * 30);
  return `<svg viewBox="0 0 64 64" aria-hidden="true">${rs.map((r, i) => `<circle cx="32" cy="32" r="${r.toFixed(1)}" fill="${i % 2 ? '#162c46' : '#12243a'}" stroke="#38e1ff99" stroke-width="1"/>`).join('')}</svg>`;
}
function lobbyHtml(v) {
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const solo = S.mode === 'solo';
  const st = v.settings;
  const n = v.seats.length;
  const total = Math.max(n, st.total || n);
  const open = total - n;
  const seg = (key, vals, labels) => `<div class="seg">${vals.map((x, i) => `<button class="${String(st[key]) === String(x) ? 'on' : ''}" data-act="opt" data-key="${key}" data-val="${x}">${labels[i]}</button>`).join('')}</div>`;
  const levels = [3, 4, 5, 6, 7];
  const ok = n >= E.MIN_PLAYERS;
  return sharedLobby({
    v, isHost, solo,
    summary: 'Pick a secret spot and a shooting angle. Everyone fires at once, the outer ring falls away, and the last one standing wins.',
    facts: [
      ['Levels', `${st.levels} rings`],
      ['Pick time', `${st.time} seconds`],
      ['Bots', st.bots[0].toUpperCase() + st.bots.slice(1)],
    ],
    settings: `<div><div class="lbl">Levels (rings in the pit)</div>${seg('levels', levels, levels.map(String))}
        <div class="rings-demo">${ringsSvg(st.levels)}<p class="muted small">${st.levels} rings. The outer ring drops after every volley, so a game lasts about ${st.levels} to ${st.levels + E.FINAL_VOLLEYS} volleys.</p></div></div>
      <div><div class="lbl">Pick time</div>${seg('time', E.TIMES, E.TIMES.map((t) => t + ' s'))}</div>
      <div><div class="lbl">Bots</div>${seg('bots', E.BOT_LEVELS, ['Easy', 'Normal', 'Sharp'])}</div>`,
    players: { total, min: E.MIN_PLAYERS, max: E.MAX_PLAYERS, label: 'Players', avatar: (s) => avatar(v, s.id) },
    start: {
      ok,
      label: ok ? '▶ Start game' : `Need ${E.MIN_PLAYERS} players`,
      note: !ok ? 'Add a bot or wait for a friend' : open ? `${open} open seat${open > 1 ? 's stay' : ' stays'} empty` : '',
    },
  });
}

// ---------- game ----------
const canvasState = { el: null, ctx: null, size: 0, raf: 0, drag: null, lastSend: 0 };

function myPick(v) {
  const g = v.game;
  const me = g.players.find((p) => p.id === v.you);
  if (!me || !me.alive || g.phase !== 'pick') return null;
  const key = g.gid + ':' + g.volley;
  if (S.pick?.key === key) return S.pick;
  const k = g.mine || { x: me.x, y: me.y, a: me.a };
  S.pick = { key, ...k, from: { x: me.x, y: me.y } };
  return S.pick;
}

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  if (!$app.querySelector('.screen.game')) {
    $app.innerHTML = header() + `<div class="screen game"><div class="gtop" id="gTop"></div>
      <div class="arena-wrap" id="arenaWrap"><canvas id="arena" aria-label="The pit"></canvas><div id="gBanner"></div></div>
      <p class="hint" id="gHint"></p><div class="actions" id="gActions"></div><div class="roster" id="gRoster"></div></div>`;
    setupCanvas();
  }
  const pick = g.phase === 'pick';
  const phaseKey = g.gid + ':' + g.volley + ':' + g.phase;
  if (S.phaseKey !== phaseKey) {
    if (S.phaseKey && g.phase === 'fire') { S.fireAt = Date.now() - Math.max(0, g.dur - g.left); sfx.lock(); scheduleFireSounds(g); }
    if (g.phase === 'pick' && g.crack && S.phaseKey) sfx.crack();
    if (g.phase === 'fire' && !S.phaseKey) S.fireAt = Date.now() - Math.max(0, g.dur - g.left);
    S.phaseKey = phaseKey;
    S.deadline = Date.now() + g.left; S.dur = g.dur || 1;
    runTimer();
  }
  // During the reveal, knock-outs stay secret until the lasers land.
  const hidden = g.phase === 'fire' && g.last && Date.now() - S.fireAt < 1900;
  const up = (p) => p.alive || (hidden && p.out?.volley === g.last.volley);
  const left = g.players.filter(up).length;
  const warn = pick && (g.crack || g.finalDrop);
  setHtml('gTop', `<span class="chip">Level ${g.volley}</span><span class="chip">${left} left</span>
    ${warn ? `<span class="chip warn">${g.finalDrop ? '⚠ Centre drops' : '⚠ Cracking'}</span>` : ''}
    ${!pick ? '<span class="chip locked">Locked</span>' : ''}
    <span class="grow"></span>
    ${pick ? '<span class="timer"><span class="tbar"><i></i></span><b data-left></b></span>' : ''}`);
  if (pick) runTimer();

  const me = g.players.find((p) => p.id === v.you);
  let hint = '', cls = '';
  if (!me) hint = "You're watching this game.";
  else if (!up(me)) hint = me.out?.how === 'fell' ? 'You fell into the pit. Watch the rest!' : `${me.out?.by === v.you ? 'Your own laser got you' : `Hit by ${esc(nameOf(v, me.out?.by))}'s laser`}. Watch the rest!`;
  else if (pick) {
    const k = myPick(v);
    const fr = E.floorR(g.levels, g.dropped + (g.crack ? 1 : 0));
    const doomed = g.finalDrop || (k && Math.hypot(k.x, k.y) > fr);
    if (doomed && !g.finalDrop) { hint = '⚠ You are on the cracking ring. Drag your token inward or you will fall!'; cls = 'warn'; }
    else if (g.finalDrop) { hint = 'The centre drops at the lock. Everyone left will share the win.'; }
    else hint = '<b>Drag</b> your token to move. <b>Tap</b> anywhere else to aim. Others are hidden until the lock.';
  } else hint = 'Everyone is revealed. Lasers fire!';
  setHtml('gHint', hint);
  const hintEl = document.getElementById('gHint'); hintEl.classList.toggle('warn', cls === 'warn');
  const iLocked = !!me?.locked;
  setHtml('gActions', pick && me?.alive ? `<button class="btn ${iLocked ? 'on' : 'primary'}" data-act="lockIn">${iLocked ? '✓ Locked in' : 'Lock in'}</button>` : '');
  setHtml('gRoster', g.players.map((p) => `<span class="rp ${up(p) ? '' : 'out'} ${p.id === v.you ? 'me' : ''}">${avatar(v, p.id, up(p) ? '' : 'out')}${esc(youOr(v, p.id))}${pick && p.alive && p.locked ? ' <span class="ok">✓</span>' : ''}</span>`).join(''));
  updateBanner(v);
  draw();
}

function updateBanner(v) {
  const g = v.game;
  const me = g.players.find((p) => p.id === v.you);
  let html = '';
  if (g.phase === 'fire' && me && g.last) {
    const t = Date.now() - S.fireAt;
    const outNow = me.out?.volley === g.last.volley;
    if (outNow && t > 1900) html = `<div class="banner"><b>${me.out.how === 'fell' ? 'Fell in' : 'Knocked out'}</b><small>${me.out.how === 'fell' ? 'You were on the ring when it dropped' : me.out.by === v.you ? 'Your own laser got you' : `Hit by ${esc(nameOf(v, me.out.by))}'s laser`}</small></div>`;
    else if (me.alive && t > 1900) html = `<div class="banner good"><b>Survived</b><small>${g.players.filter((p) => p.alive).length > 1 ? `On to level ${g.volley + 1}` : 'You are the last one standing'}</small></div>`;
  }
  setHtml('gBanner', html);
}

const fireTimers = [];
function scheduleFireSounds(g) {
  fireTimers.splice(0).forEach(clearTimeout);
  const rec = g.last;
  if (!rec) return;
  if (rec.dropped) fireTimers.push(setTimeout(() => { sfx.crack(); if (rec.fell.length) sfx.fall(); }, 500));
  if (rec.shots.length) fireTimers.push(setTimeout(() => sfx.zap(), 1250));
  if (rec.hits.length) fireTimers.push(setTimeout(() => sfx.hit(), 1650));
  fireTimers.push(setTimeout(() => S.view && S.view.game && renderGame(S.view), 1950));
}

// ---------- timers ----------
function runTimer() {
  const bar = document.querySelector('.tbar i');
  if (!bar) return;
  if (bar._dl === S.deadline) return;
  bar._dl = S.deadline;
  const left = Math.max(0, S.deadline - Date.now());
  const frac = Math.min(1, left / S.dur);
  bar._anim?.cancel();
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
}
let lastSec = -1;
setInterval(() => {
  const left = Math.max(0, S.deadline - Date.now());
  const sec = Math.ceil(left / 1000);
  document.querySelectorAll('[data-left]').forEach((el) => { const t = String(sec); if (el.textContent !== t) el.textContent = t; });
  const low = left < 3000 && left > 0;
  document.querySelectorAll('.timer').forEach((el) => { if (el._low !== low) { el._low = low; el.classList.toggle('low', low); } });
  if (S.view?.game?.phase === 'pick' && low && sec !== lastSec) sfx.tick();
  lastSec = sec;
}, 100);

// ---------- the arena canvas ----------
function setupCanvas() {
  const el = document.getElementById('arena');
  canvasState.el = el; canvasState.ctx = el.getContext('2d');
  const fit = () => {
    const w = el.clientWidth || 360;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    el.width = Math.round(w * dpr); el.height = Math.round(w * dpr);
    canvasState.size = w; canvasState.dpr = dpr;
    draw();
  };
  new ResizeObserver(fit).observe(el);
  fit();
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  cancelAnimationFrame(canvasState.raf);
  const loop = () => { canvasState.raf = requestAnimationFrame(loop); if (document.body.dataset.screen === 'game') draw(); };
  loop();
}

const SPAN = E.CAGE + 0.07;
const sc = () => canvasState.size / 2 / SPAN;
const toPx = (x, y) => [canvasState.size / 2 + x * sc(), canvasState.size / 2 + y * sc()];
function toArena(e) {
  const r = canvasState.el.getBoundingClientRect();
  return { x: (e.clientX - r.left - r.width / 2) / (r.width / 2 / SPAN), y: (e.clientY - r.top - r.height / 2) / (r.width / 2 / SPAN) };
}

function canPick() {
  const g = S.view?.game;
  const me = g?.players.find((p) => p.id === S.view.you);
  return g && g.phase === 'pick' && me?.alive;
}
function onDown(e) {
  if (!canPick()) return;
  const k = myPick(S.view);
  const p = toArena(e);
  const near = Math.hypot(p.x - k.x, p.y - k.y) < Math.max(E.PR * 2.4, 30 / sc());
  canvasState.drag = near ? 'move' : 'aim';
  canvasState.el.setPointerCapture(e.pointerId);
  applyPointer(p);
}
function onMove(e) { if (canvasState.drag && canPick()) applyPointer(toArena(e)); }
function onUp() { if (!canvasState.drag) return; canvasState.drag = null; if (canPick()) sendPick(true); }
function applyPointer(p) {
  const g = S.view.game;
  const k = myPick(S.view);
  if (canvasState.drag === 'move') {
    const from = k.from;
    const s = E.clampSpot({ levels: g.levels, dropped: g.dropped, crack: g.crack }, from, p.x, p.y);
    if (Math.hypot(s.x - k.x, s.y - k.y) > 0.002) { k.x = s.x; k.y = s.y; }
  } else {
    const a = Math.atan2(p.y - k.y, p.x - k.x);
    if (Math.abs(a - k.a) > 0.03) sfx.aim();
    k.a = a;
  }
  sendPick(false);
  renderGame(S.view);
}
function sendPick(force) {
  const now = Date.now();
  if (!force && now - canvasState.lastSend < 150) return;
  canvasState.lastSend = now;
  const k = S.pick;
  act({ type: 'pick', x: k.x, y: k.y, a: k.a });
}

function draw() {
  const { ctx, size, dpr } = canvasState;
  const v = S.view;
  if (!ctx || !size || !v?.game) return;
  const g = v.game;
  const now = Date.now();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);
  const c = size / 2, s = sc();
  const t = g.phase === 'fire' ? now - S.fireAt : 99999;

  // the pit
  const pit = ctx.createRadialGradient(c, c, 0, c, c, E.CAGE * s);
  pit.addColorStop(0, '#000'); pit.addColorStop(0.7, '#03070d'); pit.addColorStop(1, '#0b1a2b');
  ctx.fillStyle = pit; ctx.beginPath(); ctx.arc(c, c, E.CAGE * s, 0, Math.PI * 2); ctx.fill();

  // the floor rings that are still standing (and the one falling right now)
  const standing = g.levels - g.dropped;
  const falling = g.phase === 'fire' && g.last?.dropped ? g.levels - g.dropped + (g.dropped > g.levels ? 0 : 0) : 0;
  const top = Math.min(g.levels, standing + (falling ? 1 : 0));
  for (let i = top; i >= 1; i--) {
    const r = (i / g.levels) * s;
    const isFalling = falling && i === standing + 1;
    const isCrack = g.phase === 'pick' && ((g.crack && i === standing) || (g.finalDrop && i === 1 && standing === 1));
    let alpha = 1, rr = r;
    if (isFalling) { const k = Math.min(1, Math.max(0, (t - 450) / 700)); alpha = 1 - k; rr = r * (1 - 0.08 * k); if (alpha <= 0) continue; }
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.beginPath(); ctx.arc(c, c, rr, 0, Math.PI * 2);
    if (isCrack || isFalling) { const pulse = 0.5 + 0.5 * Math.sin(now / 160); ctx.fillStyle = `rgba(${90 + 60 * pulse | 0}, 16, 34, 1)`; }
    else ctx.fillStyle = i % 2 ? '#13263d' : '#0f1f33';
    ctx.fill();
    ctx.lineWidth = isCrack ? 2 : 1.2;
    ctx.strokeStyle = isCrack ? '#ff3b5c' : 'rgba(56, 225, 255, .45)';
    ctx.stroke();
    if (isCrack || isFalling) { // crack lines across the doomed ring
      ctx.strokeStyle = 'rgba(255, 80, 110, .8)'; ctx.lineWidth = 1.4;
      const inner = ((i - 1) / g.levels) * s;
      for (let j = 0; j < 12; j++) {
        const a = j * Math.PI / 6 + 0.2;
        ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * inner, c + Math.sin(a) * inner);
        ctx.lineTo(c + Math.cos(a + 0.06) * (inner + rr) / 2, c + Math.sin(a + 0.06) * (inner + rr) / 2);
        ctx.lineTo(c + Math.cos(a - 0.03) * rr, c + Math.sin(a - 0.03) * rr); ctx.stroke();
      }
    }
    ctx.restore();
  }
  // floor grid dots for depth
  ctx.save(); ctx.beginPath(); ctx.arc(c, c, (standing / g.levels) * s, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = 'rgba(56, 225, 255, .08)';
  const step = Math.max(10, s * 0.06);
  for (let x = c % step; x < size; x += step) for (let y = c % step; y < size; y += step) { ctx.fillRect(x - 1, y - 1, 2, 2); }
  ctx.restore();

  // the cage
  ctx.save();
  ctx.shadowColor = '#38e1ff'; ctx.shadowBlur = 14;
  ctx.strokeStyle = '#38e1ff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(c, c, E.CAGE * s, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  ctx.fillStyle = '#38e1ff';
  for (let j = 0; j < 16; j++) { const a = j * Math.PI / 8; const [x, y] = toPx(Math.cos(a) * E.CAGE, Math.sin(a) * E.CAGE); ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); }

  const pr = E.PR * s;
  if (g.phase === 'pick') {
    const me = g.players.find((p) => p.id === v.you);
    if (me?.alive) {
      const k = myPick(v);
      const col = colorOf(v, v.you);
      // move range
      const [fx, fy] = toPx(k.from.x, k.from.y);
      ctx.save(); ctx.beginPath(); ctx.arc(c, c, (standing / g.levels) * s, 0, Math.PI * 2); ctx.clip();
      ctx.setLineDash([5, 6]); ctx.strokeStyle = 'rgba(230, 241, 255, .32)'; ctx.lineWidth = 1.2; ctx.fillStyle = 'rgba(230, 241, 255, .04)';
      ctx.beginPath(); ctx.arc(fx, fy, E.MOVE * s, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.restore();
      if (Math.hypot(k.x - k.from.x, k.y - k.from.y) > 0.01) token(fx, fy, pr, col, '', 0.25, null);
      // aim line to the wall (others are hidden, so it runs all the way)
      const tr = E.trace(k.x, k.y, k.a, []);
      const [x0, y0] = toPx(k.x, k.y), [x1, y1] = toPx(tr.ex, tr.ey);
      ctx.save(); ctx.setLineDash([10, 8]); ctx.lineDashOffset = -now / 40; ctx.strokeStyle = col; ctx.globalAlpha = 0.85; ctx.lineWidth = 2.2;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.restore();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x1, y1, 4, 0, Math.PI * 2); ctx.fill();
      const fr = E.floorR(g.levels, g.dropped + (g.crack ? 1 : 0));
      const doomed = Math.hypot(k.x, k.y) > fr && g.crack;
      token(x0, y0, pr, col, tokenLabel(v, v.you), 1, k.a, doomed ? '#ff3b5c' : '#fff');
    }
    // other players are hidden while everyone picks
  } else {
    const rec = g.last;
    const outThis = new Set(rec ? [...rec.fell, ...rec.hits.map((h) => h.id)] : []);
    const appear = Math.min(1, t / 400);
    // lasers
    if (rec && g.phase === 'fire') {
      const k = Math.min(1, Math.max(0, (t - 1200) / 380));
      const fade = t > 3000 ? Math.max(0, 1 - (t - 3000) / 500) : 1;
      if (k > 0) for (const sh of rec.shots) {
        const col = colorOf(v, sh.id);
        const [x0, y0] = toPx(sh.x, sh.y), [x1, y1] = toPx(sh.ex, sh.ey);
        const xe = x0 + (x1 - x0) * k, ye = y0 + (y1 - y0) * k;
        ctx.save(); ctx.globalAlpha = fade; ctx.shadowColor = col; ctx.shadowBlur = 12; ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(xe, ye); ctx.stroke();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(xe, ye); ctx.stroke();
        if (k >= 1) { ctx.fillStyle = sh.hit ? '#fff' : col; ctx.beginPath(); ctx.arc(x1, y1, sh.hit ? 7 : 4.5, 0, Math.PI * 2); ctx.fill(); }
        ctx.restore();
      }
    }
    for (const p of g.players) {
      if (p.x === undefined) continue;
      const wasOut = !p.alive && !outThis.has(p.id);
      if (wasOut) continue;
      const [x, y] = toPx(p.x, p.y);
      const col = colorOf(v, p.id);
      const fell = rec?.fell.includes(p.id);
      const hit = rec?.hits.some((h) => h.id === p.id);
      let alpha = g.phase === 'fire' ? appear : 1, r = pr, dead = false;
      if (fell) { const k = Math.min(1, Math.max(0, (t - 450) / 700)); r = pr * (1 - k * 0.85); alpha *= 1 - k * 0.9; if (g.phase === 'over' || k >= 1) continue; }
      if (hit && t > 1580) dead = true;
      const win = g.phase === 'over' && (g.winners || []).includes(p.id);
      if (win) { ctx.save(); ctx.shadowColor = '#ffc24d'; ctx.shadowBlur = 24; ctx.fillStyle = 'rgba(255, 194, 77, .25)'; ctx.beginPath(); ctx.arc(x, y, pr * 2, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
      token(x, y, r, dead ? '#3b4656' : col, tokenLabel(v, p.id), alpha, dead ? null : p.a, p.id === v.you ? '#fff' : null);
      if (dead) {
        if (t < 1900) { ctx.save(); ctx.globalAlpha = 1 - (t - 1580) / 320; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, pr * 1.8, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
        ctx.save(); ctx.strokeStyle = '#ff3b5c'; ctx.lineWidth = 3; ctx.beginPath();
        ctx.moveTo(x - r * .6, y - r * .6); ctx.lineTo(x + r * .6, y + r * .6); ctx.moveTo(x + r * .6, y - r * .6); ctx.lineTo(x - r * .6, y + r * .6); ctx.stroke(); ctx.restore();
      }
    }
  }
  if (g.phase === 'fire') updateBanner(v);
}

function tokenLabel(v, id) {
  const p = people(v).find((s) => s.id === id);
  return p?.bot ? '' : initial(p?.name);
}
function token(x, y, r, col, label, alpha = 1, aim = null, ring = null) {
  const ctx = canvasState.ctx;
  if (r <= 0.5) return;
  ctx.save(); ctx.globalAlpha = alpha;
  if (aim !== null) { // the gun barrel shows the aim
    ctx.save(); ctx.translate(x, y); ctx.rotate(aim);
    ctx.fillStyle = '#c9d6e6'; ctx.fillRect(r * 0.4, -r * 0.22, r * 1.05, r * 0.44);
    ctx.fillStyle = col; ctx.fillRect(r * 1.3, -r * 0.22, r * 0.2, r * 0.44);
    ctx.restore();
  }
  ctx.shadowColor = col; ctx.shadowBlur = 10;
  const gr = ctx.createRadialGradient(x - r * .35, y - r * .4, r * .1, x, y, r);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.35, col); gr.addColorStop(1, col);
  ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.shadowBlur = 0;
  if (ring) { ctx.strokeStyle = ring; ctx.lineWidth = 2; ctx.stroke(); }
  if (label) { ctx.fillStyle = '#061018'; ctx.font = `900 ${Math.round(r * 1.05)}px system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, x, y + 1); }
  else { ctx.fillStyle = '#061018'; ctx.fillRect(x - r * .45, y - r * .18, r * .9, r * .3); ctx.fillStyle = col; ctx.fillRect(x - r * .3, y - r * .12, r * .18, r * .18); ctx.fillRect(x + r * .12, y - r * .12, r * .18, r * .18); }
  ctx.restore();
}

// ---------- results ----------
function overHtml(v) {
  const g = v.game;
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const rows = g.standings;
  const w = (g.winners || []);
  const how = (r) => {
    if (r.win) return w.length > 1 ? 'Shared the win' : 'Last one standing';
    if (!r.out) return '';
    if (r.out.how === 'fell') return `Fell into the pit · level ${r.out.volley}`;
    return `${r.out.by === r.id ? 'Hit by their own laser' : `Hit by ${esc(youOr(v, r.out.by))}`} · level ${r.out.volley}`;
  };
  const ranking = rows.map((r, i) => `<div class="rrow ${r.win ? 'win' : ''}" style="--d:${0.4 + i * 0.07}s"><span class="medal">${r.win ? '👑' : MEDALS[r.place - 1] || r.place + '.'}</span>${avatar(v, r.id)}
    <span class="nm">${esc(youOr(v, r.id))}<small>${how(r)}</small></span><span class="pts">🎯 ${r.hits}</span></div>`).join('');
  const best = [...rows].sort((a, b) => b.hits - a.hits)[0];
  const cards = [];
  if (best && best.hits) cards.push({ icon: '🎯', name: 'Sharpshooter', id: best.id, why: `${best.hits} hit${best.hits > 1 ? 's' : ''}` });
  const self = rows.find((r) => r.out?.how === 'hit' && r.out.by === r.id);
  if (self) cards.push({ icon: '🤦', name: 'Oops', id: self.id, why: 'Shot themselves' });
  const fellFirst = rows.filter((r) => r.out?.how === 'fell').sort((a, b) => a.out.volley - b.out.volley)[0];
  if (fellFirst) cards.push({ icon: '🕳️', name: 'Took the plunge', id: fellFirst.id, why: `Fell in at level ${fellFirst.out.volley}` });
  const winnerName = w.map((id) => (id === v.you ? 'You' : nameOf(v, id))).join(' & ');
  return `<div class="screen over">
    <div class="panel col head">
      <div class="big">${w.length > 1 ? 'Shared win!' : w.includes(v.you) ? 'You survived!' : 'Game over'}</div>
      ${winnerNameHtml(winnerName || 'Nobody')}
      <span class="muted">${g.volley} level${g.volley > 1 ? 's' : ''} · ${g.levels}-ring pit</span>
    </div>
    <div class="panel col"><h3>Final standings</h3>${ranking}</div>
    ${cards.length ? `<div class="panel col"><h3>Awards</h3><div class="tgrid">${cards.map((t) => `<div class="tcard"><span class="ti">${t.icon}</span><b>${esc(t.name)}</b><span>${esc(youOr(v, t.id))}</span><small>${esc(t.why)}</small></div>`).join('')}</div></div>` : ''}
    <div class="row" style="justify-content:center;flex-wrap:wrap">${isHost ? `<button class="btn primary big" data-act="again">Play again</button><button class="btn" data-act="toLobby">Back to lobby</button>` : '<p class="muted">Waiting for the host…</p>'}</div>
  </div>`;
}

// ---------- modal ----------
function renderModal() {
  let el = document.getElementById('modal');
  if (!S.modal) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'modal'; document.body.appendChild(el); }
  if (S.modal === 'rules') {
    if (el.dataset.k === 'rules') return;
    el.dataset.k = 'rules';
    el.innerHTML = `<div class="modal-bg" data-act="closeModal"><div class="modal panel rules" data-stop>
      <h3>How to play</h3>${RULES_HTML}<button class="btn primary" data-act="closeModal">Got it</button></div></div>`;
  } else if (S.modal === 'invite' && S.room) {
    if (el.dataset.k === 'invite') return;
    el.dataset.k = 'invite';
    const url = S.room.shareUrl();
    el.innerHTML = `<div class="modal-bg" data-act="closeModal"><div class="modal panel col lb-invite" data-stop style="text-align:center">${inviteBody({ code: S.room.code, qr: qrSvg(url) })}</div></div>`;
  }
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  if (t.classList.contains('modal-bg') && e.target.closest('[data-stop]')) return;
  switch (t.dataset.act) {
    case 'solo': startSolo(); break;
    case 'soloTotal': S.soloTotal = +t.dataset.v; render(); break;
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave':
      if (S.view?.phase === 'play' && !(await askLeave(S.mode))) return;
      leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Shooting Pit with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'total': act({ type: 'total', d: +t.dataset.d }); break;
    case 'bots': act({ type: 'bots', d: +t.dataset.d }); break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'removeSeat': e.stopPropagation(); act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'opt': act({ type: 'setting', key: t.dataset.key, value: t.dataset.val }); break;
    case 'lobbyReady': act({ type: 'lobbyReady', on: t.dataset.v === '1' }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'lockIn': {
      const me = S.view?.game?.players.find((p) => p.id === S.view.you);
      if (S.pick) sendPick(true);
      sfx.lockIn();
      act({ type: 'lock', on: !me?.locked });
      break;
    }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; renderModal(); }
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
});
window.addEventListener('beforeunload', (e) => {
  if ((S.mode === 'host' || S.mode === 'solo') && !S.room?.navigating && S.view?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

(function boot() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  render();
  if (code && S.name) joinRoom(code); // sent here by the party
})();

// For tests in the browser.
window.__pit = { S, E, changed };
