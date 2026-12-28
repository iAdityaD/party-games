import { SETS, SET_ORDER, LEVELS, loadCatalog, loaded, pickMovies } from './catalog.js';
import { check, blanks, revealOrder, letterSlots } from './match.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { lobbyHtml as sharedLobby, inviteBody, inviteButton, setReady, clearReady, allReady } from '../shared/lobby.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';
import { toast, askLeave, connectingHtml, screenShown, initial } from '../shared/ui.js';

const GAME = 'emoji';
const SAVE_KEY = 'pg_emoji_host';
const NAME_KEY = 'pg_name';
const SEEN_KEY = 'pg_emoji_seen_ids';
const SETTINGS_KEY = 'pg_emoji_settings';
const MAX_PLAYERS = 8;
const REVEAL_MS = 6000;
const MAIN_SETS = ['hollywood', 'hindi', 'telugu'];
const EXTRA_SETS = ['anime'];
const ROUND_OPTIONS = [5, 10, 15, 20, 30, 40, 50];
const AV_COLORS = ['#ff5a36', '#2f80ff', '#2bb673', '#e0a400', '#7c5cff', '#ff4d9d', '#00b3c7', '#9a6b3f'];
const RULES_HTML = `<ul>
  <li>Everyone sees the same emojis. Type the movie's (or anime's) name and press <b>Guess</b>.</li>
  <li>Each game picks new movies and draws new emojis for them. In <b>📖 story</b> puzzles more emojis join as the clock runs.</li>
  <li>The blanks show how many words and letters the title has. At half time a <b>clue</b> appears, and then <b>letters</b> start to fill in.</li>
  <li><b>🎬 Title</b> puzzles spell out the name. For many Indian movies they spell what the name means in English. <b>📖 Story</b> puzzles show things from the plot, and the answer tells you what each emoji stood for.</li>
  <li>Spelling doesn't need to be perfect. Small typos, missing punctuation, and other spellings (Bahubali, Baahubali) all count.</li>
  <li>Faster answers score more, and the first to get it earns a bonus. Stuck? Press <b>Skip</b>.</li>
  <li>The round ends when everyone has it or time runs out. The highest score after the last puzzle wins.</li>
</ul>`;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const avColor = (i) => AV_COLORS[i % AV_COLORS.length];

const S = {
  myId: getClientId(),
  name: localStorage.getItem(NAME_KEY) || '',
  mode: null,   // 'solo' | 'host' | 'client'
  room: null,
  hs: null,     // host-side state (solo + host)
  view: null,
  status: { level: 'ok', text: '' },
  modal: null,
  busy: false,
  joinError: '',
  deadline: 0,
  total: 60000,
};

// ---------- utilities ----------
function setUrlRoom(code) {
  const u = new URL(location.href);
  if (code) u.searchParams.set('room', code); else u.searchParams.delete('room');
  history.replaceState(null, '', u);
}
function loadSettings() {
  const d = { sets: [...MAIN_SETS], rounds: 10, time: 60, style: 'mix', level: 'famous' };
  try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (s) return { ...d, ...s, level: LEVELS[s.level] ? s.level : d.level, sets: (s.sets || d.sets).filter((k) => SETS[k]) }; } catch {}
  return d;
}
function seenTitles() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch { return []; } }
function markSeen(t) {
  const s = seenTitles().filter((x) => x !== t);
  s.push(t);
  try { localStorage.setItem(SEEN_KEY, JSON.stringify(s.slice(-1500))); } catch {}
}

// ---------- host-side state ----------
function freshHostState(code) {
  return { code, phase: 'lobby', seats: [{ id: S.myId, name: S.name }], settings: loadSettings(), game: null, hostId: S.myId };
}
function isOnline(id) {
  if (id === S.myId || S.mode === 'solo') return true;
  return !!S.room?.members.get(id)?.connected;
}
const activeSeats = () => S.hs.seats.filter((s) => isOnline(s.id));

const buildQueue = (settings) => pickMovies(settings, new Set(seenTitles()));

