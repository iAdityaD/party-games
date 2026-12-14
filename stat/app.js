import * as E from './engine.js';
import { DECKS, DECK_ORDER, tierName, applyCards, deckSig, fmtStat, isLow } from './decks.js';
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
  <li>The host picks a deck: <b>Heroes &amp; Villains</b>, <b>Mythology</b> or <b>Film Stars</b>. Heroes and Mythology hold the 70 most famous characters each, and Film Stars 200+ stars, in five tiers from the top (S class, Vajra or Legendary) down to the bottom (D class, Loha or Bronze).</li>
  <li><b>Six stats, each on its own scale</b>, like Ben 10 cards. Heroes: Rank, Power (100 to 9,999), Damage in tonnes per hit, Speed in km/h, Brains out of 10 and Weight in kg, plus a Special move. Mythology: Rank, Shakti, Victories, Astras, Wisdom out of 10 and Age in years. Film Stars keep their five real-life facts.</li>
  <li>On a stat marked <b>⬇</b> the <b>lowest number wins</b>: Rank #1 beats Rank #40, and on Weight the lightest card wins. On every other stat the highest number wins.</li>
  <li>Every game draws a fresh <b>36-card pack</b> with a fixed share from each tier, and deals it evenly: everyone gets the same number of cards and a similar mix (with 5, 7 or 8 players the few cards that don't split evenly start in the middle pile, and the <b>first player to win a round</b> takes them).</li>
  <li>Played like real trump cards: your hand is shuffled once, and every round everyone plays the <b>top card</b> of their pile. You only see your own card.</li>
  <li>The <b>winner calls the next stat</b>. The first caller is picked at random. If time runs out, the game calls the caller's strongest stat.</li>
  <li>Won cards go to the <b>bottom</b> of the winner's pile, so they come round again.</li>
  <li>Every card played turns <b>face up</b> in the middle, and the winner takes them all plus the middle pile.</li>
  <li>🔄 <b>Ulta</b>: once per game, on your turn, switch on Ulta before you pick. The call flips for that round, so the <b>lowest</b> number wins (or the highest on a ⬇ stat). Use it when your card is weak: its worst stat becomes a winner.</li>
  <li>🗡️ <b>Giant Killer</b>: Ant-Man (Heroes) and Vamana (Mythology) beat any top-tier card on the table, whatever stat is called. Against everyone else they play as normal.</li>
  <li>A <b>tie</b> sends the cards to the middle pile and the <b>same player calls again</b>; the next winner takes the middle pile too. A <b>top-tier</b> card wins any tie it is part of.</li>
  <li>Every card has a strong stat and a weak one, so even a top card can lose. Run out of cards and you're out.</li>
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
  ulta: null, // 'gid:round' when you switched Ulta on for your pick this round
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
    ulta: g.ulta || {},
    prev: g.last ? { winner: g.last.winner, tie: g.last.tie } : null,
    inGame,
    // Your own top card only: nobody sees anyone else's card until the reveal.
    mine: inGame && g.phase === 'pick' && g.top[cid] !== undefined ? g.top[cid] : null,
  };
  if ((g.phase === 'reveal' || g.phase === 'over') && g.last) {
    const L = g.last;
    gv.last = { round: L.round, stat: L.stat, chooser: L.chooser, cards: L.cards, vals: L.vals, winner: L.winner, tie: L.tie, legend: L.legend, gained: L.gained, bonus: L.bonus, outNow: L.outNow, leaders: L.leaders, auto: !!L.auto, rescue: !!L.rescue, next: L.next, low: !!L.low, ulta: !!L.ulta, giant: L.giant || null };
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
const fmt = fmtStat;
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
    const lo = isLow(deck, s) ? '<i class="lo" title="Lowest wins">⬇</i>' : '';
    const inner = `<span class="sl">${esc(label)}${lo}${tag}</span><b>${esc(fmt(deck, s, c.s[s]))}</b>`;
    return opts.pick ? `<button class="st ${on ? 'on' : ''}" data-act="pick" data-s="${s}">${inner}</button>` : `<div class="st ${on ? 'on' : ''}">${inner}</div>`;
  }).join('');
  const sub = deck === 'stars' ? `${esc(c.c)} cinema` : esc(String(c.f).split(':')[0]);
  const gkLine = [c.sp ? `⚡ Special: ${esc(c.sp)}` : '', c.gk ? `🗡️ Giant Killer: beats any ${esc(d.tiers[0])} card` : ''].filter(Boolean).join(' · ');
  const feat = deck === 'stars' ? `Biggest film: ${esc(c.f)}${c.k === 'draft' ? ' (figures being checked)' : ''}`
    : gkLine || (deck === 'myth' ? esc(String(c.f).split(': ').slice(1).join(': ')) : '');
  return `<div class="card th-${themeOf(deck)} t${c.r} lk-${d.looks[c.r]} ${opts.size || 'md'} ${opts.pick ? 'picking' : ''} ${opts.ulta ? 'ulta' : ''} ${c.gk ? 'gk' : ''}" data-card="${idx}">
    <div class="cf">
      <div class="ctop"><span class="cn">${esc(c.n)}</span><span class="rb">${esc(d.tiers[c.r])}</span></div>
      <div class="art"><span class="ic">${c.i}</span><span class="sub">${sub}</span>${c.gk ? '<span class="gkb" title="Giant Killer">🗡️ Giant Killer</span>' : ''}</div>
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
    <span class="mv"><small>${esc(DECKS[deck].stats[stat])}</small><b>${esc(fmt(deck, stat, c.s[stat]))}</b></span>${c.gk ? '<span class="gkm" title="Giant Killer">🗡️</span>' : ''}</div></div>`;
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
      <p class="muted">Real trump cards: play your top card, call its best stat, and win every card on the table. Six stats on their own scales, like Ben 10 cards, and one Ulta a game to flip the call.</p>
    </div>
    <div class="panel col" data-mode="online solo">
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
      <div class="panel col" data-mode="solo">
        <h3>Play with bots</h3>
        <p class="muted" style="margin:0">A game on this phone against bots.</p>
        <div><div class="lbl">Players</div><div class="seg">${[2, 3, 4, 5, 6, 7, 8].map((k) => `<button class="${k === S.soloTotal ? 'on' : ''}" data-act="soloTotal" data-v="${k}">${k}</button>`).join('')}</div>
        <p class="muted small" style="margin-top:6px">You + ${S.soloTotal - 1} bot${S.soloTotal > 2 ? 's' : ''}</p></div>
        <button class="btn violet" data-act="solo">Play with bots</button>
      </div>
      <div class="panel col" data-mode="online">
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
  // Seats are small chips in one row that scrolls sideways when there are many players.
  const seatTile = (s) => `<div class="schip ${s.bot ? 'botseat' : ''} ${s.id === v.you ? 'mine' : ''}">${avatar(v, s.id)}
      <span class="nm">${esc(s.id === v.you ? 'You' : s.name)}</span>
      <span class="tags">${s.id === v.hostId && !solo ? '<span class="tag host">HOST</span>' : ''}${s.bot ? '<span class="tag">BOT</span>' : ''}${!s.online ? '<span class="tag off">AWAY</span>' : ''}</span>
      ${isHost && s.id !== v.you ? `<button class="sx" data-act="removeSeat" data-id="${esc(s.id)}" aria-label="${s.bot ? 'Open this seat' : 'Remove ' + esc(s.name)}" title="${s.bot ? 'Open this seat' : 'Remove player'}">✕</button>` : ''}</div>`;
  const seats = v.seats.map(seatTile).join('') + Array.from({ length: open }, () => `<div class="schip openseat" ${isHost ? 'data-act="addBot" role="button" aria-label="Add a bot"' : ''}><span class="emptyk">?</span>
      <span class="nm muted">Open</span><span class="tags">${isHost ? '<span class="tag">+ BOT</span>' : '<span class="tag">WAITING</span>'}</span></div>`).join('');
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
      <div class="seatrow">${seats}</div>
      <div><div class="lbl">Deck</div><div class="decks">${DECK_ORDER.map((k) => deckTile(k, st.deck === k, isHost ? `data-act="opt" data-key="deck" data-val="${k}"` : 'disabled')).join('')}</div></div>
      <div><div class="lbl">This game's deck</div><p class="muted small" style="margin:0 0 6px">${plan.size} cards drawn from ${dk.cards.length} for ${Math.max(E.MIN_PLAYERS, n)} players${plan.extra ? `, ${plan.extra} left over for the first winner` : ''}</p>${splitHtml}</div>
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
// The game screen is a fixed skeleton that fits the screen: a top line, a round table with every
// player seated around it, one line for the round result, and your card. Every area keeps its size
// for the whole game, and only the content inside each box changes, so nothing moves or scrolls.
const SEAT_W = 28, SEAT_H = 24; // half the size of a seat: seats sit on the rim of the table

