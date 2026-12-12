import * as E from './engine.js';
import { DECKS, DECK_ORDER, tierName, applyCards, deckSig } from './decks.js';
import { botAction, botDelay } from './bots.js';
import { sfx, muted, setMuted } from './sfx.js';
import { Room, getClientId, normalizeCode, readOnce } from '../shared/net.js';
import { shareLink, copyText, qrSvg, keepAwake } from '../shared/share.js';
import { celebrate, winnerNameHtml } from '../shared/celebrate.js';

const GAME = 'stat';
const SAVE_KEY = 'pg_stat_host';
const NAME_KEY = 'pg_name';
const SETTINGS_KEY = 'pg_stat_settings';
const BOT_NAMES = ['Ruby', 'Max', 'Zara', 'Leo', 'Mia', 'Kabir', 'Noor', 'Arjun', 'Ivy'];
const AV_COLORS = ['#e63946', '#f2b134', '#4ea8de', '#52b788', '#b185db', '#ff8fab', '#5fd3c9', '#c08552'];
const MEDALS = ['🥇', '🥈', '🥉'];
const LEVEL_LABEL = { easy: 'Easy', normal: 'Normal', hard: 'Hard' };

const RULES_HTML = `<ul>
  <li>The host picks a deck: <b>Heroes &amp; Villains</b>, <b>Mythology</b> or <b>Film Stars</b>. Each is a pool of 200+ cards in five tiers, from the top tier (S class, Vajra or Legendary) down to the bottom (D class, Loha or Bronze).</li>
  <li>Every game draws a fresh deck from the pool: about <b>30 cards</b>, set by the number of players, with a fixed share from each tier (4% top tier, 10%, 20%, 28%, and the rest from the bottom tier).</li>
  <li>The deck is dealt tier by tier around the table, so everyone gets the same number of cards and a similar mix.</li>
  <li>Cards come from a list (stat/cards.json plus any cards added in the database), so new cards need no new code.</li>
  <li>Every round, each player's top card is drawn <b>at random</b> from their whole stack, so nobody can guess what comes next. You only see your own card.</li>
  <li>It's <b>turn based</b>: one player picks a stat each round, and the turn moves <b>clockwise</b> to the next player every round, even if the picker won. Anyone out of cards is skipped.</li>
  <li>The picker chooses one stat from their card in <b>15 seconds</b>. If time runs out, the game picks their strongest stat.</li>
  <li>Everyone's card flips. The <b>highest value wins</b> every card on the table plus the middle pile.</li>
  <li>A <b>tie</b> sends the cards to the middle pile for the next winner. A <b>top-tier</b> card wins any tie it is part of.</li>
  <li>Every card has a weak stat, so even a top-tier card can lose. Run out of cards and you're out.</li>
  <li>Hold every card in the game to win. With a time limit, whoever holds the most cards when time runs out wins (a tie goes to whoever won more rounds).</li>
</ul>`;

const $app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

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
  menuDeck: null,
  galDeck: null,
  galCard: null,
  galTier: 'all',
  deadline: 0,
  dur: 1,
  gameDeadline: 0,
  botPlan: new Map(),
  hold: null, // pile counts shown while cards are still flying
};

function toast(text, ms = 2600) {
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
  const d = { ...E.DEFAULTS };
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
    if (s) {
      if (DECKS[s.deck]) d.deck = s.deck;
      if (E.PICK_SECS.includes(+s.pickSec)) d.pickSec = +s.pickSec;
      if (E.LIMITS.includes(+s.limit)) d.limit = +s.limit;
      if (E.LEVELS.includes(s.level)) d.level = s.level;
      if (+s.total >= E.MIN_PLAYERS && +s.total <= E.MAX_PLAYERS) d.total = +s.total;
    }
  } catch {}
  return d;
}
function saveSettings(st) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(st)); } catch {} }
S.menuDeck = loadSettings().deck;
S.galDeck = S.menuDeck;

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
  const inGame = g.players.some((p) => p.id === cid);
  const gv = {
    gid: g.gid, phase: g.phase, left: Math.max(0, g.ends - now), dur: g.dur,
    gameLeft: g.gameEnds ? Math.max(0, g.gameEnds - now) : null,
    round: g.round, deck: g.deck, chooser: g.chooser, limit: g.limit, level: g.level,
    players: g.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot })),
    counts: E.counts(g), mid: g.mid.length, wins: g.wins, dealt: g.dealt, size: g.size, split: g.split, sig: g.sig,
    out: g.out.map((o) => o.id),
    inGame,
    // Your own top card only: nobody sees anyone else's card until the reveal.
    mine: inGame && g.phase === 'pick' && g.top[cid] !== undefined ? g.top[cid] : null,
  };
  if ((g.phase === 'reveal' || g.phase === 'over') && g.last) {
    const L = g.last;
    gv.last = { round: L.round, stat: L.stat, chooser: L.chooser, cards: L.cards, vals: L.vals, winner: L.winner, tie: L.tie, legend: L.legend, gained: L.gained, bonus: L.bonus, outNow: L.outNow, auto: !!L.auto, rescue: !!L.rescue, next: L.next };
  }
  if (g.phase === 'over') { gv.result = g.result; gv.standings = E.standings(g); gv.highlights = E.highlights(g); }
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
      if (a.key === 'deck' && DECKS[a.value]) st.deck = a.value;
      else if (a.key === 'pickSec' && E.PICK_SECS.includes(+a.value)) st.pickSec = +a.value;
      else if (a.key === 'limit' && E.LIMITS.includes(+a.value)) st.limit = +a.value;
      else if (a.key === 'level' && E.LEVELS.includes(a.value)) st.level = a.value;
      else return;
      saveSettings(st);
      return changed();
    }
    case 'start':
    case 'again': {
      if (!isHost) return;
      if (hs.seats.length < E.MIN_PLAYERS) { toast(`You need at least ${E.MIN_PLAYERS} players. Add a bot!`); return; }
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
      const err = E.act(g, cid, a, { now: Date.now() });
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
  return hs.phase === 'lobby' && hs.seats.length < E.MAX_PLAYERS;
}