function startRound() {
  const g = S.hs.game;
  const p = g.queue[g.i];
  const now = Date.now();
  const T = S.hs.settings.time * 1000;
  g.round = { ...p, startAt: now, endsAt: now + T, T, order: revealOrder(p.t, Math.floor(Math.random() * 1e9)), shown: 0, clue: false, more: 0, solved: {}, passed: {}, feed: [] };
  S.hs.phase = 'play';
  if (S.mode !== 'client') markSeen(p.i);
}

/** How many hints are open at this moment of the round. */
function hintState(r, now = Date.now()) {
  const f = Math.min(1, (now - r.startAt) / r.T);
  const slots = r.order.length;
  const maxLetters = slots <= 3 ? 1 : Math.floor(slots * 0.5);
  const shown = f < 0.35 ? 0 : Math.min(maxLetters, Math.floor(maxLetters * Math.min(1, (f - 0.35) / 0.5)) + 1);
  const more = r.x.filter((_, i) => f >= 0.15 * (i + 1)).length; // extra emojis at 15%, 30% and 45%
  return { clue: f >= 0.5, shown, more };
}

function points(r, now) {
  const left = Math.max(0, r.endsAt - now) / r.T;
  const first = Object.keys(r.solved).length === 0;
  return Math.round(40 + 160 * left) + (first ? 30 : 0) - r.shown * 5;
}

function feedPush(r, item) {
  r.feed.push({ n: (r.feed.at(-1)?.n || 0) + 1, ...item });
  if (r.feed.length > 40) r.feed.shift();
}

function endRound() {
  const hs = S.hs;
  hs.phase = 'reveal';
  hs.game.revealUntil = Date.now() + (S.mode === 'solo' ? 4500 : REVEAL_MS);
  const r = hs.game.round;
  hs.game.history.push({ set: r.set, i: r.i, solvers: Object.keys(r.solved).length });
  changed();
}
function nextRound() {
  const g = S.hs.game;
  g.i++;
  if (g.i >= g.queue.length) { S.hs.phase = 'over'; g.round = null; changed(); return; }
  startRound();
  changed();
}

function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  const v = {
    code: hs.code, phase: hs.phase, hostId: S.myId, you: cid, settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, ready: !!s.ready, online: isOnline(s.id), score: g?.scores[s.id] || 0 })),
  };
  if (g) {
    v.gid = g.gid;
    v.n = g.i + 1;
    v.total = g.queue.length;
  }
  const r = g?.round;
  if (r && (hs.phase === 'play' || hs.phase === 'reveal')) {
    const p = r;
    const reveal = hs.phase === 'reveal';
    const mine = !!r.solved[cid];
    v.round = {
      key: g.gid + ':' + g.i,
      e: [...r.e, ...(reveal ? r.x : r.x.slice(0, r.more))], k: r.k, set: r.set, meant: r.k === 'title' && !!r.tr,
      left: Math.max(0, r.endsAt - Date.now()), T: r.T,
      clue: reveal || r.clue ? p.c : null,
      cells: blanks(p.t, reveal || mine ? letterSlots(p.t) : r.order.slice(0, r.shown)),
      solved: Object.entries(r.solved).map(([id, s]) => ({ id, pts: s.pts })).sort((a, b) => b.pts - a.pts),
      passed: Object.keys(r.passed),
      youSolved: mine, youPassed: !!r.passed[cid],
      feed: r.feed.filter((f) => !f.to || f.to === cid).slice(-25),
    };
    if (reveal || mine) { v.round.title = p.t; }
    if (reveal) { v.round.why = r.why; v.round.tr = r.tr; v.round.nextIn = Math.max(0, g.revealUntil - Date.now()); v.round.last = g.i + 1 >= g.queue.length; }
  }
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