/** Where each player sits: you at the bottom, then everyone else clockwise in turn order. */
function seatAngles(v, g) {
  const ids = g.players.map((p) => p.id);
  const n = ids.length;
  const me = Math.max(0, ids.indexOf(v.you));
  const out = {};
  ids.forEach((id, i) => { out[id] = 90 + (((i - me + n) % n) * 360) / n; });
  return out;
}

function gameSkeleton(v, g) {
  const ang = seatAngles(v, g);
  S.ang = ang;
  // Everyone in one row, in seat order starting with you.
  const me = Math.max(0, g.players.findIndex((p) => p.id === v.you));
  const order = g.players.slice(me).concat(g.players.slice(0, me));
  const seats = order.map((p) => `<div class="tseat" id="seat-${esc(p.id)}" data-id="${esc(p.id)}"></div>`).join('');
  $app.innerHTML = header() + `<div class="screen game g2" data-skel="${esc(g.gid)}">
    <div class="gtop" id="gTop"><div class="tcall" id="tCall"></div><span class="tinfo" id="tInfo"></span><span class="timer off"><span class="tbar"><i></i></span><b data-left></b></span></div>
    <div class="players" id="gPlayers">${seats}<div class="tmid" title="Middle pile" aria-label="Middle pile"><div class="midbox" id="pile-mid"></div><small>Middle</small></div></div>
    <div class="table arena" id="gTable">
      <div class="tcenter" id="tCenter"></div>
      <div class="tdeal" id="tDeal"></div>
    </div>
    <div class="recap" id="gRecap"></div>
    <div class="me" id="gMe"><div class="cardslot"><div class="cardbox" id="meCard"></div></div></div>
  </div>`;
  S.tableKey = null; S.meKey = null; S.ptr = null;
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
  const timer = $app.querySelector('.gtop .timer');
  if (timer) timer.classList.toggle('off', g.phase !== 'pick');
  setHtml('tInfo', `<span>R<b>${Math.max(1, g.round)}</b></span>${g.limit ? `<span>⏱<b data-clock></b></span>` : ''}`);
  const tkey = g.gid + g.phase + g.round;
  if (S.timerKey !== tkey) { S.timerKey = tkey; runTimer(); }

  const phaseKey = g.gid + ':' + g.phase + ':' + g.round;
  const fresh = S.phaseKey !== phaseKey;
  S.phaseKey = phaseKey;
  if (fresh && g.phase === 'reveal') holdCounts(v, g);
  if (fresh && g.phase !== 'reveal') S.hold = null;
  renderSeats(v, g);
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

/** Each seat: a small avatar with the player's card count, their name, and a glow when it's their turn. */
function renderSeats(v, g) {
  const live = g.phase !== 'over';
  const picking = live && g.phase !== 'reveal';
  const L = g.phase === 'reveal' ? g.last : null;
  for (const p of g.players) {
    const el = document.getElementById('seat-' + p.id);
    if (!el) continue;
    const out = isOut(g, p.id);
    const turn = picking && g.chooser === p.id;
    const nx = false; // the winner calls next, so nobody knows who is next
    const won = L && L.winner === p.id && S.revealDone;
    const cls = `tseat${turn ? ' turn' : ''}${nx ? ' next' : ''}${out ? ' out' : ''}${won ? ' won' : ''}${p.id === v.you ? ' me' : ''}`;
    if (el.className !== cls) el.className = cls;
    const n = countOf(g, p.id);
    const tag = out ? '<i class="stag">Out</i>' : turn ? '<i class="stag on">Calls</i>' : nx ? '<i class="stag">Next</i>' : '';
    const ul = '';
    setHtml(el.id, `<div class="sav" id="pile-${esc(p.id)}">${avatar(v, p.id)}<b class="cnt">${g.inGame || p.id !== v.you ? (out ? 0 : n) : ''}</b>${tag}${ul}</div>
      <span class="snm">${won ? '👑 ' : ''}${esc(youOr(v, p.id))}</span>`);
  }
}

/** The middle of the table: who is picking, the dealer while dealing, and at a reveal only the cards that matter. */
function renderTable(v, g) {
  setHtml('pile-mid', pileHtml(countOf(g, 'mid'), g.deck));
  let key = g.gid + ':' + g.phase + ':' + g.round;
  if (g.phase !== 'reveal') key += ':' + g.chooser + ':' + ultaArmed(g) + ':' + !!g.ulta?.[v.you];
  if (S.tableKey === key) return;
  S.tableKey = key;
  if (g.phase === 'reveal' && g.last) {
    const L = g.last;
    const way = L.low ? 'lowest wins' : 'highest wins';
    setHtml('tCall', `<div class="statcall ${L.ulta ? 'isulta' : ''}">${L.auto ? '<span>Time up:</span>' : ''}<b>${L.ulta ? '🔄 ' : ''}${esc(DECKS[g.deck].stats[L.stat])}</b><small class="way">${L.ulta ? 'Ulta: ' : ''}${L.low ? '⬇' : '⬆'} ${way}</small></div>`);
    const ids = shownIds(v, g);
    setHtml('tCenter', `<div class="shown" style="--mw:${fitMini(v, g, ids.length)}px">${ids.map((id) => `<div class="rv played" data-id="${esc(id)}"><div class="rvc">${miniHtml(g.deck, L.cards[id], L.stat)}</div><span class="rvn">${esc(youOr(v, id))}</span></div>`).join('')}</div>`);
  } else {
    const ch = g.chooser;
    setHtml('tCall', g.phase === 'deal' ? `<div class="waitcall"><span>Dealing <b>${g.dealt}</b> cards each</span></div>` : '');
    const firstWin = !Object.values(g.wins || {}).some(Boolean) && g.mid > 0;
    setHtml('tCenter', g.phase === 'deal' ? (g.mid ? `<div class="arenamsg gift"><span>🎁 <b>${g.mid} leftover card${g.mid === 1 ? '' : 's'}</b> go${g.mid === 1 ? 'es' : ''} to the middle.</span><small>The first player to win a round takes ${g.mid === 1 ? 'it' : 'them'}.</small></div>` : '')
      : ch === v.you ? `<div class="arenamsg mine">${firstWin ? `<small class="giftline">🎁 First win also takes the ${g.mid} leftover card${g.mid === 1 ? '' : 's'}</small>` : ''}<b>Your call!</b><span>${ultaArmed(g) ? 'Ulta is on: the call flips for this round' : 'Tap the stat you think beats everyone'}</span>${!g.ulta?.[v.you] ? `<button class="ultabtn ${ultaArmed(g) ? 'on' : ''}" data-act="ulta" aria-pressed="${ultaArmed(g)}">🔄 <b>ULTA</b> <span>${ultaArmed(g) ? 'On' : 'Once a game: flip the call'}</span></button>` : ''}</div>`
      : `<div class="arenamsg">${avatar(v, ch)}<span><b>${esc(nameOf(v, ch))}</b> is calling a stat<span class="dotty"><i></i><i></i><i></i></span></span><small>${firstWin ? `🎁 First win also takes the ${g.mid} leftover card${g.mid === 1 ? '' : 's'}` : 'Your top card is below. Get ready!'}</small></div>`);
  }
  setHtml('tDeal', g.phase === 'deal' ? `<div class="dealer" id="dealer">${backHtml(g.deck, 'stackback')}${backHtml(g.deck, 'stackback b2')}${backHtml(g.deck, 'stackback b3')}</div>` : '');
}

/** On the screen the table is an oval, so the pointer aims at where the seat really is, not at its angle on a circle. */
function aimAt(deg) {
  const t = document.getElementById('gTable');
  const r = t ? t.getBoundingClientRect() : null;
  if (!r || r.width < 10) return deg;
  const a = (deg * Math.PI) / 180;
  const out = (Math.atan2((r.height / 2 - SEAT_H) * Math.sin(a), (r.width / 2 - SEAT_W) * Math.cos(a)) * 180) / Math.PI;
  return out + 360 * Math.round((deg - out) / 360);
}

/** The largest size the face-up cards can have in the middle without covering any seat on the rim. */
function fitMini(v, g, k) {
  const t = document.getElementById('gTable');
  const r = t ? t.getBoundingClientRect() : null;
  if (!r || r.width < 10) return 90;
  const rows = k > 4 ? 2 : 1, per = Math.ceil(k / rows);
  return Math.max(40, Math.floor(Math.min(130, (r.width - 16 - (per - 1) * 10) / per, (r.height - 16 - (rows - 1) * 14) / rows / 1.4)));
}

/**
 * The cards shown face up at a reveal: the highest card (every tied card on a tie) and yours.
 * When yours is the highest, only yours. Everyone else's cards stay face down.
 */
function shownIds(v, g) {
  // Like a real game, every card played turns face up: the winner's first, then yours, then the rest.
  const L = g.last;
  const ids = Object.keys(L.cards);
  const rank = (id) => (id === L.winner ? 0 : (L.leaders || []).includes(id) ? 1 : id === v.you ? 2 : 3);
  return ids.sort((a, b) => rank(a) - rank(b));
}

function renderMe(v, g) {
  const out = isOut(g, v.you);
  const mineIdx = g.phase === 'pick' ? g.mine : g.phase === 'reveal' && g.last ? g.last.cards[v.you] : null;
  const canPick = g.phase === 'pick' && g.chooser === v.you && g.mine !== null;
  const canUlta = canPick && !g.ulta?.[v.you];
  const armed = canUlta && ultaArmed(g);
  const key = [g.gid, g.phase, g.round, mineIdx, canPick, out, g.inGame, canUlta, armed].join(':');
  if (S.meKey === key) return;
  S.meKey = key;
  const hold = (b, s) => `<div class="watching"><b>${b}</b><span class="muted">${s}</span></div>`;
  let card;
  if (!g.inGame) card = hold("You're watching", 'This game started before you joined.');
  else if (out) card = hold("You're out of cards", 'Stay and watch who takes the crown.');
  else if (g.phase === 'deal') card = hold('Dealing…', `${g.dealt} cards each`);
  else if (g.phase === 'reveal' && mineIdx !== undefined && mineIdx !== null) card = `<div class="mycard dim-ok">${cardHtml(g.deck, mineIdx, { size: 'lg', stat: g.last.stat })}</div>`;
  else if (mineIdx !== null && mineIdx !== undefined) {
    // Your hand: the rest of your pile face down behind the card, held by two thumbs.
    const behind = Math.min(3, Math.max(0, (g.counts[v.you] || 1) - 1));
    const stack = Array.from({ length: behind }, (_, k) => `<i style="--k:${behind - k}"></i>`).join('');
    card = `<div class="hand th-${themeOf(g.deck)}"><div class="handstack">${stack}</div>
      <div class="mycard ${canPick ? 'yours' : ''}">${cardHtml(g.deck, mineIdx, { size: 'lg', pick: canPick, ulta: armed })}</div>
      <i class="thumb l" aria-hidden="true"></i><i class="thumb r" aria-hidden="true"></i></div>`;
  }
  else card = hold('Waiting…', '');
  setHtml('meCard', card);
  // A new round: the top card of your pile turns over. Only transforms and opacity, so it stays smooth.
  const flipKey = g.gid + ':' + g.round;
  if (g.phase === 'pick' && mineIdx !== null && mineIdx !== undefined && S.meAnim !== flipKey) {
    S.meAnim = flipKey;
    const box = $app.querySelector('#meCard .hand');
    const c = box?.querySelector('.mycard .card');
    if (c && !reduced()) {
      const back = document.createElement('div');
      back.className = 'flipback';
      back.innerHTML = backHtml(g.deck, 'big');
      box.querySelector('.mycard').appendChild(back);
      back.animate([{ transform: 'perspective(900px) translateY(10px) rotateY(0deg)' }, { transform: 'perspective(900px) translateY(4px) rotateY(90deg)' }],
        { duration: 210, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' }).onfinish = () => back.remove();
      c.animate([{ transform: 'perspective(900px) translateY(4px) rotateY(-90deg)' }, { transform: 'perspective(900px) rotateY(0deg)' }],
        { duration: 260, delay: 210, easing: 'cubic-bezier(.2,.8,.3,1.15)', fill: 'backwards' });
      sfx.flip(1);
    }
  }
}

/** Between rounds the result line shows whose turn it is and who goes next, so it never collapses. */
function idleRecap(v, g) {
  const ch = g.chooser;
  const L = g.prev;
  const why = !L ? 'calls first' : L.tie && !L.winner ? 'calls again after the tie' : L.winner === ch ? 'won, so calls next' : 'calls next';
  setHtml('gRecap', `<div class="note idle"><span class="turnline">${avatar(v, ch)}<b>${esc(youOr(v, ch))}</b><span class="muted">${why}</span></span></div>`);
}

/** A soft glow on the seat whose turn it is (transform and opacity only). */
function turnPulse() {
  if (reduced()) return;
  for (const el of $app.querySelectorAll('.tseat.turn .sav')) {
    el.animate([{ transform: 'scale(.9)', opacity: 0.4 }, { transform: 'scale(1.12)', opacity: 1, offset: 0.6 }, { transform: 'none', opacity: 1 }], { duration: 520, easing: 'cubic-bezier(.2,.9,.3,1.2)' });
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
const move = (from, to, scale = 1, rot = 0) => `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(${scale}) rotate(${rot}deg)`;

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
        { transform: move(from, to, 0.5, (k % 5) * 9 - 18), opacity: 1 },
      ], { duration: 420, delay: k * 40, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'backwards' });
      a.onfinish = () => f.remove();
    }
  }, 1050);
}

