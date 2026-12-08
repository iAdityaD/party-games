import * as E from './engine.js';
import { CATS, CAT_ORDER, DEFAULT_CATS } from './words.js';
import { botAction, botDelay } from './bots.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'odd';
const SAVE_KEY = 'pg_odd_host';
const NAME_KEY = 'pg_name';
const SETTINGS_KEY = 'pg_odd_settings';
const SEEN_KEY = 'pg_odd_seen';
const BOT_NAMES = ['Ruby', 'Max', 'Zara', 'Leo', 'Mia', 'Kabir', 'Noor', 'Arjun', 'Ivy'];
const AV_COLORS = ['#e63946', '#f2b134', '#4ea8de', '#52b788', '#b185db', '#ff8fab', '#5fd3c9', '#c08552'];
const MEDALS = ['🥇', '🥈', '🥉'];

const RULES_HTML = `<ul>
  <li>Everyone gets the same <b>secret word</b>, except one player: <b>the imposter</b>. The host decides if the imposter gets a <b>similar word</b> (and doesn't know they're odd) or <b>no word</b> (and knows they're the spy).</li>
  <li>Take turns writing <b>one word</b> that fits your secret word, in <b>20 seconds</b>. Don't make it too obvious, or the imposter will catch on! You can't use your secret word or a word someone already said.</li>
  <li>After each word, everyone else rates it <b>0 to 5 ★</b> for how well it fits, in 5 seconds.</li>
  <li>After each round, a chart shows everyone's average stars. The lowest is marked <b>Most sus 👀</b>.</li>
  <li>Then everyone has <b>30 seconds to vote</b> for the imposter. A tie means the tied players each give one more word, then a quick revote. Still tied? The imposter escapes.</li>
  <li>Caught the imposter? They get <b>15 seconds to guess the real word</b> and steal the win. Voted for the wrong person? The game ends and <b>the imposter wins</b>.</li>
  <li><b>Points:</b> a word in time +10 (up to +5 more for speed), +2 for every star you get, +20 for voting for the imposter, +3 each time you gave the imposter's word 0 to 2 ★. Voting out an innocent costs 5. The imposter gets +40 for getting away, or +30 for guessing the word.</li>
  <li>Silent turns (🤐) score 0 ★ for that round. Highest points wins, unless the imposter wins: then they take the crown.</li>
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
  soloTotal: 5,
  deadline: 0,
  dur: 1,
  hideWord: false,
  botPlan: new Map(),
};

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
function loadSettings() {
  const d = { cats: [...DEFAULT_CATS], mode: 'similar', rounds: 2, total: 4 };
  try { const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); if (s) return { ...d, ...s, cats: (s.cats || d.cats).filter((k) => CATS[k]) }; } catch {}
  return d;
}
function saveSettings(st) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch {} }
function seenPairs() { try { return JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); } catch { return []; } }
function markSeen(k) { const s = seenPairs().filter((x) => x !== k); s.push(k); try { localStorage.setItem(SEEN_KEY, JSON.stringify(s.slice(-60))); } catch {} }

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
const onlineSet = () => new Set(S.hs.seats.filter((s) => isOnline(s.id)).map((s) => s.id));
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

function makeView(cid) {
  const hs = S.hs;
  const g = hs.game;
  const v = {
    code: hs.code, phase: hs.phase, hostId: S.myId, you: cid, settings: hs.settings,
    seats: hs.seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot, online: isOnline(s.id) })),
  };
  if (!g) return v;
  const now = Date.now();
  const late = ['drum', 'flip', 'steal', 'stolen', 'over'].includes(g.phase);
  const flipped = ['flip', 'steal', 'stolen', 'over'].includes(g.phase);
  const chart = E.chart(g);
  const gv = {
    gid: g.gid, phase: g.phase, left: Math.max(0, g.ends - now), dur: g.dur,
    round: g.round, rounds: g.rounds, cat: g.cat, mode: g.mode,
    players: g.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot })),
    word: cid in g.words ? g.words[cid] : undefined,
    spy: g.mode === 'none' && g.imposter === cid,
    order: g.order, turn: g.turn, author: E.author(g), tied: g.tied,
    clues: g.clues.map((c, i) => ({ pid: c.pid, word: c.word, r: c.r, avg: i === g.rating ? null : E.clueAvg(c), mine: c.ratings[cid], n: Object.keys(c.ratings).length })),
    rating: g.rating,
    ready: Object.keys(g.ready),
    chart, sus: E.mostSus(chart),
    voted: Object.keys(g.votes), myVote: g.votes[cid], options: E.voteOptions(g, cid),
    accused: late ? g.accused : null,
    counts: late ? g.ballots.at(-1)?.counts || {} : null,
    isImp: flipped && g.accused ? g.accused === g.imposter : null,
    imposter: g.phase === 'steal' || g.phase === 'stolen' || g.phase === 'over' ? g.imposter : null,
    steal: g.phase === 'stolen' || g.phase === 'over' ? g.steal : null,
  };
  if (g.phase === 'over') {
    gv.real = g.real; gv.odd = g.mode === 'none' ? null : g.odd; gv.result = g.result;
    gv.standings = E.standings(g); gv.titles = E.titles(g);
    gv.ballot = g.ballots.at(-1)?.votes || {};
  }
  v.game = gv;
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
      if (a.key === 'cat' && CATS[a.value]) st.cats = st.cats.includes(a.value) ? st.cats.filter((x) => x !== a.value) : CAT_ORDER.filter((k) => k === a.value || st.cats.includes(k));
      else if (a.key === 'mode' && ['similar', 'none'].includes(a.value)) st.mode = a.value;
      else if (a.key === 'rounds' && [1, 2].includes(+a.value)) st.rounds = +a.value;
      else return;
      saveSettings(st);
      return changed();
    }
    case 'start':
    case 'again': {
      if (!isHost) return;
      if (hs.seats.length < E.MIN_PLAYERS) { toast(`You need at least ${E.MIN_PLAYERS} players. Add a bot!`); return; }
      if (!hs.settings.cats.length) { toast('Pick at least one category'); return; }
      hs.game = E.newGame(hs.seats, hs.settings, Date.now(), { avoid: seenPairs() });
      markSeen(hs.game.pairKey);
      hs.phase = 'play';
      S.botPlan.clear();
      return changed();
    }
    case 'lobby':
      if (!isHost) return;
      hs.phase = 'lobby'; hs.game = null;
      return changed();
    case 'skip':
      if (!isHost) return;
    // fall through
    default: {
      const g = hs.game;
      if (!g || hs.phase !== 'play') return;
      const err = E.act(g, cid, a, { now: Date.now(), online: onlineSet() });
      if (err) return;
      syncPhase();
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
  return hs.phase === 'lobby' && (hs.seats.length < E.MAX_PLAYERS);
}

// Host clock: timers, bots and early endings.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  let dirty = E.tick(g, { now, online: onlineSet() });
  for (const s of S.hs.seats) {
    if (!s.bot) continue;
    const key = [g.gid, g.phase, g.round, g.turn, g.clues.length].join(':');
    let plan = S.botPlan.get(s.id);
    if (!plan || plan.key !== key) { plan = { key, due: now + botDelay(g.phase), done: false }; S.botPlan.set(s.id, plan); }
    if (plan.done || now < plan.due) continue;
    plan.done = true;
    const a = botAction(g, s.id);
    if (a && !E.act(g, s.id, a, { now, online: onlineSet() })) dirty = true;
  }
  if (dirty) { syncPhase(); changed(); }
}, 200);

// ---------- timers on screen (one compositor animation per phase, text once a second) ----------
function runTimer() {
  const bar = document.querySelector('.tbar i');
  if (!bar) return;
  const left = Math.max(0, S.deadline - Date.now());
  const frac = Math.min(1, left / S.dur);
  bar._anim?.cancel();
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
}
setInterval(() => {
  const left = Math.max(0, S.deadline - Date.now());
  document.querySelectorAll('[data-left]').forEach((el) => { const t = String(Math.ceil(left / 1000)); if (el.textContent !== t) el.textContent = t; });
  const low = left < 5000 && left > 0;
  document.querySelectorAll('.timer').forEach((el) => { if (el._low !== low) { el._low = low; el.classList.toggle('low', low); } });
}, 200);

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
  onPromote: (state) => {
    S.mode = 'host';
    const shift = state.clock ? Date.now() - state.clock : 0;
    if (state.game) { state.game.ends += shift; state.game.phaseAt += shift; }
    delete state.clock;
    S.hs = state;
    S.hs.hostId = S.myId;
    S.botPlan.clear();
    toast('The host left, so you are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player took over hosting while you were away. You are back in as a player.', 4000);
  },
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

function loadSave() {
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); if (s && Date.now() - s.at < 3 * 3600e3) return s; } catch {}
  return null;
}

async function joinRoom(code) {
  code = normalizeCode(code);
  if (!code) { toast('Enter a room code'); return; }
  if (!requireName() || S.busy) return;
  S.busy = true; S.joinError = ''; render();
  try {
    leaveRoom(false);
    const saved = loadSave();
    let room;
    if (saved && saved.code === code) {
      room = await Room.resume({ game: GAME, code, name: S.name, epoch: saved.epoch, handlers: roomHandlers });
      if (room.role === 'host') {
        S.hs = saved.hs; S.hs.hostId = S.myId;
        const g = S.hs.game;
        if (g) { const shift = Date.now() - saved.at; g.ends += shift; g.phaseAt += shift; }
      } else localStorage.removeItem(SAVE_KEY);
    } else {
      room = await Room.join({ game: GAME, code, name: S.name, handlers: roomHandlers });
    }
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
  el.innerHTML = `<span class="pill ${st.level || ''}"><span class="dot"></span>${esc((S.mode === 'host' ? 'Host · ' : '') + (st.text || ''))}</span>`;
}

function header() {
  const invite = S.room ? `<button class="btn small" data-act="share" aria-label="Invite players">Invite</button>` : '';
  return `<header class="bar">
    ${S.mode ? `<button class="btn small ghost" data-act="leave" aria-label="Leave">✕</button>` : `<a class="btn small ghost" href="../" aria-label="All games">←</a>`}
    <span class="title">🕵<span class="tx"> Odd One Out</span></span>
    <span class="grow"></span>
    <span id="status"></span>
    ${invite}
    <button class="btn small iconbtn" data-act="mute" aria-label="Sound">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small iconbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}