// Host clock: deal, timers, bots and the end of the game.
setInterval(() => {
  if ((S.mode !== 'host' && S.mode !== 'solo') || !S.hs?.game || S.hs.phase !== 'play') return;
  const g = S.hs.game;
  const now = Date.now();
  let dirty = E.tick(g, { now, online: onlineSet() });
  const bot = S.hs.seats.find((s) => s.bot && s.id === g.chooser);
  if (bot && g.phase === 'pick') {
    const key = g.gid + ':' + g.round;
    let plan = S.botPlan.get(bot.id);
    if (!plan || plan.key !== key) { plan = { key, due: now + botDelay(), done: false }; S.botPlan.set(bot.id, plan); }
    if (!plan.done && now >= plan.due) {
      plan.done = true;
      const a = botAction(g, bot.id);
      if (a && !E.act(g, bot.id, a, { now })) dirty = true;
    }
  }
  if (dirty) { syncPhase(); changed(); }
}, 200);

// ---------- timers on screen (one compositor animation per phase, text 5 times a second) ----------
function runTimer() {
  const bar = document.querySelector('.tbar i');
  if (!bar) return;
  const left = Math.max(0, S.deadline - Date.now());
  const frac = Math.min(1, left / S.dur);
  bar._anim?.cancel();
  bar._anim = bar.animate([{ transform: `scaleX(${frac})` }, { transform: 'scaleX(0)' }], { duration: Math.max(1, left), easing: 'linear', fill: 'forwards' });
}
const mmss = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
let lastTick = 0;
setInterval(() => {
  const left = Math.max(0, S.deadline - Date.now());
  document.querySelectorAll('[data-left]').forEach((el) => { const t = String(Math.ceil(left / 1000)); if (el.textContent !== t) el.textContent = t; });
  const low = left < 5000 && left > 0;
  document.querySelectorAll('.timer').forEach((el) => { if (el._low !== low) { el._low = low; el.classList.toggle('low', low); } });
  const g = S.view?.game;
  if (low && g?.phase === 'pick' && g.chooser === S.myId) { const s = Math.ceil(left / 1000); if (s !== lastTick) { lastTick = s; sfx.tick(); } }
  if (S.gameDeadline) document.querySelectorAll('[data-clock]').forEach((el) => { const t = mmss(Math.max(0, S.gameDeadline - Date.now())); if (el.textContent !== t) el.textContent = t; });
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
  S.hs.settings.deck = S.menuDeck;
  saveSettings(S.hs.settings);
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
    if (state.game) { state.game.ends += shift; state.game.phaseAt += shift; if (state.game.gameEnds) state.game.gameEnds += shift; }
    delete state.clock;
    S.hs = state;
    S.hs.hostId = S.myId;
    S.botPlan.clear();
    if (!o?.resumed) toast('The host left, so you are the host now.', 3500);
    changed();
  },
  onDemote: () => {
    S.mode = 'client';
    S.hs = null;
    localStorage.removeItem(SAVE_KEY);
    toast('Another player took over hosting while you were away. You are back in as a player.', 4000);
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

// ---------- cards ----------
function fmt(deck, s, v) {
  if (deck === 'stars' && s === 2) return '₹' + Number(v).toLocaleString('en-IN') + ' cr';
  if (deck === 'stars' && s === 0) return v + ' yrs';
  return String(v);
}
const themeOf = (deck) => DECKS[deck]?.theme || 'temple';

/**
 * A full card face. opts: pick (stats are buttons), stat (the chosen stat, lit), size ('lg' | 'md' | 'sm').
 * The peak and weak tags come from how each stat ranks against the whole deck.
 */
function cardHtml(deck, idx, opts = {}) {
  const d = DECKS[deck];
  const c = d.cards[idx];
  if (!c) return '';
  const order = E.statOrder(deck, idx);
  const peak = order[0], weak = order[order.length - 1];
  const rows = d.stats.map((label, s) => {
    const on = opts.stat === s;
    const tag = s === peak ? '<i class="tg pk">PEAK</i>' : s === weak ? `<i class="tg wk">${deck === 'myth' ? 'LOW' : 'WEAK'}</i>` : '';
    const inner = `<span class="sl">${esc(label)}${tag}</span><b>${esc(fmt(deck, s, c.s[s]))}</b>`;
    return opts.pick ? `<button class="st ${on ? 'on' : ''}" data-act="pick" data-s="${s}">${inner}</button>` : `<div class="st ${on ? 'on' : ''}">${inner}</div>`;
  }).join('');
  const sub = deck === 'stars' ? `${esc(c.c)} cinema` : esc(String(c.f).split(':')[0]);
  const feat = deck === 'stars' ? `Biggest film: ${esc(c.f)}${c.k === 'draft' ? ' (figures being checked)' : ''}` : deck === 'myth' ? esc(String(c.f).split(': ').slice(1).join(': ')) : '';
  return `<div class="card th-${themeOf(deck)} t${c.r} lk-${d.looks[c.r]} ${opts.size || 'md'} ${opts.pick ? 'picking' : ''}" data-card="${idx}">
    <div class="cf">
      <div class="ctop"><span class="cn">${esc(c.n)}</span><span class="rb">${esc(d.tiers[c.r])}</span></div>
      <div class="art"><span class="ic">${c.i}</span><span class="sub">${sub}</span></div>
      <div class="sts">${rows}</div>
      ${opts.size === 'sm' || !feat ? '' : `<div class="feat">${feat}</div>`}
    </div>
  </div>`;
}
/** A small revealed card on the table: the picture, the name and the value of the chosen stat. */
function miniHtml(deck, idx, stat, extra = '') {
  const c = DECKS[deck].cards[idx];
  return `<div class="mini th-${themeOf(deck)} t${c.r} lk-${DECKS[deck].looks[c.r]} ${extra}" data-card="${idx}">
    <div class="mf"><span class="ic">${c.i}</span><span class="cn">${esc(c.n)}</span>
    <span class="mv"><small>${esc(DECKS[deck].stats[stat])}</small><b>${esc(fmt(deck, stat, c.s[stat]))}</b></span></div></div>`;
}
const backHtml = (deck, extra = '') => `<div class="back th-${themeOf(deck)} ${extra}"><span>${DECKS[deck].icon}</span></div>`;

/** A stack of card backs in a box of fixed size: more cards add layers inside the box, never height. */
function pileHtml(n, deck) {
  const layers = n ? Math.min(6, Math.max(1, Math.ceil(n / 4))) : 0;
  let html = '';
  for (let k = 0; k < layers; k++) html += `<i style="--k:${k}"></i>`;
  return `<div class="pile th-${themeOf(deck)} ${n ? '' : 'empty'}">${html}<span class="ct">${n}</span></div>`;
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
    <span class="title">⚡<span class="tx"> Stat Attack</span></span>
    <span class="grow"></span>
    <span id="status"></span>
    ${invite}
    <button class="btn small iconbtn" data-act="gallery" aria-label="Card gallery">🃏</button>
    <button class="btn small iconbtn" data-act="mute" aria-label="Sound">${muted ? '🔇' : '🔊'}</button>
    <button class="btn small iconbtn" data-act="rules" aria-label="How to play">?</button>
  </header>`;
}

const players = (v) => v.game?.players || v.seats;
const seatIndex = (v, id) => Math.max(0, players(v).findIndex((s) => s.id === id));
const colorOf = (v, id) => AV_COLORS[seatIndex(v, id) % AV_COLORS.length];
const nameOf = (v, id) => players(v).find((s) => s.id === id)?.name || 'Someone';
const youOr = (v, id) => (id === v.you ? 'You' : nameOf(v, id));
function avatar(v, id, cls = '') {
  const p = players(v).find((s) => s.id === id);
  return `<span class="av ${cls}" style="--c:${colorOf(v, id)}">${p?.bot ? '🤖' : esc((p?.name || '?')[0].toUpperCase())}</span>`;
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
  else if (S.mode) screen = 'connecting';
  document.body.dataset.screen = screen;
  const deck = v?.game?.deck || v?.settings?.deck || S.menuDeck;
  document.body.className = 'th-' + themeOf(deck);
  if (screen === 'game') renderGame(v);
  else {
    const key = screen === 'over' ? 'over:' + v.game.gid + ':' + S.mode : screen + JSON.stringify(v || {}) + S.busy + S.joinError + S.soloTotal + S.menuDeck;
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
    const w = v.game.standings[0];
    sfx.win();
    setTimeout(() => celebrate(w.id === v.you ? 'You!' : w.name, { sub: w.id === v.you ? 'You win!' : 'wins!' }), 700);
  }
}

// ---------- menu ----------
function deckTile(k, on, actAttr) {
  const d = DECKS[k];
  const leg = d.cards.filter((c) => c.r === 0).slice(0, 4).map((c) => c.i).join('');
  return `<button class="decktile th-${d.theme} ${on ? 'on' : ''}" ${actAttr} aria-pressed="${on}">
    <span class="dk-ic">${d.icon}</span><span class="dk-tx"><b>${esc(d.name)}</b><small>${esc(d.blurb)}</small><small class="leg">${d.cards.length} cards · ${esc(d.tiers[0])}: ${leg}</small></span></button>`;
}
function menuHtml() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  const fan = [['myth', 'Arjuna'], ['heroes', 'Superman'], ['stars', 'Kamal Haasan']].map(([dk, n]) => [dk, DECKS[dk].cards.findIndex((c) => c.n === n)]);
  return `<div class="screen">
    <div class="hero">
      <div class="fan" aria-hidden="true">${fan.map(([dk, i], k) => `<div class="fc f${k}">${cardHtml(dk, i, { size: 'sm' })}</div>`).join('')}</div>
      <h1>Stat <b>Attack</b></h1>
      <p class="muted">Pick your card's best stat and win every card on the table. Three decks of 200+ cards, a fresh 30-card draw every game, and every card has a weak spot.</p>
    </div>
    <div class="panel col">
      <label class="lbl" for="name">Your name</label>
      <input class="field" id="name" maxlength="16" placeholder="e.g. Sunny" value="${esc(S.name)}" autocomplete="nickname">
    </div>
    ${code ? `<div class="panel col"><h3>You're invited to party <span class="code-inline">${esc(code)}</span></h3>
      <button class="btn primary" data-act="joinInvite" data-code="${esc(code)}" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Joining…' : 'Join game'}</button>
      ${S.joinError ? `<p class="muted" style="margin:0">${esc(S.joinError)}</p>` : ''}</div>` : ''}
    <div class="panel col">
      <div class="lbl">Deck</div>
      <div class="decks">${DECK_ORDER.map((k) => deckTile(k, k === S.menuDeck, `data-act="menuDeck" data-v="${k}"`)).join('')}</div>
      <button class="btn ghost small" data-act="gallery">🃏 See all the cards</button>
    </div>
    <div class="menu-grid">
      <div class="panel col">
        <h3>Play with bots</h3>
        <p class="muted" style="margin:0">A game on this phone against bots.</p>
        <div><div class="lbl">Players</div><div class="seg">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div>
        <p class="muted small" style="margin-top:6px">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</p></div>
        <button class="btn violet" data-act="solo">Play with bots</button>
      </div>
      <div class="panel col">
        <h3>Play in a party</h3>
        <p class="muted" style="margin:0">Start a party, let your friends in, then pick Stat Attack. 2 to 6 players, each on their own phone.</p>
        <button class="btn primary" data-act="create" ${S.busy ? 'disabled' : ''}>${S.busy ? 'Opening…' : 'Start a party'}</button>
        <div class="row"><input class="field" id="joinCode" placeholder="PARTY CODE" maxlength="8" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:.15em;font-weight:800"><button class="btn" data-act="join" ${S.busy ? 'disabled' : ''}>Join</button></div>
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
  const seatTile = (s) => `<div class="seat ${s.bot ? 'botseat' : ''}">${avatar(v, s.id)}
      <span class="nm">${esc(s.name)}${s.id === v.you ? ' <span class="muted">(you)</span>' : ''}</span>
      ${s.id === v.hostId && !solo ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">BOT</span>' : ''}${!s.online ? '<span class="tag off">AWAY</span>' : ''}
      ${isHost && s.id !== v.you ? `<button class="btn small ghost" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat' : 'Remove player'}">${s.bot ? 'Open seat' : '✕'}</button>` : ''}</div>`;
  const seats = v.seats.map(seatTile).join('') + Array.from({ length: open }, () => `<div class="seat openseat" ${isHost ? 'data-act="addBot"' : ''}><span class="emptyk">?</span>
      <span class="nm muted">Waiting for a player…</span>${isHost ? '<button class="btn small" data-act="addBot">+ Bot</button>' : ''}</div>`).join('');
  const stepper = (a, val, min, max, label, sub) => `<div class="row stepper-row"><span class="grow"><b>${label}</b><br><span class="muted small">${sub}</span></span>
      <span class="stepper"><button class="btn small" data-act="${a}" data-d="-1" ${val <= min ? 'disabled' : ''} aria-label="Fewer">−</button><b>${val}</b><button class="btn small" data-act="${a}" data-d="1" ${val >= max ? 'disabled' : ''} aria-label="More">+</button></span></div>`;
  const seg = (key, vals, labels) => `<div class="seg">${vals.map((x, i) => `<button class="${String(st[key]) === String(x) ? 'on' : ''}" ${isHost ? `data-act="opt" data-key="${key}" data-val="${x}"` : 'disabled'}>${labels[i]}</button>`).join('')}</div>`;
  const plan = E.deckPlan(Math.max(E.MIN_PLAYERS, n));
  const dk = DECKS[st.deck] || DECKS[E.DEFAULTS.deck];
  const splitHtml = `<div class="split">${plan.counts.map((c, t) => `<span class="sp lk-${dk.looks[t]}"><b>${c}</b>${esc(dk.tiers[t])}</span>`).join('')}</div>`;
  const startBtn = `<button class="btn primary big" data-act="start" ${n >= E.MIN_PLAYERS ? '' : 'disabled'}>${n < E.MIN_PLAYERS ? `Need ${E.MIN_PLAYERS} players (add a bot)` : `▶ Deal ${plan.perPlayer} cards each`}</button>`;
  return `<div class="screen lobby">
    <div class="panel col">
      ${isHost ? stepper('total', total, Math.max(E.MIN_PLAYERS, humans), E.MAX_PLAYERS, 'Total players', `${humans} joined · ${bots} bot${bots === 1 ? '' : 's'} · ${open} open`)
        + stepper('bots', bots, 0, total - humans, 'Bots', open ? 'Open seats wait for friends to join' : "A friend who joins takes a bot's seat") : `<h3>Players (${n}/${total})</h3>`}
      <div class="col" style="gap:8px">${seats}</div>
      <div><div class="lbl">Deck</div><div class="decks">${DECK_ORDER.map((k) => deckTile(k, st.deck === k, isHost ? `data-act="opt" data-key="deck" data-val="${k}"` : 'disabled')).join('')}</div></div>
      <div><div class="lbl">This game's deck</div><p class="muted small" style="margin:0 0 6px">${plan.size} cards drawn from ${dk.cards.length} for ${Math.max(E.MIN_PLAYERS, n)} players</p>${splitHtml}</div>
      <div><div class="lbl">Time to pick a stat</div>${seg('pickSec', E.PICK_SECS, E.PICK_SECS.map((s) => s + 's'))}</div>
      <div><div class="lbl">Game time limit</div>${seg('limit', E.LIMITS, E.LIMITS.map((m) => (m ? m + ' min' : 'Off')))}
        <p class="muted small" style="margin-top:6px">${st.limit ? 'When time runs out, whoever holds the most cards wins.' : 'Play until one player holds every card. This can take a while!'}</p></div>
      ${bots ? `<div><div class="lbl">Bots</div>${seg('level', E.LEVELS, E.LEVELS.map((l) => LEVEL_LABEL[l]))}</div>` : ''}
      ${isHost ? startBtn : `<p class="muted" style="text-align:center;margin:6px 0">Waiting for the host to start…</p>`}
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
// The game screen is a fixed skeleton: every area keeps its size for the whole game, and only the
// content inside each fixed box changes, so nothing on the screen moves when cards appear or leave.
function gameSkeleton(v, g) {
  const n = g.players.length;
  const others = g.players.filter((p) => p.id !== v.you).length;
  const cn = n <= 4 ? n : Math.ceil(n / 2);
  const oc = others <= 4 ? Math.max(1, others) : Math.ceil(others / 2);
  $app.innerHTML = header() + `<div class="screen game" data-skel="${esc(g.gid)}">
    <div class="gtop" id="gTop"></div>
    <div class="opps" id="gOpps" style="--oc:${oc};--orows:${others > 4 ? 2 : 1}"></div>
    <div class="table" id="gTable">
      <div class="tcall" id="tCall"></div>
      <div class="tseats" id="revealRow" style="--n:${n};--cn:${cn}"></div>
      <div class="tmid"><span class="lbl">Middle</span><div class="midbox" id="pile-mid"></div></div>
      <div class="tdeal" id="tDeal"></div>
    </div>
    <div class="recap" id="gRecap"></div>
    <div class="me" id="gMe"><div class="mystack" id="meStack"></div><div class="cardslot"><div class="cardbox" id="meCard"></div></div></div>
  </div>`;
  S.tableKey = null; S.meKey = null; S.seatKey = null;
}

function renderGame(v) {
  const g = v.game;
  if (!g) return;
  checkCards(g);
  const skel = $app.querySelector('.screen.game');
  if (!skel || skel.dataset.skel !== g.gid) gameSkeleton(v, g);
  S.deadline = Date.now() + g.left;
  S.dur = g.dur || 1;
  S.gameDeadline = g.gameLeft !== null ? Date.now() + g.gameLeft : 0;
  const d = DECKS[g.deck];
  const timed = g.phase === 'pick';
  // The timer is always in place and only hidden between turns, so the top row never changes height.
  setHtml('gTop', `<span class="chip">Round ${Math.max(1, g.round)}</span><span class="chip cat">${d.icon} ${esc(d.short)}</span>
    ${g.limit ? `<span class="chip clock">⏱ <b data-clock></b></span>` : ''}<span class="grow"></span>
    <span class="timer ${timed ? '' : 'off'}"><span class="tbar"><i></i></span><b data-left></b></span>`);
  const tkey = g.gid + g.phase + g.round;
  if (S.timerKey !== tkey) { S.timerKey = tkey; runTimer(); }

  const phaseKey = g.gid + ':' + g.phase + ':' + g.round;
  const fresh = S.phaseKey !== phaseKey;
  S.phaseKey = phaseKey;
  if (fresh && g.phase === 'reveal') holdCounts(v, g);
  if (fresh && g.phase !== 'reveal') S.hold = null;
  renderOpps(v, g);
  renderTable(v, g);
  renderMe(v, g);
  if (fresh) {
    if (g.phase === 'deal') animateDeal(v, g);
    else if (g.phase === 'reveal') animateReveal(v, g);
    else if (g.phase === 'pick') {
      idleRecap(v, g);
      turnPulse();
      if (g.chooser === v.you) { sfx.turn(); try { navigator.vibrate?.(50); } catch {} }
    }
  }
}

// While the cards are still flying, piles show the counts from before the round.
function holdCounts(v, g) {
  const L = g.last;
  if (!L) { S.hold = null; return; }
  const h = { ...g.counts };
  for (const id of Object.keys(L.cards)) h[id] = (h[id] || 0) + 1;
  if (L.winner) h[L.winner] -= L.gained.length + L.bonus.length;
  h.mid = L.winner ? L.bonus.length : g.mid - Object.keys(L.cards).length;
  S.hold = h;
}
const countOf = (g, id) => (S.hold && S.hold[id] !== undefined ? S.hold[id] : id === 'mid' ? g.mid : g.counts[id]);
const isOut = (g, id) => g.out.includes(id) && !(S.hold && S.hold[id] > 0);

/** The player after `id` in seat order (clockwise) who still has cards. */
function nextSeat(g, id) {
  const ids = g.players.map((p) => p.id);
  const i = ids.indexOf(id);
  for (let k = 1; k <= ids.length; k++) { const x = ids[(i + k) % ids.length]; if (!g.out.includes(x)) return x; }
  return id;
}

function renderOpps(v, g) {
  const live = g.phase !== 'over';
  const next = live ? nextSeat(g, g.chooser) : null;
  const html = g.players.filter((p) => p.id !== v.you).map((p) => {
    const n = countOf(g, p.id);
    const out = isOut(g, p.id);
    const turn = live && g.chooser === p.id;
    return `<div class="opp ${out ? 'out' : ''} ${turn ? 'choosing' : ''}" data-id="${esc(p.id)}">
      <div class="ohead">${avatar(v, p.id)}<span class="nm">${esc(p.name)}</span></div>
      <div class="oslot" id="pile-${esc(p.id)}">${pileHtml(out ? 0 : n, g.deck)}${out ? '<span class="outtag">OUT</span>' : ''}</div>
      <span class="otag">${turn ? 'Picking' : next === p.id && !out ? 'Next' : ''}</span>
    </div>`;
  }).join('');
  setHtml('gOpps', html);
}

/** One seat on the table for every player, in seat order, with an arrow showing which way the turn goes. */
function seatHtml(v, g, id, card, stat) {
  const out = isOut(g, id) && card === undefined;
  const live = g.phase !== 'over';
  const turn = live && g.chooser === id && g.phase !== 'reveal';
  const next = live && g.phase !== 'reveal' && nextSeat(g, g.chooser) === id && g.chooser !== id;
  const inner = card !== undefined ? miniHtml(g.deck, card, stat)
    : `<div class="seat">${avatar(v, id)}${out ? '<span class="stag">Out</span>' : turn ? '<span class="stag on">Picking</span>' : next ? '<span class="stag">Next</span>' : ''}</div>`;
  return `<div class="rv ${card !== undefined ? 'played' : ''} ${turn ? 'turn' : ''} ${next ? 'next' : ''} ${out ? 'out' : ''}" data-id="${esc(id)}">
    <div class="rvc">${inner}</div><span class="rvn">${esc(youOr(v, id))}</span></div>`;
}

function renderTable(v, g) {
  const midN = countOf(g, 'mid');
  setHtml('pile-mid', pileHtml(midN, g.deck));
  let key = g.gid + ':' + g.phase + ':' + g.round;
  if (g.phase !== 'reveal') key += ':' + g.chooser + ':' + g.out.join(',');
  if (S.tableKey === key) return;
  S.tableKey = key;
  const ids = g.players.map((p) => p.id);
  if (g.phase === 'reveal' && g.last) {
    const L = g.last;
    setHtml('tCall', `<div class="statcall"><span>${esc(youOr(v, L.chooser))} ${L.auto ? 'ran out of time:' : 'picked'}</span><b>${esc(DECKS[g.deck].stats[L.stat])}</b></div>`);
    setHtml('revealRow', ids.map((id) => seatHtml(v, g, id, L.cards[id], L.stat)).join(''));
  } else {
    const ch = g.chooser;
    setHtml('tCall', g.phase === 'deal' ? `<div class="waitcall"><span>Dealing <b>${g.dealt}</b> cards each</span></div>`
      : `<div class="waitcall">${ch === v.you ? '<b>Your pick!</b><span>Tap a stat on your card</span>' : `<span><b>${esc(nameOf(v, ch))}</b> is picking<span class="dotty"><i></i><i></i><i></i></span></span>`}</div>`);
    setHtml('revealRow', ids.map((id) => seatHtml(v, g, id)).join(''));
  }
  setHtml('tDeal', g.phase === 'deal' ? `<div class="dealer" id="dealer">${backHtml(g.deck, 'stackback')}${backHtml(g.deck, 'stackback b2')}${backHtml(g.deck, 'stackback b3')}</div>` : '');
}

function renderMe(v, g) {
  const n = countOf(g, v.you);
  const out = isOut(g, v.you);
  const mineIdx = g.phase === 'pick' ? g.mine : g.phase === 'reveal' && g.last ? g.last.cards[v.you] : null;
  const canPick = g.phase === 'pick' && g.chooser === v.you && g.mine !== null;
  const live = g.phase !== 'over';
  const turn = live && g.chooser === v.you;
  const next = live && !turn && nextSeat(g, g.chooser) === v.you;
  const wins = g.wins?.[v.you] || 0;
  setHtml('meStack', `<div class="mylbl">${avatar(v, v.you)}<b>You</b></div>
    <div class="myslot" id="pile-${esc(v.you)}">${g.inGame ? pileHtml(out ? 0 : n, g.deck) : ''}</div>
    <small class="muted">${wins} round${wins === 1 ? '' : 's'} won</small>
    <span class="otag">${turn && g.phase !== 'reveal' ? 'Your turn' : next && g.phase !== 'reveal' ? 'Next' : ''}</span>`);
  const key = [g.gid, g.phase, g.round, mineIdx, canPick, out, g.inGame].join(':');
  if (S.meKey === key) return;
  S.meKey = key;
  const hold = (b, s) => `<div class="watching"><b>${b}</b><span class="muted">${s}</span></div>`;
  let card;
  if (!g.inGame) card = hold("You're watching", 'This game started before you joined.');
  else if (out) card = hold("You're out of cards", 'Stay and watch who takes the crown.');
  else if (g.phase === 'deal') card = hold('Dealing…', `${g.dealt} cards each`);
  else if (g.phase === 'reveal' && mineIdx !== undefined && mineIdx !== null) card = `<div class="mycard dim-ok">${cardHtml(g.deck, mineIdx, { size: 'lg', stat: g.last.stat })}</div>`;
  else if (mineIdx !== null && mineIdx !== undefined) card = `<div class="mycard ${canPick ? 'yours' : ''}">${cardHtml(g.deck, mineIdx, { size: 'lg', pick: canPick })}</div>`;
  else card = hold('Waiting…', '');
  setHtml('meCard', card);
  if (canPick) {
    const c = $app.querySelector('.mycard .card');
    if (c && !reduced()) c.animate([{ transform: 'translateY(30px) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
}

/** Between rounds the result box shows whose turn it is and who goes next, so it never collapses. */
function idleRecap(v, g) {
  const ch = g.chooser;
  const nx = nextSeat(g, ch);
  setHtml('gRecap', `<div class="note idle"><span class="turnline">${avatar(v, ch)}<b>${esc(youOr(v, ch))}</b><span class="arrow">➜</span>${avatar(v, nx)}<span>${esc(youOr(v, nx))}</span></span>
    <span class="muted">The turn moves clockwise every round</span></div>`);
}

/** A soft glow on the seat whose turn it is (transform and opacity only). */
function turnPulse() {
  if (reduced()) return;
  for (const el of $app.querySelectorAll('.rv.turn .seat, .opp.choosing')) {
    el.animate([{ transform: 'scale(.9)', opacity: 0.4 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  }
}

// ---------- animations (transform and opacity only, through the Web Animations API) ----------
function rectOf(el) { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; }
function flyer(html, from) {
  const f = document.createElement('div');
  f.className = 'flyer';
  f.innerHTML = html;
  f.style.left = from.x + 'px';
  f.style.top = from.y + 'px';
  document.body.appendChild(f);
  return f;
}

function animateDeal(v, g) {
  const dealer = document.getElementById('dealer');
  if (!dealer) return;
  sfx.riffle();
  if (reduced()) return;
  dealer.querySelectorAll('.stackback').forEach((b, i) => b.animate([
    { transform: 'translateX(0) rotate(0)' }, { transform: `translateX(${i % 2 ? 26 : -26}px) rotate(${i % 2 ? 8 : -8}deg)` }, { transform: 'translateX(0) rotate(0)' },
  ], { duration: 520, iterations: 2, easing: 'ease-in-out' }));
  const from = rectOf(dealer);
  const ids = g.players.map((p) => p.id);
  const total = Math.min(ids.length * g.dealt, 40); // enough flights to read as a deal without flooding the page
  setTimeout(() => {
    sfx.deal(Math.min(total, 24));
    for (let k = 0; k < total; k++) {
      const id = ids[k % ids.length];
      const target = document.getElementById('pile-' + id);
      if (!target) continue;
      const to = rectOf(target);
      const f = flyer(backHtml(g.deck, 'fly'), from);
      const a = f.animate([
        { transform: 'translate(-50%,-50%) rotate(0) scale(1)', opacity: 1 },
        { transform: `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) rotate(${(k % 5) * 9 - 18}deg) scale(.6)`, opacity: 1 },
      ], { duration: 420, delay: k * 40, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' });
      a.onfinish = () => f.remove();
    }
  }, 1050);
}

function animateReveal(v, g) {
  const L = g.last;
  const row = document.getElementById('revealRow');
  if (!row || !L) return;
  const cards = [...row.querySelectorAll('.rv.played')];
  const rm = reduced();
  sfx.flip(cards.length);
  cards.forEach((el, i) => {
    const c = el.querySelector('.mini');
    if (rm) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: i * 80, fill: 'backwards' });
    else c.animate([{ transform: 'perspective(600px) rotateY(180deg) scale(.8)', opacity: 0 }, { transform: 'perspective(600px) rotateY(90deg) scale(.9)', opacity: 1, offset: 0.5 }, { transform: 'perspective(600px) rotateY(0) scale(1)', opacity: 1 }],
      { duration: 520, delay: i * 80, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
  });
  // Compare: the winner rises, the others dim.
  setTimeout(() => {
    cards.forEach((el) => {
      const id = el.dataset.id;
      const win = id === L.winner;
      el.classList.add(win ? 'won' : L.tie && L.leaders?.includes?.(id) ? 'tied' : 'lost');
      const c = el.querySelector('.mini');
      if (win) { if (!rm) c.animate([{ transform: 'none' }, { transform: 'translateY(-14px) scale(1.12)' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.3,1.3)', fill: 'forwards' }); burst(el, g.deck, L.legend); }
      else c.animate([{ opacity: 1 }, { opacity: L.tie ? 0.8 : 0.42 }], { duration: 300, fill: 'forwards' });
    });
    resultNotice(v, g);
  }, 80 * cards.length + 650);
  // Capture: cards fly into the winner's stack, or slide to the middle pile on a tie.
  setTimeout(() => {
    const target = document.getElementById(L.winner ? 'pile-' + L.winner : 'pile-mid');
    const done = () => {
      S.hold = null; S.meKey = null;
      const vg = S.view?.game;
      if (vg) { renderOpps(S.view, vg); renderMe(S.view, vg); if (vg.phase === 'reveal') setHtml('pile-mid', pileHtml(vg.mid, vg.deck)); }
    };
    if (!target || rm) { cards.forEach((el) => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' })); setTimeout(done, 320); return; }
    const to = rectOf(target);
    let last = null;
    cards.forEach((el, i) => {
      const c = el.querySelector('.mini');
      const from = rectOf(c);
      const f = flyer(c.outerHTML, from);
      c.style.opacity = '0';
      last = f.animate([
        { transform: `translate(-50%,-50%) scale(${L.winner === el.dataset.id ? 1.12 : 1})` },
        { transform: `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(.35) rotate(${i * 7 - 10}deg)`, opacity: 0.2 },
      ], { duration: 620, delay: i * 70, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
      last.onfinish = () => f.remove();
    });
    if (L.winner && L.bonus.length) {
      const mp = document.getElementById('pile-mid');
      if (mp) {
        const from = rectOf(mp);
        for (let k = 0; k < Math.min(L.bonus.length, 6); k++) {
          const f = flyer(backHtml(g.deck, 'fly'), from);
          f.animate([{ transform: 'translate(-50%,-50%) scale(.7)' }, { transform: `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(.4)`, opacity: 0.3 }],
            { duration: 600, delay: 200 + k * 60, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).onfinish = () => f.remove();
        }
        S.hold && (S.hold.mid = 0);
        setHtml('pile-mid', pileHtml(0, g.deck));
      }
    }
    if (last) last.finished.then(done, done); else done();
  }, 80 * cards.length + 2300);
}

/** The deck's own effect on the winning card: a comic POW, a temple halo or a camera flash. */
function burst(el, deck, legend) {
  const th = themeOf(deck);
  const b = document.createElement('div');
  b.className = 'burst bu-' + th + (legend ? ' legend' : '');
  if (th === 'comic') b.textContent = legend ? 'LEGEND!' : ['POW!', 'BAM!', 'WHAM!', 'KAPOW!'][Math.floor(Math.random() * 4)];
  el.appendChild(b);
  if (reduced()) { b.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], { duration: 900 }).onfinish = () => b.remove(); return; }
  const kf = th === 'comic' ? [{ transform: 'translate(-50%,-50%) scale(.2) rotate(-20deg)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.15) rotate(-8deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(-50%,-50%) scale(1) rotate(-8deg)', opacity: 0 }]
    : th === 'temple' ? [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.4 }, { transform: 'translate(-50%,-50%) scale(1.5)', opacity: 0 }]
    : [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 0 }];
  b.animate(kf, { duration: th === 'marquee' ? 700 : 1100, easing: 'ease-out', fill: 'forwards' }).onfinish = () => b.remove();
}

// Who won what: the winner gets a strip of every card won; everyone else gets one line.
function resultNotice(v, g) {
  const L = g.last;
  const d = DECKS[g.deck];
  const statName = d.stats[L.stat];
  const cardName = (i) => d.cards[i].n;
  if (L.tie && !L.winner) {
    sfx.tie();
    setHtml('gRecap', `<div class="note tie">🤝 Tie on <b>${esc(statName)}</b>! ${Object.keys(L.cards).length} cards go to the middle pile, and the next winner takes them all.</div>`);
    return;
  }
  const w = L.winner;
  const wc = L.cards[w];
  const lead = L.rescue ? `Everyone ran out on a tie, so ${esc(youOr(v, w))} ${w === v.you ? 'take' : 'takes'} the middle pile.`
    : L.legend ? `${esc(tierName(g.deck, d.cards[wc].r))} ${esc(cardName(wc))} wins the tie!` : '';
  if (L.legend) sfx.legend();
  if (w === v.you) {
    sfx.gain();
    const won = L.gained.filter((i) => i !== wc).map((i) => `<span class="rc lk-${d.looks[d.cards[i].r]}">${d.cards[i].i} ${esc(cardName(i))} <b>${esc(fmt(g.deck, L.stat, d.cards[i].s[L.stat]))}</b></span>`);
    const bonus = L.bonus.map((i) => `<span class="rc bonus lk-${d.looks[d.cards[i].r]}">${d.cards[i].i} ${esc(cardName(i))} <em>Bonus${d.cards[i].r < 2 ? ' · ' + esc(d.tiers[d.cards[i].r]) : ''}</em></span>`);
    const n = L.gained.length - 1 + L.bonus.length;
    setHtml('gRecap', `<div class="note mine">${lead ? `<div>${lead}</div>` : ''}<div>🎉 You won <b>${n} card${n === 1 ? '' : 's'}</b> with ${esc(cardName(wc))}, ${esc(statName)} ${esc(fmt(g.deck, L.stat, d.cards[wc].s[L.stat]))}</div>
      <div class="strip">${won.join('')}${bonus.join('')}</div></div>`);
  } else {
    const n = L.gained.length + L.bonus.length;
    const lostMine = L.cards[v.you] !== undefined;
    if (lostMine) sfx.lose();
    const line = lostMine ? `Your ${esc(cardName(L.cards[v.you]))} went to ${esc(nameOf(v, w))}.` : '';
    setHtml('gRecap', `<div class="note">${lead ? `<div>${lead}</div>` : ''}<div>${line} ${esc(nameOf(v, w))} won ${n} cards with ${esc(cardName(wc))}, ${esc(statName)} ${esc(fmt(g.deck, L.stat, d.cards[wc].s[L.stat]))}.</div></div>`);
  }
  for (const id of L.outNow || []) { if (id === v.you) { sfx.out(); toast("You're out of cards"); } else toast(`${nameOf(v, id)} is out of cards`); }
}

// ---------- results ----------
function overHtml(v) {
  const g = v.game;
  const st = g.standings;
  const isHost = S.mode === 'host' || S.mode === 'solo';
  const winner = st[0];
  const why = g.result === 'time' ? 'Time ran out. Most cards wins.' : `${esc(youOr(v, winner.id))} ${winner.id === v.you ? 'hold' : 'holds'} all ${g.size} cards.`;
  const rows = st.map((r, i) => `<div class="rrow" style="--d:${0.5 + i * 0.08}s"><span class="medal">${i === 0 ? '👑' : MEDALS[i] || `${i + 1}.`}</span>${avatar(v, r.id)}
      <span class="nm">${esc(youOr(v, r.id))}<small class="muted">${r.wins} round${r.wins === 1 ? '' : 's'} won${r.cards ? '' : r.outRound ? ` · out in round ${r.outRound}` : ''}</small></span><span class="pts">${r.cards}<small> cards</small></span></div>`).join('');
  const hl = (g.highlights || []).map((t, i) => `<div class="tcard" style="--d:${1 + i * 0.12}s"><span class="ti">${t.icon}</span><b>${esc(t.name)}</b><span class="tn">${esc(youOr(v, t.id))}</span><small>${esc(t.why)}</small></div>`).join('');
  return `<div class="screen over">
    <div class="banner"><div class="big">${g.result === 'time' ? '⏱ Time!' : '🏆 Clean sweep!'}</div><p>${why}</p></div>
    <div class="panel col winner-panel">${winnerNameHtml(winner.id === v.you ? 'You' : winner.name)}<span class="muted">${winner.cards} cards · ${winner.wins} rounds won</span></div>
    <div class="panel col"><h3>Final standings</h3>${rows}</div>
    ${hl ? `<div class="panel col"><h3>Highlights</h3><div class="tgrid">${hl}</div></div>` : ''}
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
  } else if (S.modal === 'gallery') {
    const k = 'gallery:' + S.galDeck + ':' + S.galTier + ':' + S.galCard;
    if (el.dataset.k === k) return;
    el.dataset.k = k;
    const d = DECKS[S.galDeck];
    const order = d.cards.map((c, i) => i).filter((i) => S.galTier === 'all' || d.cards[i].r === +S.galTier)
      .sort((a, b) => d.cards[a].r - d.cards[b].r || d.cards[a].n.localeCompare(d.cards[b].n));
    const tierSeg = `<div class="seg tierseg"><button class="${S.galTier === 'all' ? 'on' : ''}" data-act="galTier" data-v="all">All ${d.cards.length}</button>${d.tiers.map((nm, t) => `<button class="${String(S.galTier) === String(t) ? 'on' : ''}" data-act="galTier" data-v="${t}">${esc(nm)} ${d.cards.filter((c) => c.r === t).length}</button>`).join('')}</div>`;
    const big = S.galCard !== null ? `<div class="galbig" data-act="galClose">${cardHtml(S.galDeck, S.galCard, { size: 'lg' })}<p class="muted small">Tap to close</p></div>` : '';
    el.innerHTML = `<div class="modal-bg" data-act="closeModal"><div class="modal panel col gallery" data-stop>
      <div class="row"><h3 class="grow">Card gallery</h3><button class="btn small ghost" data-act="closeModal" aria-label="Close">✕</button></div>
      <div class="seg">${DECK_ORDER.map((x) => `<button class="${x === S.galDeck ? 'on' : ''}" data-act="galDeck" data-v="${x}">${DECKS[x].icon} ${esc(DECKS[x].short)}</button>`).join('')}</div>
      ${tierSeg}
      <p class="muted small">${esc(d.note)}</p>
      <div class="galgrid">${order.map((i) => `<button class="galitem" data-act="galCard" data-v="${i}">${cardHtml(S.galDeck, i, { size: 'sm' })}</button>`).join('')}</div>
      ${big}</div></div>`;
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
    case 'menuDeck': S.menuDeck = t.dataset.v; S.galDeck = S.menuDeck; { const st = loadSettings(); st.deck = S.menuDeck; saveSettings(st); } render(); break;
    case 'create': createRoom(); break;
    case 'join': joinRoom(document.getElementById('joinCode').value); break;
    case 'joinInvite': joinRoom(t.dataset.code); break;
    case 'leave':
      if (S.mode && S.mode !== 'solo' && S.view?.phase === 'play' && !confirm('Leave this game?')) return;
      leaveRoom(); break;
    case 'share': S.modal = 'invite'; renderModal(); break;
    case 'shareNative': { const r = await shareLink(S.room.shareUrl(), 'Play Stat Attack with me'); if (r === 'copied') toast('Link copied'); break; }
    case 'copy': toast((await copyText(S.room.shareUrl())) ? 'Link copied' : 'Could not copy'); break;
    case 'closeModal': S.modal = null; S.galCard = null; renderModal(); break;
    case 'rules': S.modal = 'rules'; renderModal(); break;
    case 'gallery': S.modal = 'gallery'; S.galDeck = S.view?.game?.deck || S.view?.settings?.deck || S.menuDeck; S.galCard = null; renderModal(); break;
    case 'galDeck': S.galDeck = t.dataset.v; S.galCard = null; S.galTier = 'all'; renderModal(); break;
    case 'galTier': S.galTier = t.dataset.v; S.galCard = null; renderModal(); break;
    case 'galCard': S.galCard = +t.dataset.v; renderModal(); break;
    case 'galClose': e.stopPropagation(); S.galCard = null; renderModal(); break;
    case 'mute': setMuted(!muted); t.textContent = muted ? '🔇' : '🔊'; break;
    case 'total': act({ type: 'total', d: +t.dataset.d }); break;
    case 'bots': act({ type: 'bots', d: +t.dataset.d }); break;
    case 'addBot': act({ type: 'addBot' }); break;
    case 'removeSeat': e.stopPropagation(); act({ type: 'removeSeat', id: t.dataset.id }); break;
    case 'opt': act({ type: 'setting', key: t.dataset.key, value: t.dataset.val }); break;
    case 'start': act({ type: 'start' }); break;
    case 'again': act({ type: 'again' }); break;
    case 'toLobby': act({ type: 'lobby' }); break;
    case 'pick': {
      const g = S.view?.game;
      if (!g || g.phase !== 'pick' || g.chooser !== S.myId) return;
      t.classList.add('on');
      sfx.pick();
      act({ type: 'pick', stat: +t.dataset.s, round: g.round });
      break;
    }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; S.galCard = null; renderModal(); }
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
  // Keys 1 to 5 pick a stat on your turn.
  const g = S.view?.game;
  if (/^[1-5]$/.test(e.key) && g?.phase === 'pick' && g.chooser === S.myId && !e.target.closest('input')) {
    sfx.pick();
    act({ type: 'pick', stat: +e.key - 1, round: g.round });
  }
});
window.addEventListener('beforeunload', (e) => {
  if (S.mode === 'host' && !S.room?.navigating && S.view?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

// ---------- the card list ----------
// The game ships with stat/cards.json. When it opens it also reads cards/stat in the database, where new
// cards can be added (or bundled ones changed or hidden) without touching the code. If the database can't
// be reached, the bundled list is used.
const CARDS_PATH = 'cards/stat';
function loadDbCards() {
  if (S.cardsLoad) return S.cardsLoad;
  S.cardsLoad = readOnce(CARDS_PATH).then((extra) => {
    if (extra && typeof extra === 'object') {
      const skipped = applyCards(null, extra);
      if (skipped.length) console.warn('[stat] card list entries skipped:', skipped);
      S.cardsFrom = 'db';
      if (!S.view || S.view.phase === 'lobby' || !S.mode) { shown = ''; render(); }
    }
  }).catch((e) => { console.info('[stat] using the bundled card list:', e?.message || e); })
    .finally(() => { S.cardsAt = Date.now(); setTimeout(() => { S.cardsLoad = null; }, 30000); });
  return S.cardsLoad;
}
/** A player's card list must match the host's, or the cards on screen would be wrong. */
function checkCards(g) {
  if (!g?.sig || g.sig === deckSig(g.deck) || S.cardsLoad) return;
  loadDbCards().then(() => {
    if (S.view?.game?.sig && S.view.game.sig !== deckSig(S.view.game.deck)) {
      if (!S.cardsWarned) { S.cardsWarned = true; toast("Your cards don't match the host's. Reload this page to update them."); }
    } else { S.tableKey = null; S.meKey = null; render(); }
  });
}

(function boot() {
  const code = normalizeCode(new URLSearchParams(location.search).get('room'));
  loadDbCards();
  render();
  if (code && S.name) joinRoom(code); // sent here by the party
})();

// For tests in the browser.
window.__stat = { S, E, DECKS };