/**
 * A reveal: everyone who played tosses a card face down into the middle. Only the highest card and
 * yours turn face up. Then every card of the round flies to the winner's seat (to the middle pile on a tie).
 */
function animateReveal(v, g) {
  const L = g.last;
  const center = document.getElementById('tCenter');
  if (!center || !L) return;
  S.revealDone = false;
  const played = Object.keys(L.cards);
  const shown = [...center.querySelectorAll('.rv.played')];
  const rm = reduced();
  const c0 = rectOf(center);
  // 1. Toss: a card back flies from each seat that played into the middle of the table.
  if (!rm) {
    played.forEach((id, i) => {
      const seat = document.getElementById('pile-' + id);
      if (!seat) return;
      const from = rectOf(seat);
      const f = flyer(backHtml(g.deck, 'fly'), from);
      f.animate([
        { transform: 'translate(-50%,-50%) scale(.45)', opacity: 1 },
        { transform: move(from, c0, 0.7, i * 11 - 16), opacity: 1, offset: 0.8 },
        { transform: move(from, c0, 0.7, i * 11 - 16), opacity: 0 },
      ], { duration: 420, delay: i * 45, easing: 'cubic-bezier(.3,.7,.2,1)', fill: 'forwards' }).onfinish = () => f.remove();
    });
  }
  const t1 = rm ? 0 : 380 + played.length * 45;
  // 2. Flip: the shown cards turn face up.
  sfx.flip(shown.length);
  shown.forEach((el, i) => {
    const c = el.querySelector('.mini');
    if (rm) c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, delay: i * 80, fill: 'backwards' });
    else c.animate([{ transform: 'perspective(600px) rotateY(180deg) scale(.8)', opacity: 0 }, { transform: 'perspective(600px) rotateY(90deg) scale(.9)', opacity: 1, offset: 0.5 }, { transform: 'perspective(600px) rotateY(0) scale(1)', opacity: 1 }],
      { duration: 520, delay: t1 + i * 120, easing: 'cubic-bezier(.3,.7,.3,1)', fill: 'backwards' });
  });
  // 3. Compare: the winning card rises, yours dims if it lost.
  const t2 = t1 + 120 * shown.length + 600;
  setTimeout(() => {
    S.revealDone = true;
    shown.forEach((el) => {
      const id = el.dataset.id;
      const win = id === L.winner;
      el.classList.add(win ? 'won' : L.tie && (L.leaders || []).includes(id) ? 'tied' : 'lost');
      const c = el.querySelector('.mini');
      if (win) { if (!rm) c.animate([{ transform: 'none' }, { transform: 'translateY(-6px) scale(1.1)' }], { duration: 320, easing: 'cubic-bezier(.2,.9,.3,1.3)', fill: 'forwards' }); burst(el, g.deck, L.legend, L.giant ? 'GIANT KILLER!' : L.ulta ? 'ULTA!' : ''); }
      else c.animate([{ opacity: 1 }, { opacity: L.tie ? 0.85 : 0.45 }], { duration: 300, fill: 'forwards' });
    });
    if (S.view?.game) renderSeats(S.view, S.view.game);
    resultNotice(v, g);
  }, t2);
  // 4. Capture: every card of the round flies to the winner's seat, or to the middle pile on a tie.
  setTimeout(() => {
    const target = document.getElementById(L.winner ? 'pile-' + L.winner : 'pile-mid');
    const done = () => {
      S.hold = null; S.meKey = null;
      const vg = S.view?.game;
      if (vg) { renderSeats(S.view, vg); renderMe(S.view, vg); setHtml('pile-mid', pileHtml(vg.mid, vg.deck)); }
    };
    if (!target || rm) { shown.forEach((el) => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' })); setTimeout(done, 320); return; }
    const to = rectOf(target);
    let last = null;
    shown.forEach((el, i) => {
      const c = el.querySelector('.mini');
      const from = rectOf(c);
      const f = flyer(c.outerHTML, from);
      c.style.opacity = '0';
      last = f.animate([
        { transform: `translate(-50%,-50%) scale(${L.winner === el.dataset.id ? 1.1 : 1})` },
        { transform: move(from, to, 0.3, i * 7 - 10), opacity: 0.2 },
      ], { duration: 620, delay: i * 70, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' });
      last.onfinish = () => f.remove();
    });
    // The face-down cards nobody needed to see go the same way, still face down.
    const hidden = Math.min(played.length - shown.length, 7);
    for (let k = 0; k < hidden; k++) {
      const f = flyer(backHtml(g.deck, 'fly'), c0);
      f.animate([{ transform: `translate(-50%,-50%) scale(.6) rotate(${k * 13 - 20}deg)`, opacity: 0 }, { transform: `translate(-50%,-50%) scale(.6) rotate(${k * 13 - 20}deg)`, opacity: 1, offset: 0.15 },
        { transform: move(c0, to, 0.35, k * 9), opacity: 0.25 }], { duration: 640, delay: 120 + k * 60, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).onfinish = () => f.remove();
    }
    if (L.winner && L.bonus.length) {
      const mp = document.getElementById('pile-mid');
      if (mp) {
        const from = rectOf(mp);
        for (let k = 0; k < Math.min(L.bonus.length, 6); k++) {
          const f = flyer(backHtml(g.deck, 'fly'), from);
          f.animate([{ transform: 'translate(-50%,-50%) scale(.5)' }, { transform: move(from, to, 0.35), opacity: 0.3 }],
            { duration: 600, delay: 200 + k * 60, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' }).onfinish = () => f.remove();
        }
        if (S.hold) S.hold.mid = 0;
        setHtml('pile-mid', pileHtml(0, g.deck));
      }
    }
    if (last) last.finished.then(done, done); else done();
  }, t2 + 1650);
}

/** The deck's own effect on the winning card: a comic POW, a temple halo or a camera flash. */
function burst(el, deck, legend, shout = '') {
  const th = themeOf(deck);
  const b = document.createElement('div');
  b.className = 'burst bu-' + th + (legend ? ' legend' : '') + (shout ? ' shout' : '');
  if (shout) b.textContent = shout;
  else if (th === 'comic') b.textContent = legend ? 'LEGEND!' : ['POW!', 'BAM!', 'WHAM!', 'KAPOW!'][Math.floor(Math.random() * 4)];
  el.appendChild(b);
  if (reduced()) { b.animate([{ opacity: 0 }, { opacity: 1 }, { opacity: 0 }], { duration: 900 }).onfinish = () => b.remove(); return; }
  const kf = th === 'comic' || shout ? [{ transform: 'translate(-50%,-50%) scale(.2) rotate(-20deg)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.15) rotate(-8deg)', opacity: 1, offset: 0.35 }, { transform: 'translate(-50%,-50%) scale(1) rotate(-8deg)', opacity: 0 }]
    : th === 'temple' ? [{ transform: 'translate(-50%,-50%) scale(.3)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.4 }, { transform: 'translate(-50%,-50%) scale(1.5)', opacity: 0 }]
    : [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 0 }];
  b.animate(kf, { duration: th === 'marquee' && !shout ? 700 : 1100, easing: 'ease-out', fill: 'forwards' }).onfinish = () => b.remove();
}

// Who won what: the winner gets a strip of every card won; everyone else gets one line.
function resultNotice(v, g) {
  const L = g.last;
  const d = DECKS[g.deck];
  const statName = d.stats[L.stat];
  const cardName = (i) => d.cards[i].n;
  if (L.tie && !L.winner) {
    sfx.tie();
    setHtml('gRecap', `<div class="note tie"><span class="ln">${L.ulta ? '🔄 Ulta, but it\'s a tie' : '🤝 Tie'} on <b>${esc(statName)}</b>! ${Object.keys(L.cards).length} cards go to the middle, and the next winner takes them all.</span></div>`);
    return;
  }
  const w = L.winner;
  const wc = L.cards[w];
  const lead = L.rescue ? `Everyone ran out on a tie, so ${esc(youOr(v, w))} ${w === v.you ? 'take' : 'takes'} the middle pile.`
    : L.giant ? `🗡️ Giant Killer! ${esc(cardName(wc))} topples ${L.giant.map((id) => esc(cardName(L.cards[id]))).join(' and ')}.`
    : L.legend ? `${esc(tierName(g.deck, d.cards[wc].r))} ${esc(cardName(wc))} wins the tie!`
    : L.ulta ? `🔄 Ulta! The ${L.low ? 'lowest' : 'highest'} ${esc(statName)} wins.` : '';
  if (L.legend) sfx.legend();
  if (w === v.you) {
    sfx.gain();
    const won = L.gained.filter((i) => i !== wc).map((i) => `<span class="rc lk-${d.looks[d.cards[i].r]}">${d.cards[i].i} ${esc(cardName(i))} <b>${esc(fmt(g.deck, L.stat, d.cards[i].s[L.stat]))}</b></span>`);
    const bonus = L.bonus.map((i) => `<span class="rc bonus lk-${d.looks[d.cards[i].r]}">${d.cards[i].i} ${esc(cardName(i))} <em>Bonus${d.cards[i].r < 2 ? ' · ' + esc(d.tiers[d.cards[i].r]) : ''}</em></span>`);
    const n = L.gained.length - 1 + L.bonus.length;
    setHtml('gRecap', `<div class="note mine"><span class="ln">${lead ? lead + ' ' : ''}🎉 You won <b>${n} card${n === 1 ? '' : 's'}</b> with ${esc(statName)} ${esc(fmt(g.deck, L.stat, d.cards[wc].s[L.stat]))}</span><div class="strip">${won.join('')}${bonus.join('')}</div></div>`);
  } else {
    const n = L.gained.length + L.bonus.length;
    const lostMine = L.cards[v.you] !== undefined;
    if (lostMine) sfx.lose();
    const line = lostMine ? `Your ${esc(cardName(L.cards[v.you]))} went to ${esc(nameOf(v, w))}.` : '';
    setHtml('gRecap', `<div class="note"><span class="ln">${lead ? lead + ' ' : ''}${line} ${esc(nameOf(v, w))} won ${n} cards with ${esc(cardName(wc))}, ${esc(statName)} ${esc(fmt(g.deck, L.stat, d.cards[wc].s[L.stat]))}.</span></div>`);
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
      .sort((a, b) => d.cards[a].r - d.cards[b].r || (isLow(S.galDeck, 0) ? d.cards[a].s[0] - d.cards[b].s[0] : d.cards[a].n.localeCompare(d.cards[b].n)));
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
      pickStat(g, +t.dataset.s);
      break;
    }
    case 'ulta': toggleUlta(); break;
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'name') { S.name = e.target.value.trim().slice(0, 16); localStorage.setItem(NAME_KEY, S.name); }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && S.modal) { S.modal = null; S.galCard = null; renderModal(); }
  if (e.key === 'Enter' && e.target.id === 'joinCode') joinRoom(e.target.value);
  // Keys 1 to 6 pick a stat on your turn, and U switches Ulta on or off.
  const g = S.view?.game;
  if (/^[1-6]$/.test(e.key) && +e.key <= DECKS[g?.deck]?.stats.length && g?.phase === 'pick' && g.chooser === S.myId && !e.target.closest('input')) {
    sfx.pick();
    pickStat(g, +e.key - 1);
  }
  if ((e.key === 'u' || e.key === 'U') && !e.target.closest('input')) toggleUlta();
});
window.addEventListener('beforeunload', (e) => {
  if (S.mode === 'host' && !S.room?.navigating && S.view?.phase === 'play') { e.preventDefault(); e.returnValue = ''; }
});

// ---------- Ulta ----------
/** True when you switched Ulta on for your pick this round. */
const ultaArmed = (g) => !!g && S.ulta === g.gid + ':' + g.round && !g.ulta?.[S.myId];
function toggleUlta() {
  const g = S.view?.game;
  if (!g || g.phase !== 'pick' || g.chooser !== S.myId || g.ulta?.[S.myId]) return;
  S.ulta = ultaArmed(g) ? null : g.gid + ':' + g.round;
  sfx.pick();
  S.meKey = null; S.tableKey = null;
  renderMe(S.view, g); renderTable(S.view, g);
}
function pickStat(g, stat) {
  const a = { type: 'pick', stat, round: g.round };
  if (ultaArmed(g)) a.ulta = true;
  S.ulta = null;
  act(a);
}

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