const seatIndex = (v, id) => Math.max(0, (v.game?.players || v.seats).findIndex((s) => s.id === id));
const colorOf = (v, id) => AV_COLORS[seatIndex(v, id) % AV_COLORS.length];
const nameOf = (v, id) => (v.game?.players || v.seats).find((s) => s.id === id)?.name || 'Someone';
const youOr = (v, id) => (id === v.you ? 'You' : nameOf(v, id));
function avatar(v, id, cls = '') {
  const p = (v.game?.players || v.seats).find((s) => s.id === id);
  return `<span class="av ${cls}" style="--c:${colorOf(v, id)}">${p?.bot ? '🤖' : esc((p?.name || '?')[0].toUpperCase())}</span>`;
}
const starsTxt = (n) => (n === null || n === undefined ? '–' : n.toFixed(1));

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
  else if (S.mode) screen = 'connecting';
  document.body.dataset.screen = screen;
  if (screen === 'game') renderGame(v);
  else {
    // The results screen is drawn once per game, so its animations don't replay on later updates.
    const key = screen === 'over' ? 'over:' + v.game.gid + ':' + S.mode : screen + JSON.stringify(v || {}) + S.busy + S.joinError + S.soloTotal;
    if (key !== shown || screen === 'menu') {
      const keepName = document.getElementById('name')?.value;
      if (screen === 'menu') $app.innerHTML = header() + menuHtml();
      else if (screen === 'connecting') $app.innerHTML = header() + `<div class="screen center"><p class="muted">Connecting to room…</p></div>`;
      else if (screen === 'lobby') $app.innerHTML = header() + lobbyHtml(v);
      else $app.innerHTML = header() + overHtml(v);
      if (keepName !== undefined && document.getElementById('name')) document.getElementById('name').value = keepName;
      shown = key;
    }
  }
  renderStatus();
  renderModal();
  if (screen === 'over' && S._celebrated !== v.game.gid) {
    S._celebrated = v.game.gid;
    const st = v.game.standings;
    const w = st.rows[0];
    if (st.imposterWon) sfx.evil(); else sfx.win();
    setTimeout(() => celebrate(w.id === v.you ? 'You!' : w.name, { sub: st.imposterWon ? 'the imposter wins! 😈' : (w.id === v.you ? 'You win!' : 'wins!') }), 900);
  }
}