const rate = new Map();
function hostAction(cid, a) {
  const hs = S.hs;
  if (!hs || !a || typeof a !== 'object') return;
  const isHost = cid === S.myId;
  switch (a.type) {
    case 'setting': {
      if (!isHost || hs.phase !== 'lobby') return;
      const st = hs.settings;
      if (a.key === 'set' && SETS[a.value]) {
        st.sets = st.sets.includes(a.value) ? st.sets.filter((x) => x !== a.value) : SET_ORDER.filter((k) => k === a.value || st.sets.includes(k));
      } else if (a.key === 'rounds' && ROUND_OPTIONS.includes(+a.value)) st.rounds = +a.value;
      else if (a.key === 'time' && [30, 45, 60, 90].includes(+a.value)) st.time = +a.value;
      else if (a.key === 'level' && LEVELS[a.value]) st.level = a.value;
      else if (a.key === 'style' && ['mix', 'title', 'story'].includes(a.value)) st.style = a.value;
      else return;
      try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch {}
      return changed();
    }
    case 'removeSeat':
      if (!isHost || a.id === S.myId) return;
      hs.seats = hs.seats.filter((s) => s.id !== a.id);
      return changed();
    case 'lobbyReady':
      if (setReady(hs, cid, a.on)) return changed();
      return;
    case 'start':
    case 'again': {
      if (!isHost) return;
      if (a.type === 'start' && S.mode === 'host' && !allReady(hs, isOnline)) { toast('Wait until everyone taps I\'m ready'); return; }
      if (!hs.settings.sets.length) { toast('Pick at least one movie set'); return; }
      if (!loaded()) {
        toast('Loading the movies…');
        loadCatalog().then(() => { if (S.hs === hs && hs.phase === 'lobby') hostAction(cid, a); }, () => toast("Couldn't load the movies. Check your internet and try again.", 4000));
        return;
      }
      const queue = buildQueue(hs.settings);
      if (!queue.length) { toast('No puzzles match these settings'); return; }
      clearReady(hs);
      hs.game = { gid: Math.random().toString(36).slice(2, 8), queue, i: 0, scores: Object.fromEntries(hs.seats.map((s) => [s.id, 0])), history: [], round: null };
      startRound();
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby';
      hs.game = null;
      return changed();
    case 'next':
      if (!isHost || hs.phase !== 'reveal') return;
      return nextRound();
    case 'guess': {
      const r = hs.game?.round;
      if (hs.phase !== 'play' || !r || r.solved[cid] || r.passed[cid]) return;
      const seat = hs.seats.find((s) => s.id === cid);
      if (!seat) return;
      const text = String(a.text || '').trim().slice(0, 60);
      if (!text) return;
      const now = Date.now();
      const recent = (rate.get(cid) || []).filter((t) => now - t < 2000);
      if (recent.length >= 5) return; // at most 5 guesses in 2 seconds
      recent.push(now);
      rate.set(cid, recent);
      const res = check(text, r);
      if (res === 'yes') {
        const pts = Math.max(10, points(r, now));
        r.solved[cid] = { pts, at: now };
        hs.game.scores[cid] = (hs.game.scores[cid] || 0) + pts;
        feedPush(r, { kind: 'ok', who: cid, text: `got it! +${pts}` });
        if (r.endsAt - now > 20000 && Object.keys(r.solved).length === 1 && activeSeats().length > 2) r.endsAt = Math.min(r.endsAt, now + Math.max(20000, (r.endsAt - now) * 0.6));
      } else if (res === 'close') {
        feedPush(r, { kind: 'close', who: cid, text, to: cid });
        feedPush(r, { kind: 'closeAll', who: cid, text: 'is close!', not: cid });
      } else {
        feedPush(r, { kind: 'miss', who: cid, text });
      }
      if (roundDone()) return endRound();
      return changed();
    }
    case 'pass': {
      const r = hs.game?.round;
      if (hs.phase !== 'play' || !r || r.solved[cid] || r.passed[cid]) return;
      r.passed[cid] = true;
      feedPush(r, { kind: 'pass', who: cid, text: 'skipped' });
      if (roundDone()) return endRound();
      return changed();
    }
  }
}
function roundDone() {
  const r = S.hs.game.round;
  const act = activeSeats();
  return act.length > 0 && act.every((s) => r.solved[s.id] || r.passed[s.id]);
}

function onJoin(cid, name) {
  const hs = S.hs;
  const seat = hs.seats.find((s) => s.id === cid);
  if (seat) seat.name = name;
  else {
    if (hs.seats.length >= MAX_PLAYERS) return;
    hs.seats.push({ id: cid, name });
    if (hs.game) hs.game.scores[cid] = hs.game.scores[cid] || 0;
    toast(`${name} joined`);
  }
  changed();
}
function onLeave(cid) {
  const seat = S.hs?.seats.find((s) => s.id === cid);
  if (seat) toast(`${seat.name} disconnected`);
  if (S.hs?.phase === 'play' && roundDone()) return endRound();
  changed();
}
function canJoin(cid) {
  const hs = S.hs;
  return !!hs && (hs.seats.some((s) => s.id === cid) || hs.seats.length < MAX_PLAYERS);
}

// Host clock: hints, time-outs and the pause between puzzles.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game) return;
  const hs = S.hs;
  const r = hs.game.round;
  const now = Date.now();
  if (hs.phase === 'play' && r) {
    if (now >= r.endsAt) return endRound();
    const h = hintState(r, now);
    if (h.clue !== r.clue || h.shown !== r.shown || h.more !== r.more) {
      if (h.clue && !r.clue) feedPush(r, { kind: 'hint', text: '💡 Clue unlocked' });
      Object.assign(r, h);
      changed();
    }
  } else if (hs.phase === 'reveal' && now >= hs.game.revealUntil) {
    nextRound();
  }
}, 250);