// ---------- menu ----------
function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const demo = [['rice', 0], ['spicy', 1], ['peas', 2], ['dum', 3]];
  return `<div class="screen">
    <div class="hero">
      <div class="lineup" aria-hidden="true">${demo.map(([w, i]) => `<div class="suspect s${i}"><span class="mug">${['🧔', '👩', '🕵', '👨‍🦱'][i]}</span><span class="ww">${w}</span>${i === 2 ? '<span class="stamp">ODD!</span>' : ''}</div>`).join('')}<span class="lens">🔍</span></div>
      <h1><span>Odd</span> One <b>Out</b></h1>
      <p class="muted">Everyone shares a secret word except one. Give one-word clues, rate each other, and unmask the imposter.</p>
    </div>
    <div class="panel col">
      <label class="lbl" for="name">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3>You're invited to room <span class="code-inline">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="menu-grid">
      <div class="panel col">
        <h3>Play with friends</h3>
        <p class="muted" style="margin:0">Create a room and share the link or QR code. 3 to 8 players, each on their own phone. Bots can fill empty seats.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening room…' : 'Create room'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="ROOM CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
      </div>
      <div class="panel col">
        <h3>Practice with bots</h3>
        <p class="muted" style="margin:0">Play a round on this phone against bots.</p>
        <div><div class="lbl">Players</div><div class="seg">${[3, 4, 5, 6, 7, 8].map((k) => `<button class="${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div>
        <p class="muted small" style="margin-top:6px">You + ${S.soloTotal - 1} bots</p></div>
        <button class="btn violet" data-act="solo">Play with bots</button>
      </div>
    </div>
    <details class="panel rules"><summary>How to play</summary>${RULES_HTML}</details>
  </div>`;
}

// ---------- lobby ----------
function lobbyHtml(v) {
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const solo = S.mode === 'solo';
  const url = S.room ? S.room.shareUrl() : '';
  const st = v.settings;
  const n = v.seats.length;
  const total = Math.max(n, st.total || n);
  const humans = v.seats.filter((s) => !s.bot).length;
  const bots = n - humans;
  const open = total - n;
  const seatTile = (s, i) => `<div class="seat ${s.bot ? 'botseat' : ''}">${avatar(v, s.id)}
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId && !solo ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">BOT</span>' : ''}${!s.online ? '<span class="tag off">AWAY</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat' : 'Remove player'}">${s.bot ? 'Open seat' : '✕'}</button>` : ''}</div>`;
  const seats = v.seats.map(seatTile).join('') + Array.from({ length: open }, () => `<div class="seat openseat" ${isHost ? 'data-act="addBot"' : ''}><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  const stepper = (a, val, min, max, label, sub) => `<div class="row stepper-row"><span class="grow"><b>${label}</b><br><span class="muted small">${sub}</span></span>
      <span class="stepper"><button class="btn small" data-act="${a}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${a}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;
  const chip = (k) => {
    const c = CATS[k]; const on = st.cats.includes(k);
    return `<button class="setchip ${on ? 'on' : ''}" ${isHost ? `data-act="cat" data-v="${k}"` : 'disabled'} aria-pressed="${on}"><span class="si">${c.icon}</span><span><b>${esc(c.name)}</b><small>${c.pairs.length} word pairs</small></span></button>`;
  };
  const seg = (key, vals, labels) => `<div class="seg">${vals.map((x, i) => `<button class="${String(st[key]) === String(x) ? 'on' : ''}" ${isHost ? `data-act="opt" data-key="${key}" data-val="${x}"` : 'disabled'}>${labels[i]}</button>`).join('')}</div>`;
  const ready = n >= E.MIN_PLAYERS && st.cats.length;
  const startBtn = `<button class="btn primary big" data-act="start" ${ready ? '' : 'disabled'}>${n < E.MIN_PLAYERS ? `Need ${E.MIN_PLAYERS} players (add a bot)` : !st.cats.length ? 'Pick a category' : `▶ Start with ${n} players`}</button>`;
  return `<div class="screen lobby">
    <div class="panel col">
      ${isHost ? stepper('total', total, Math.max(E.MIN_PLAYERS, humans), E.MAX_PLAYERS, 'Total players', `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
        + stepper('bots', bots, 0, total - humans, 'Bots', open ? 'Open seats wait for friends to join' : "A friend who joins takes a bot's seat") : `<h3>Suspects (${n}/${total})</h3>`}
      <div class="col" style="gap:8px">${seats}</div>
      <div><div class="lbl">The imposter gets</div>${seg('mode', ['similar', 'none'], ['🎭 A similar word', '🤫 No word'])}
        <p class="muted small" style="margin-top:6px">${st.mode === 'none' ? "The imposter knows they're the spy and has to bluff." : "Like Pulao instead of Biryani. Nobody knows who's odd, not even the imposter."}</p></div>
      <div><div class="lbl">Clue rounds</div>${seg('rounds', [1, 2], ['1 round', '2 rounds'])}</div>
      <div><div class="lbl">Categories</div><div class="setgrid">${CAT_ORDER.map(chip).join('')}</div></div>
      ${isHost ? startBtn + (open && n >= E.MIN_PLAYERS ? `<p class="muted small" style="text-align:center">${open} open seat${open > 1 ? 's' : ''} will be left out if you start now.</p>` : '') : `<p class="muted" style="text-align:center;margin:6px 0">Waiting for the host to start…</p>`}
    </div>
    ${solo ? '' : `<div class="panel col" style="text-align:center">
      <div class="lbl">Room code</div>
      <div class="code-big">${esc(v.code)}</div>
      <div class="qr">${url ? qrSvg(url) : ''}</div>
      <div class="row" style="justify-content:center;flex-wrap:wrap"><button class="btn primary" data-act="shareNative">Share invite</button><button class="btn" data-act="copy">Copy link</button></div>
      <p class="muted small">Friends scan the code or open the link. You can switch apps to share, and everyone reconnects when you come back.</p>
    </div>`}
  </div>`;
}

// ---------- game ----------
function renderGame(v) {
  const g = v.game;
  if (!g) return;
  if (!$app.querySelector('.screen.game')) {
    $app.innerHTML = header() + `<div class="screen game"><div class="gtop" id="gTop"></div><div id="gCard"></div><div id="gStage" class="stage"></div><div id="gBoard"></div></div>`;
    S.stageKey = null;
  }
  // timer
  const timed = !['over'].includes(g.phase);
  S.deadline = Date.now() + g.left;
  S.dur = g.dur || 1;
  const cat = CATS[g.cat];
  const label = { word: 'Secret word', clue: `Round ${g.round} of ${g.rounds}`, rate: `Round ${g.round} of ${g.rounds}`, silence: `Round ${g.round} of ${g.rounds}`, chart: `Round ${g.round} results`, vote: 'Final vote', tieclue: 'Tie breaker', revote: 'Revote', drum: 'The verdict', flip: 'The verdict', steal: 'Last chance', stolen: 'Last chance' }[g.phase] || '';
  setHtml('gTop', `<span class="chip">${esc(label)}</span><span class="chip cat">${cat.icon} ${esc(cat.name)}</span><span class="grow"></span>
    ${timed ? `<span class="timer"><span class="tbar"><i></i></span><b data-left></b></span>` : ''}`);
  const tkey = g.gid + g.phase + g.turn + g.round + g.clues.length;
  if (S.timerKey !== tkey) { S.timerKey = tkey; runTimer(); }

  // secret card
  const mine = g.word;
  const card = mine === undefined ? `<div class="secret watch"><span class="k">Watching</span><b>You're not in this game</b></div>`
    : g.spy ? `<button class="secret spy ${S.hideWord ? 'hid' : ''}" data-act="peek"><span class="k">Your secret</span><b>🕵 Imposter</b><span class="hint">${S.hideWord ? 'Tap to show' : 'Blend in!'}</span></button>`
    : `<button class="secret ${S.hideWord ? 'hid' : ''}" data-act="peek"><span class="k">Your word</span><b class="w">${esc(mine)}</b><span class="hint">${S.hideWord ? 'Tap to show' : 'Tap to hide'}</span></button>`;
  setHtml('gCard', g.phase === 'word' ? '' : card);

  renderStage(v, g);
  renderBoard(v, g);
}

// The stage is built once per phase or turn. Changes within it (who's ready, your rating, your vote,
// the card flip) are patched in place, so entry animations don't replay and nothing flickers.
function stageKeyOf(v, g) {
  const base = g.gid + ':' + g.round + ':' + g.turn + ':';
  switch (g.phase) {
    case 'rate': return base + 'rate:' + g.rating;
    case 'drum': case 'flip': return base + 'verdict:' + g.accused;
    default: return base + g.phase;
  }
}

function renderStage(v, g) {
  const key = stageKeyOf(v, g);
  const phaseKey = g.gid + g.phase + g.turn + g.round;
  if (S.stageKey !== key) {
    S.stageKey = key;
    const el = document.getElementById('gStage');
    const hadFocus = document.activeElement?.id === 'clueIn' || document.activeElement?.id === 'stealIn';
    el.className = 'stage st-' + g.phase;
    el.innerHTML = stageHtml(v, g);
    const inp = document.getElementById('clueIn') || document.getElementById('stealIn');
    if (inp && (hadFocus || matchMedia('(pointer: fine)').matches)) inp.focus({ preventScroll: true });
  }
  patchStage(v, g);
  if (S.soundKey !== phaseKey) { S.soundKey = phaseKey; phaseSound(v, g); }
}

const setText = (el, t) => { if (el && el.textContent !== t) el.textContent = t; };
const setClass = (el, c, on) => { if (el && el.classList.contains(c) !== !!on) el.classList.toggle(c, !!on); };