// Countdown display, updated without re-rendering.
setInterval(() => {
  const left = Math.max(0, S.deadline - Date.now());
  document.querySelectorAll('[data-timer]').forEach((el) => {
    const tv = (left / S.total).toFixed(2);
    if (el.style.getPropertyValue('--t') !== tv) el.style.setProperty('--t', tv);
    el.classList.toggle('low', left < 10000 && S.view?.phase === 'play');
    const lab = el.querySelector('.tlabel');
    if (lab) lab.textContent = Math.ceil(left / 1000);
  });
  document.querySelectorAll('[data-nextin]').forEach((el) => { const v = String(Math.ceil(left / 1000)); if (el.textContent !== v) el.textContent = v; });
}, 250);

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
    rebaseClock(state);
    S.hs = state;
    S.hs.hostId = S.myId;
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

/** A backup's times come from another device's clock: shift them onto ours. */
function rebaseClock(state) {
  const shift = state.clock ? Date.now() - state.clock : 0;
  const r = state.game?.round;
  if (r) { r.startAt += shift; r.endsAt += shift; }
  if (state.game?.revealUntil) state.game.revealUntil += shift;
  delete state.clock;
}

async function createRoom() {
  if (!requireName() || S.busy) return;
  S.busy = true; render();
  try {
    leaveRoom(false);
    const room = await Room.create({ game: GAME, name: S.name, handlers: roomHandlers });
    S.room = room;
    S.mode = 'host';
    S.hs = freshHostState(room.code);
    setUrlRoom(room.code);
    keepAwake(true);
    changed();
  } catch (e) {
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

function loadSave() {
  try {
    const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    if (s && Date.now() - s.at < 3 * 3600e3) return s;
  } catch {}
  return null;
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

// ---------- rendering ----------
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
    <span class="title">🍿<span class="tx"> Emoji Movie Guess</span></span>
    <span class="grow"></span>
    <span id="status"></span>
    ${invite}
    <button class="btn small helpbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}

let shownScreen = '';
function render() {
  const v = S.view;
  let screen = 'menu';
  if (S.mode && v) screen = v.phase === 'lobby' ? 'lobby' : v.phase === 'over' ? 'over' : 'game';
  else if (S.mode || S.joining) screen = 'connecting';
  if (screen === 'game') {
    renderGame(v);
  } else {
    const key = screen + JSON.stringify(v || {}) + S.busy + S.joinError;
    if (key !== shownScreen || screen === 'menu') {
      const keepName = document.getElementById('name')?.value;
      if (screen === 'menu') $app.innerHTML = header() + menuHtml();
      else if (screen === 'connecting') $app.innerHTML = header() + connectingHtml(S.joining || S.room?.code);
      else if (screen === 'lobby') $app.innerHTML = header() + lobbyHtml(v);
      else $app.innerHTML = header() + overHtml(v);
      if (keepName !== undefined && document.getElementById('name')) document.getElementById('name').value = keepName;
      shownScreen = key;
    }
  }
  screenShown(screen);
  renderStatus();
  renderModal();
  if (screen === 'over' && S._celebrated !== v.gid) {
    S._celebrated = v.gid;
    const win = winnersOf(v);
    const iWon = win.some((s) => s.id === v.you);
    const names = win.length === 1 && iWon ? 'You!' : win.map((s) => s.name).join(' & ');
    const sub = v.seats.length === 1 ? `${win[0]?.score} points!` : win.length > 1 ? 'share the win!' : iWon ? 'You win!' : 'wins!';
    if (win.length) setTimeout(() => celebrate(names, { sub }), 300);
  }
}

function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const demo = ['🚢🧊💔', '3️⃣🤪', '🪰', '🦁👑', '⚡👓🦉'];
  return `<div class="screen">
    <div class="hero">
      <div class="marquee">${demo.map((d, i) => `<span style="animation-delay:${i * 0.25}s">${d}</span>`).join('')}</div>
      <h1>Emoji <b>Movie</b> Guess</h1>
      <p class="muted">Read the emojis. Name the movie. Fastest finger wins.</p>
    </div>
    <div class="panel col" data-mode="online solo">
      <label class="muted" for="name" style="font-weight:700">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3 style="margin:0">You're invited to party <span class="code-inline">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col" data-mode="online">
        <h3 style="margin:0">🎉 Play with friends</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick this game. Up to 8 players, each on their own phone.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening…' : 'Start a party'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col" data-mode="solo">
        <h3 style="margin:0">🍿 Play solo</h3>
        <p class="muted" style="margin:0">Beat the clock on your own and chase a high score.</p>
        <button class="btn violet" data-act="solo">Play solo</button>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
  </div>`;
}

function settingsHtml(v, canEdit) {
  const st = v.settings;
  const chip = (k) => {
    const s = SETS[k];
    const on = st.sets.includes(k);
    return `<button class="setchip ${on ? 'on' : ''}" ${canEdit ? `data-act="set" data-set="${k}"` : 'disabled'} aria-pressed="${on}">
      <span class="si">${s.icon}</span><span><b>${esc(s.name)}</b><small>${esc(s.lang)}</small></span></button>`;
  };
  const opt = (key, vals, labels) => `<div class="seg">${vals.map((x, i) => `<button class="${String(st[key]) === String(x) ? 'on' : ''}" ${canEdit ? `data-act="opt" data-key="${key}" data-val="${x}"` : 'disabled'}>${labels[i]}</button>`).join('')}</div>`;
  return `<div class="col settings">
    <div><div class="lbl">Movie sets</div><div class="setgrid">${MAIN_SETS.map(chip).join('')}</div>
      <div class="lbl sub">More languages</div><div class="setgrid">${SET_ORDER.filter((k) => !MAIN_SETS.includes(k) && !EXTRA_SETS.includes(k)).map(chip).join('')}</div>
      <div class="lbl sub">Anime</div><div class="setgrid">${EXTRA_SETS.map(chip).join('')}</div></div>
    <div><div class="lbl">How famous</div>${opt('level', ['famous', 'known', 'all'], ['⭐ Big hits', '🎬 Well known', '🤓 Everything'])}</div>
    <div><div class="lbl">Puzzles</div>${opt('style', ['mix', 'title', 'story'], ['🎲 Mix', '🎬 Titles', '📖 Stories'])}</div>
    <div class="row2"><div><div class="lbl">Rounds</div>${opt('rounds', ROUND_OPTIONS, ROUND_OPTIONS.map(String))}${roundsNote(st)}</div>
    <div><div class="lbl">Seconds each</div>${opt('time', [30, 45, 60, 90], ['30', '45', '60', '90'])}</div></div>
  </div>`;
}

/** Rounds as the lobby shows them, with a note when the chosen sets have fewer movies than that. */
function moviesFit(st) { return st.sets.length && loaded() ? buildQueue({ ...st, rounds: Math.max(...ROUND_OPTIONS) }).length : 0; }
function roundsFact(st) {
  const have = moviesFit(st);
  return have && have < st.rounds ? `${have} (only ${have} movies fit)` : String(st.rounds);
}
function roundsNote(st) {
  const have = moviesFit(st);
  return have && have < st.rounds ? `<div class="rnote">Only ${have} movies fit these settings, so the game plays ${have} rounds.</div>` : '';
}

function lobbyHtml(v) {
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const solo = S.mode === 'solo';
  const st = v.settings;
  const sets = st.sets.map((k) => SETS[k]?.name).filter(Boolean);
  return sharedLobby({
    v, isHost, solo,
    summary: 'Each round shows a movie as emojis. Type the title before time runs out. Faster right answers score more.',
    facts: [
      ['Movie sets', sets.length > 2 ? `${sets.slice(0, 2).join(', ')} +${sets.length - 2}` : sets.join(', ')],
      ['Movies', { famous: 'Big hits', known: 'Well known', all: 'Everything' }[st.level] || 'Big hits'],
      ['Puzzles', { mix: 'Mix', title: 'Titles', story: 'Stories' }[st.style] || 'Mix'],
      ['Rounds', roundsFact(st)],
      ['Seconds each', String(st.time)],
    ],
    settings: settingsHtml(v, true),
    players: { total: MAX_PLAYERS, steppers: false, openSeats: false, avatar: (s, i) => `<span class="av" style="background:${avColor(i)}">${esc(initial(s.name))}</span>` },
    start: { ok: !!st.sets.length, label: st.sets.length ? '▶ Start game' : 'Pick a movie set' },
  });
}

function cellsHtml(cells, solvedLook) {
  return `<div class="blanks ${solvedLook ? 'done' : ''}">${cells.map((w) => `<span class="bw">${w.map((c) => c.punct ? `<span class="bp">${esc(c.ch)}</span>` : `<span class="bc ${c.open ? 'open' : ''}">${esc(c.ch)}</span>`).join('')}</span>`).join('')}</div>`;
}

function nameOf(v, id) { return v.seats.find((s) => s.id === id)?.name || 'Someone'; }
function colorOf(v, id) { return avColor(Math.max(0, v.seats.findIndex((s) => s.id === id))); }

/** Replace an element's HTML only when it changed, so open letters don't re-animate. */
function setHtml(id, html) {
  const el = document.getElementById(id);
  if (el && el._html !== html) { el.innerHTML = html; el._html = html; }
  return el;
}

/** After the round: which word of the story each emoji came from. */
function whyHtml(r) {
  const parts = r.why?.length ? r.why.map(([e, w]) => `<span>${e} ${esc(w)}</span>`) : r.tr ? [`<span>It means “${esc(r.tr)}”</span>`] : [];
  return parts.length ? `<div class="why">${parts.join('')}</div>` : '';
}

function renderGame(v) {
  const r = v.round;
  if (!r) return;
  if (!$app.querySelector('.game')) {
    $app.innerHTML = header() + `<div class="screen game">
      <div class="gtop" id="gTop"></div>
      <div class="ecard" id="gCard"></div>
      <div id="gBlanks"></div>
      <div class="hints" id="gHints"></div>
      <div id="gGuess"></div>
      <div class="feed" id="gFeed"></div>
      <div class="scores" id="gScores"></div>
    </div>`;
    S.guessKey = null;
  }
  const reveal = v.phase === 'reveal';
  S.total = r.T;
  S.deadline = Date.now() + (reveal ? r.nextIn : r.left);
  if (reveal) S.total = REVEAL_MS;
  const set = SETS[r.set];
  const kind = r.k !== 'title' ? '📖 From the story' : r.meant ? "🎬 What the title means" : '🎬 Title in emojis';
  setHtml('gTop', `<span class="rnd">Puzzle <b>${v.n}</b>/${v.total}</span><span class="setname">${set.icon} ${esc(set.name)}</span>
    <span class="grow"></span>
    <span class="timer ${reveal ? 'paused' : ''}" data-timer><span class="tlabel"></span></span>`);
  const cardKey = r.key + reveal;
  const card = document.getElementById('gCard');
  if (card.dataset.key !== cardKey) {
    card.dataset.key = cardKey;
    card.className = 'ecard' + (reveal ? ' revealed' : '');
    card.innerHTML = `<span class="kind">${kind}</span><div class="emojis"></div>${reveal ? `<div class="answer">${esc(r.title)}</div>${whyHtml(r)}` : ''}`;
  }
  // More emojis join a story while the clock runs: add them without replaying the first ones.
  const row = card.querySelector('.emojis');
  const had = row.children.length;
  r.e.slice(had).forEach((e, i) => {
    const el = document.createElement('span');
    el.textContent = e;
    if (!had) el.style.animationDelay = `${i * 0.12}s`;
    row.append(el);
  });
  setHtml('gBlanks', reveal ? '' : cellsHtml(r.cells, r.youSolved));
  const hints = [];
  hints.push(r.clue ? `<span class="hint clue">💡 ${esc(r.clue)}</span>` : `<span class="hint locked">💡 Clue at half time</span>`);
  setHtml('gHints', hints.join(''));

  const me = v.you;
  const mySolve = r.solved.find((s) => s.id === me);
  let gKey, gHtml;
  if (reveal) {
    const isHost = S.mode === 'host' || S.mode === 'solo';
    gKey = 'reveal' + r.key;
    gHtml = `<div class="nextbar">${r.solved.length ? `🎉 ${r.solved.map((s) => `<b style="color:${colorOf(v, s.id)}">${esc(s.id === me ? 'You' : nameOf(v, s.id))}</b> +${s.pts}`).join(', ')}` : v.seats.length > 1 ? '😶 Nobody got this one' : r.youPassed ? '🏳️ You skipped this one' : "⏰ Time's up"}
      <span class="grow"></span>${isHost ? `<button class="btn small primary" data-act="next">${r.last ? 'Results' : 'Next'} (<span data-nextin></span>)</button>` : `<span class="muted">Next in <span data-nextin></span>s</span>`}</div>`;
  } else if (mySolve) {
    gKey = 'solved' + r.key;
    gHtml = `<div class="gotit">✔ You got it! <b>+${mySolve.pts}</b><span class="muted"> Waiting for the others…</span></div>`;
  } else if (r.youPassed) {
    gKey = 'passed' + r.key;
    gHtml = `<div class="gotit skipped">🏳️ Skipped. The answer shows when the round ends.</div>`;
  } else {
    gKey = 'input' + r.key;
    gHtml = `<form class="guessform" id="guessForm" autocomplete="off">
      <input class="field" id="guess" placeholder="Type the ${set.noun || 'movie'} name…" maxlength="60" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
      <button class="btn primary" type="submit">Guess</button>
      <button class="btn ghost small" type="button" data-act="pass" title="Skip this puzzle">Skip</button></form>`;
  }
  if (S.guessKey !== gKey) {
    const hadFocus = document.activeElement?.id === 'guess';
    document.getElementById('gGuess').innerHTML = gHtml;
    S.guessKey = gKey;
    const inp = document.getElementById('guess');
    if (inp && (hadFocus || matchMedia('(pointer: fine)').matches)) inp.focus();
  }

  const feed = document.getElementById('gFeed');
  const lastN = r.feed.at(-1)?.n || 0;
  const fKey = r.key + ':' + lastN + ':' + r.feed.length;
  if (feed.dataset.key !== fKey) {
    feed.dataset.key = fKey;
    feed.innerHTML = r.feed.filter((f) => !(f.not && f.not === me)).map((f) => {
      if (f.kind === 'hint') return `<div class="fi hintline">${esc(f.text)}</div>`;
      const who = f.who === me ? 'You' : nameOf(v, f.who);
      const nm = `<b style="color:${colorOf(v, f.who)}">${esc(who)}</b>`;
      if (f.kind === 'ok') return `<div class="fi ok">✔ ${nm} ${esc(f.text)}</div>`;
      if (f.kind === 'close') return `<div class="fi close">🔥 "${esc(f.text)}" is close!</div>`;
      if (f.kind === 'closeAll') return `<div class="fi close">🔥 ${nm} is close!</div>`;
      if (f.kind === 'pass') return `<div class="fi muted">🏳️ ${nm} skipped</div>`;
      return `<div class="fi">${nm} ${esc(f.text)}</div>`;
    }).join('') || '<div class="fi muted">Guesses show up here.</div>';
    feed.scrollTop = feed.scrollHeight;
    const lastMine = r.feed.at(-1);
    if (lastMine && lastMine.who === me && lastMine.kind === 'ok' && S.buzzed !== fKey) { S.buzzed = fKey; try { navigator.vibrate?.(60); } catch {} }
  }

  const solvedIds = new Set(r.solved.map((s) => s.id));
  const passed = new Set(r.passed);
  setHtml('gScores', [...v.seats].map((s, i) => ({ ...s, i: v.seats.indexOf(s) })).sort((a, b) => b.score - a.score).map((s) =>
    `<span class="sc ${solvedIds.has(s.id) ? 'got' : ''} ${s.online ? '' : 'off'}"><span class="av" style="background:${avColor(s.i)}">${esc(initial(s.name))}</span>${esc(s.id === me ? 'You' : s.name)} <b>${s.score}</b>${solvedIds.has(s.id) ? ' ✔' : passed.has(s.id) ? ' 🏳️' : ''}</span>`).join(''));
  shownScreen = 'game';
}

/** Everyone on the top score. Nobody wins a game where nobody scored. */
function winnersOf(v) {
  const top = Math.max(0, ...v.seats.map((s) => s.score));
  return top > 0 ? v.seats.filter((s) => s.score === top) : [];
}
function overHtml(v) {
  const ranked = [...v.seats].sort((a, b) => b.score - a.score);
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const medals = ['🥇', '🥈', '🥉'];
  const solo = v.seats.length === 1;
  const win = winnersOf(v);
  const title = win.length ? winnerNameHtml(win.length === 1 && win[0].id === v.you ? 'You' : win.map((s) => s.name).join(' & '))
    : `<h2 class="nowin">${solo ? 'No luck this time' : 'Nobody scored'}</h2>`;
  const place = (s) => ranked.filter((q) => q.score > s.score).length; // tied players share a place
  return `<div class="screen center">
    <div class="panel col over">
      <div class="crownline">${title}</div>
      ${solo ? `<p class="bigscore"><b>${ranked[0].score}</b> points from ${v.total} puzzles</p>` : ''}
      <div class="col" style="gap:8px">${solo ? '' : ranked.map((s) => `<div class="seat"><span class="rank">${(win.length && medals[place(s)]) || place(s) + 1}</span><span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span><b>${s.score}</b></div>`).join('')}</div>
      ${isHost ? `<button class="btn primary" data-act="again">Play again</button><button class="btn" data-act="toLobby">Change sets</button>` : '<p class="muted" style="text-align:center;margin:0">Waiting for the host to start the next game…</p>'}
      <button class="btn ghost" data-act="leave">Leave</button>
    </div>
  </div>`;
}

function renderModal() {
  let el = document.getElementById('modal');
  if (!S.modal) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'modal'; document.body.appendChild(el); }
  if (S.modal === 'rules') {
    el.innerHTML = `<div class="modal-bg" data-act="closeModal"><div class="modal panel rules" data-stop>
      <h3 style="margin-top:0">How to play</h3>${RULES_HTML}
      <button class="btn primary" data-act="closeModal">Got it</button></div></div>`;
  } else if (S.modal === 'invite' && S.room) {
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
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave':
      if (S.view?.phase === 'play' && !(await askLeave(S.mode))) return;
      leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Emoji Movie Guess with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'set': act({ type: 'setting', key: 'set', value: t.dataset.set }); break;
    case 'opt': act({ type: 'setting', key: t.dataset.key, value: t.dataset.val }); break;
    case 'removeSeat': act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'lobbyReady': act({ type: 'lobbyReady', on: t.dataset.v === '1' }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'next': act({ type: 'next' }); break;
    case 'pass': act({ type: 'pass' }); break;
  }
});
document.addEventListener('submit', (e) => {
  if (e.target.id !== 'guessForm') return;
  e.preventDefault();
  const inp = document.getElementById('guess');
  const text = inp.value.trim();
  if (!text) return;
  inp.value = '';
  act({ type: 'guess', text });
  inp.focus();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; renderModal(); }
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
});
document.addEventListener('input', (e) => { if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); } });
window.addEventListener('beforeunload', (e) => {
  if ((S.mode === 'host' || S.mode === 'solo') && !S.room?.navigating && S.view?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

// Reopen a room this device was hosting, or show the menu.
loadCatalog().then(() => { shownScreen = ''; render(); }, () => {}); // Start tries again if this fails
(function boot() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const saved = loadSave();
  render();
  if (code && S.name) joinRoom(code); // sent here by the party
})();
window.__em = S; // handy for debugging