function patchStage(v, g) {
  const st = document.getElementById('gStage');
  switch (g.phase) {
    case 'word': {
      const r = g.ready.includes(v.you);
      const b = st.querySelector('[data-act=ready]');
      if (b) { if (b.disabled !== r) b.disabled = r; setText(b, r ? 'Waiting for others…' : 'Got it ✓'); }
      st.querySelectorAll('.dots i').forEach((d, i) => setClass(d, 'on', g.ready.includes(g.players[i]?.id)));
      break;
    }
    case 'rate': {
      const c = g.clues[g.rating];
      if (!c) break;
      st.querySelectorAll('.sbtn').forEach((b) => {
        const n = +b.dataset.v;
        setClass(b, 'on', c.mine === n);
        setClass(b, 'lit', c.mine !== undefined && n > 0 && n <= c.mine);
      });
      const h = st.querySelector('.ratehint');
      if (h) h.innerHTML = c.mine === undefined ? 'How well does it fit <b>your</b> word?' : `You gave ${c.mine} ★`;
      break;
    }
    case 'vote':
    case 'revote':
      setText(st.querySelector('.votecount'), `${g.voted.length}/${g.players.length} voted`);
      st.querySelectorAll('.suspect-card').forEach((b) => setClass(b, 'picked', b.dataset.id === g.myVote));
      break;
    case 'drum':
    case 'flip': {
      const card = st.querySelector('.flipcard');
      if (!card || g.phase !== 'flip' || card.classList.contains('flipped')) break;
      const back = card.querySelector('.back');
      back.innerHTML = `${avatar(v, g.accused, 'lg')}<b>${esc(youOr(v, g.accused))}</b>${g.isImp ? '<span class="stamp big">IMPOSTER</span><em>🕵 Caught!</em>' : '<span class="stamp big ok">INNOCENT</span><em>😇 Wrong person…</em>'}`;
      card.classList.add(g.isImp ? 'imp' : 'inno');
      card.classList.remove('shake');
      void card.offsetWidth; // start the flip from the face-up pose
      card.classList.add('flipped');
      const sub = st.querySelector('.verdict-sub');
      setText(sub, g.isImp ? 'One last chance: can they guess the real word?' : 'The real imposter gets away!');
      sub?.classList.add('show');
      break;
    }
  }
}

function phaseSound(v, g) {
  if (g.phase === 'clue' || g.phase === 'tieclue') { if (g.author === v.you) { sfx.turn(); try { navigator.vibrate?.(60); } catch {} } }
  else if (g.phase === 'rate') sfx.send();
  else if (g.phase === 'silence') sfx.silence();
  else if (g.phase === 'chart') sfx.chart();
  else if (g.phase === 'drum') sfx.drumroll(3.4);
  else if (g.phase === 'flip') (g.isImp ? sfx.caught() : sfx.innocent());
  else if (g.phase === 'stolen') (g.steal?.ok ? sfx.evil() : sfx.win());
}

function wordsOf(g, id) { return g.clues.filter((c) => c.pid === id); }

function stageHtml(v, g) {
  const me = v.you;
  const playing = g.word !== undefined;
  switch (g.phase) {
    case 'word': {
      const text = g.spy ? "You don't have the word. Listen closely, give clues that sound right, and don't get caught."
        : g.mode === 'none' ? 'One player has no word at all. Give clues that prove you know it, without giving it away.'
        : "One player has a slightly different word, and they don't know it. Maybe it's you! Give clues that fit, but not too obvious.";
      return `<div class="dossier">
        <span class="clip"></span><span class="stamp big">TOP SECRET</span>
        <div class="k">${g.spy ? 'Your role' : 'Your secret word'}</div>
        <div class="bigword">${g.spy ? '🕵 Imposter' : esc(g.word || '')}</div>
        <p>${text}</p>
        ${playing ? `<button class="btn primary" data-act="ready">Got it ✓</button>` : ''}
        <div class="dots">${g.players.map(() => '<i></i>').join('')}</div>
      </div>`;
    }
    case 'clue':
    case 'tieclue': {
      const tie = g.phase === 'tieclue';
      if (g.author === me) {
        return `<form class="clueform" id="clueForm" autocomplete="off">
          <div class="prompt">${tie ? '⚖️ Tie breaker! One more word to clear your name.' : '✍️ Your turn. One word about your secret.'}</div>
          <div class="row"><input class="field typed" id="clueIn" maxlength="20" placeholder="One word…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
          <button class="btn primary" type="submit">Send</button></div>
          <div class="err" id="clueErr"></div>
        </form>`;
      }
      return `<div class="waiting">${avatar(v, g.author, 'lg')}<div><b>${esc(nameOf(v, g.author))}</b> ${tie ? 'gives one more word' : 'is writing'}<span class="pen">✒️</span><span class="dotty"><i></i><i></i><i></i></span></div></div>`;
    }
    case 'rate': {
      const c = g.clues[g.rating];
      const own = c.pid === me;
      const stars = [0, 1, 2, 3, 4, 5].map((n) => `<button class="sbtn" data-act="rate" data-v="${n}" aria-label="${n} stars">${n === 0 ? '0' : '★'}</button>`).join('');
      return `<div class="rate">
        <div class="said">${avatar(v, c.pid)} <span>${esc(youOr(v, c.pid))} said</span></div>
        <div class="clueword">“${esc(c.word)}”</div>
        ${own ? '<p class="muted">The others are rating your word…</p>' : playing ? `<div class="stars">${stars}</div><p class="muted small ratehint"></p>` : ''}
      </div>`;
    }
    case 'silence':
      return `<div class="silence">${avatar(v, g.author, 'lg')}<div class="quiet">🤐 …silence</div><p class="muted">${esc(youOr(v, g.author))} ran out of time. 0 ★ this round.</p></div>`;
    case 'chart':
      return chartHtml(v, g, `After round ${g.round}`) + (S.mode !== 'client' ? `<button class="btn" data-act="skip">${g.round < g.rounds ? 'Next round' : 'Go to the vote'} →</button>` : '');
    case 'vote':
    case 'revote': {
      const rev = g.phase === 'revote';
      const opts = new Set(g.options);
      const pool = rev ? g.tied : g.players.map((p) => p.id);
      const rows = Object.fromEntries(g.chart.map((r) => [r.id, r]));
      const max = Math.max(1, ...g.chart.map((r) => r.avg || 0));
      return `<div class="votehead"><b>${rev ? "It's still close. Vote again!" : "Who's the odd one out?"}</b><span class="muted small votecount"></span></div>
        <div class="suspects">${pool.map((id) => {
          const ws = wordsOf(g, id).map((c) => `<span class="wchip ${c.word ? '' : 'mute'} ${c.r === 'tie' ? 'tie' : ''}">${c.word ? esc(c.word) : '🤐'}</span>`).join('');
          const r = rows[id];
          const sus = g.sus.includes(id);
          const can = opts.has(id) && playing;
          return `<button class="suspect-card ${sus ? 'sus' : ''}" data-id="${esc(id)}" ${can ? 'data-act="vote"' : 'disabled'}>
            ${avatar(v, id)}<span class="nm">${esc(youOr(v, id))}</span>
            <span class="ws">${ws}</span>
            <span class="mini"><i style="transform:scaleX(${((r?.avg || 0) / max).toFixed(3)})"></i></span><span class="sv">${starsTxt(r?.avg)} ★${sus ? ' 👀' : ''}</span>
            <span class="stamp">ACCUSED</span></button>`;
        }).join('')}</div>`;
    }
    case 'drum':
    case 'flip': {
      const id = g.accused;
      const n = g.counts?.[id] || 0;
      const flip = g.phase === 'flip';
      return `<div class="verdict">
        <p class="muted">${n} vote${n === 1 ? '' : 's'} for</p>
        <div class="flipcard ${flip ? '' : 'shake'}">
          <div class="face front">${avatar(v, id, 'lg')}<b>${esc(youOr(v, id))}</b><span class="drum">🥁</span></div>
          <div class="face back"></div>
        </div>
        <p class="verdict-sub"></p>
      </div>`;
    }
    case 'steal':
      if (g.imposter === me) return `<form class="clueform steal" id="stealForm" autocomplete="off">
        <div class="prompt">🎯 You're caught! Guess the <b>real</b> word to steal the win.</div>
        <div class="row"><input class="field typed" id="stealIn" maxlength="40" placeholder="The real word is…" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="send">
        <button class="btn primary" type="submit">Guess</button></div></form>`;
      return `<div class="waiting">${avatar(v, g.imposter, 'lg')}<div><b>${esc(nameOf(v, g.imposter))}</b> is trying to guess the real word<span class="dotty"><i></i><i></i><i></i></span></div></div>`;
    case 'stolen': {
      const s = g.steal || {};
      return `<div class="verdict"><div class="guessres ${s.ok ? 'bad' : 'good'}">
        ${s.guess ? `<span class="muted">${esc(youOr(v, g.imposter))} guessed</span><b>“${esc(s.guess)}”</b>` : `<b>⏰ No guess in time</b>`}
        <span class="stamp big ${s.ok ? '' : 'ok'}">${s.ok ? 'CORRECT' : 'WRONG'}</span></div>
        <p class="verdict-sub">${s.ok ? 'The imposter steals the win! 😈' : 'Case closed. The table wins! 🕵'}</p></div>`;
    }
  }
  return '';
}

function chartHtml(v, g, title) {
  const rows = [...g.chart].sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1));
  return `<div class="chart">
    <div class="charthead"><b>Evidence board</b><span class="muted small">${esc(title)} · average ★</span></div>
    ${rows.map((r, i) => {
      const sus = g.sus.includes(r.id);
      return `<div class="crow ${sus ? 'sus' : ''}" style="--d:${i * 0.09}s">${avatar(v, r.id)}<span class="nm">${esc(youOr(v, r.id))}</span>
        <span class="bar"><i style="--s:${((r.avg || 0) / 5).toFixed(3)}"></i></span><span class="sv">${starsTxt(r.avg)}</span>${sus ? '<span class="sustag">Most sus 👀</span>' : ''}</div>`;
    }).join('')}
  </div>`;
}

function renderBoard(v, g) {
  if (['vote', 'revote', 'chart', 'word'].includes(g.phase)) { setHtml('gBoard', ''); return; }
  const order = g.order;
  const html = `<div class="board">${order.map((id, i) => {
    const ws = wordsOf(g, id);
    const now = (g.phase === 'clue' || g.phase === 'tieclue' || g.phase === 'silence') && g.author === id;
    return `<div class="brow ${now ? 'now' : ''}">${avatar(v, id)}<span class="nm">${esc(youOr(v, id))}</span>
      <span class="ws">${ws.map((c) => `<span class="wchip ${c.word ? '' : 'mute'} ${c.r === 'tie' ? 'tie' : ''}">${c.word ? esc(c.word) : '🤐'}${c.avg !== null && c.word && c.r !== 'tie' ? `<small>${c.avg.toFixed(1)}★</small>` : ''}</span>`).join('')}</span></div>`;
  }).join('')}</div>`;
  setHtml('gBoard', html);
}

// ---------- results ----------
function overHtml(v) {
  const g = v.game;
  const st = g.standings;
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const imp = g.players.find((p) => p.id === g.imposter);
  const why = {
    fooled: g.accused === v.you ? 'The table voted you out, but you were innocent!' : `The table voted out ${esc(nameOf(v, g.accused))}, who was innocent.`,
    escaped: 'The vote stayed tied, and the imposter slipped away.',
    stolen: `Caught, but guessed the word: “${esc(g.steal?.guess || '')}”.`,
    caught: 'The table caught the imposter, and the guess was wrong.',
  }[g.result];
  const winner = st.rows[0];
  const sc = (r) => `<span class="pts">${r.total}</span>`;
  const breakdown = (r) => `<div class="parts">${r.parts.map(([w, n]) => `<span>${esc(w)} <b class="${n < 0 ? 'neg' : ''}">${n > 0 ? '+' : ''}${n}</b></span>`).join('')}</div>`;
  const row = (r, i, medal) => `<div class="rrow ${r.imposter ? 'imp' : ''}" style="--d:${0.6 + i * 0.08}s"><span class="medal">${medal}</span>${avatar(v, r.id)}
      <span class="nm">${esc(youOr(v, r.id))}${r.imposter ? ' <span class="tag bad">IMPOSTER</span>' : ''}${breakdown(r)}</span>${sc(r)}</div>`;
  let ranking;
  if (st.imposterWon) {
    const rest = st.rows.slice(1);
    ranking = row(st.rows[0], 0, '👑') + `<div class="lbl rest">Best of the rest</div>` + rest.map((r, i) => row(r, i + 1, MEDALS[i + 1] || `${i + 2}.`)).join('');
  } else {
    ranking = st.rows.map((r, i) => row(r, i, i === 0 ? '👑' : r.imposter ? '🕵' : MEDALS[i] || `${i + 1}.`)).join('');
  }
  const cards = g.titles.map((t, i) => `<div class="tcard" style="--d:${1 + i * 0.12}s"><span class="ti">${t.icon}</span><b>${esc(t.name)}</b><span class="tn">${esc(youOr(v, t.id))}</span><small>${esc(t.why)}</small></div>`).join('');
  return `<div class="screen over">
    <div class="banner ${st.imposterWon ? 'evil' : 'good'}">
      <div class="big">${st.imposterWon ? '😈 The imposter wins!' : '🕵 Case closed!'}</div>
      <p>${why}</p>
      <div class="reveal"><span>The word was <b>${esc(g.real)}</b></span><span>${avatar(v, imp.id)} ${esc(youOr(v, imp.id))} ${g.odd ? `had <b>${esc(g.odd)}</b>` : 'had no word'}</span></div>
    </div>
    <div class="panel col winner-panel">${winnerNameHtml(winner.id === v.you ? 'You' : winner.name)}<span class="muted">${winner.total} points${st.imposterWon ? ' · the imposter' : ''}</span></div>
    <div class="panel col"><h3>Final scores</h3>${ranking}</div>
    ${cards ? `<div class="panel col"><h3>Case awards</h3><div class="tgrid">${cards}</div></div>` : ''}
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
    el.innerHTML = `<div class="modal-bg" data-act="closeModal"><div class="modal panel col" data-stop style="text-align:center">
      <h3>Invite players</h3><div class="code-big">${esc(S.room.code)}</div><div class="qr">${qrSvg(url)}</div>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="shareNative">Share</button><button class="btn" data-act="copy">Copy link</button></div>
      <button class="btn ghost" data-act="closeModal">Close</button></div></div>`;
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
      if (S.mode && S.mode !== 'solo' && S.view?.phase === 'play' && !confirm('Leave this game?')) return;
      leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Odd One Out with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'total': act({ type: 'total', d: +t.dataset.d }); break;
    case 'bots': act({ type: 'bots', d: +t.dataset.d }); break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'removeSeat': e.stopPropagation(); act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'cat': act({ type: 'setting', key: 'cat', value: t.dataset.v }); break;
    case 'opt': act({ type: 'setting', key: t.dataset.key, value: t.dataset.val }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'ready': act({ type: 'ready' }); break;
    case 'skip': act({ type: 'skip' }); break;
    case 'rate': sfx.star(+t.dataset.v); act({ type: 'rate', stars: +t.dataset.v }); break;
    case 'vote': act({ type: 'vote', target: t.dataset.id }); break;
    case 'peek': S.hideWord = !S.hideWord; if (S.view) renderGame(S.view); break;
  }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  const g = S.view?.game;
  if (e.target.id === 'clueForm') {
    const inp = document.getElementById('clueIn');
    const word = inp.value.trim();
    const err = E.clueProblem(word, g?.word, (g?.clues || []).filter((c) => c.word).map((c) => c.word));
    if (err) {
      const el = document.getElementById('clueErr');
      el.textContent = err;
      el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
      inp.focus();
      return;
    }
    sfx.send();
    act({ type: 'clue', word });
  } else if (e.target.id === 'stealForm') {
    const word = document.getElementById('stealIn').value.trim();
    if (!word) return;
    act({ type: 'steal', word });
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
  if (e.target.id === 'clueIn') { sfx.type(); const el = document.getElementById('clueErr'); if (el) el.textContent = ''; }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; renderModal(); }
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
});
window.addEventListener('beforeunload', (e) => {
  if (S.mode === 'host' && S.view?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

(function boot() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const saved = loadSave();
  render();
  if (code && saved && saved.code === code && S.name) joinRoom(code);
})();

// For tests in the browser.
window.__odd = { S, E };
