// Color Clash: rules engine. Pure functions over plain JSON state, so the
// host can serialize it, hand it off to another device, and resume.

export const COLORS = ['ember', 'tide', 'moss', 'sun'];
export const COLOR_NAMES = { ember: 'Ember', tide: 'Tide', moss: 'Moss', sun: 'Sun', wild: 'Wild' };
export const HAND_SIZE = 7;
export const MAX_PLAYERS = 8;
export const TURN_MS = 30000;
export const CLASH_MS = 5000;

export function makeDeck() {
  const deck = [];
  let n = 0;
  const add = (c, v) => deck.push({ id: 'k' + (n++), c, v });
  for (const c of COLORS) {
    add(c, '0');
    for (let i = 1; i <= 9; i++) { add(c, String(i)); add(c, String(i)); }
    for (const v of ['skip', 'rev', 'd2']) { add(c, v); add(c, v); }
  }
  for (let i = 0; i < 4; i++) { add('wild', 'wild'); add('wild', 'd4'); }
  return deck;
}

export function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const mod = (a, n) => ((a % n) + n) % n;
export const top = (s) => s.discard[s.discard.length - 1];
export const current = (s) => s.players[s.turn];
const idxOf = (s, pid) => s.players.findIndex((p) => p.id === pid);

function log(s, text) {
  s.log.push({ n: ++s.seq, text });
  if (s.log.length > 30) s.log.splice(0, s.log.length - 30);
}

/** players: [{id, name, bot}] */
export function newGame(players, settings = {}, rnd = Math.random) {
  const s = {
    v: 1,
    gid: Math.floor(rnd() * 1e9).toString(36),
    phase: 'play',
    players: players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, hand: [] })),
    draw: shuffle(makeDeck(), rnd),
    discard: [],
    color: null,
    dir: 1,
    turn: Math.floor(rnd() * players.length),
    pending: 0,
    pendingType: null,
    drew: null,
    clash: {},
    catchable: null,
    catchAt: 0,
    flash: null,
    winner: null,
    seq: 0,
    log: [],
    lastPlay: null,
    turnStartedAt: Date.now(),
    settings: { stacking: settings.stacking !== false },
  };
  for (let r = 0; r < HAND_SIZE; r++) for (const p of s.players) p.hand.push(s.draw.pop());
  // Start on a number card.
  let first;
  for (;;) {
    first = s.draw.pop();
    if (/^\d$/.test(first.v)) break;
    s.draw.unshift(first);
  }
  s.discard.push(first);
  s.color = first.c;
  log(s, `${current(s).name} goes first.`);
  return s;
}

function refill(s) {
  if (s.draw.length) return;
  if (s.discard.length <= 1) return;
  const t = s.discard.pop();
  s.draw = shuffle(s.discard);
  s.discard = [t];
}

function drawCards(s, p, n) {
  const got = [];
  for (let i = 0; i < n; i++) {
    refill(s);
    if (!s.draw.length) break;
    const c = s.draw.pop();
    p.hand.push(c);
    got.push(c);
  }
  if (p.hand.length > 1) delete s.clash[p.id];
  if (s.catchable === p.id && p.hand.length > 1) { s.catchable = null; s.catchAt = 0; }
  return got;
}

function advance(s, steps = 1) {
  s.turn = mod(s.turn + s.dir * steps, s.players.length);
  s.drew = null;
  s.turnStartedAt = Date.now();
}

export function canPlay(s, card) {
  if (!card) return false;
  const t = top(s);
  if (s.pending > 0) {
    if (!s.settings.stacking) return false;
    return card.v === s.pendingType;
  }
  return card.c === 'wild' || card.c === s.color || card.v === t.v;
}

export function playable(s, pid) {
  const p = s.players[idxOf(s, pid)];
  if (!p || s.phase !== 'play' || current(s).id !== pid) return [];
  if (s.drew) return p.hand.filter((c) => c.id === s.drew && canPlay(s, c)).map((c) => c.id);
  return p.hand.filter((c) => canPlay(s, c)).map((c) => c.id);
}

const LABEL = { skip: 'Skip', rev: 'Reverse', d2: '+2', wild: 'Wild', d4: 'Wild +4' };
export const cardLabel = (c) => (c.c === 'wild' ? LABEL[c.v] : `${COLOR_NAMES[c.c]} ${LABEL[c.v] || c.v}`);

/** Apply an action by player pid. Returns {ok, error}. Mutates s. */
export function apply(s, pid, a) {
  const pi = idxOf(s, pid);
  if (pi < 0) return { ok: false, error: 'Not in this game' };
  const p = s.players[pi];
  if (s.phase !== 'play') return { ok: false, error: 'Game over' };

  if (a.type === 'clash') {
    if (p.hand.length > 2) return { ok: false, error: 'You can only call Clash with 2 or fewer cards' };
    s.clash[pid] = true;
    if (s.catchable === pid) { s.catchable = null; s.catchAt = 0; log(s, `${p.name} called CLASH! just in time.`); }
    return { ok: true };
  }

  if (current(s).id !== pid) return { ok: false, error: 'Not your turn' };

  if (a.type === 'play') {
    const ci = p.hand.findIndex((c) => c.id === a.cardId);
    if (ci < 0) return { ok: false, error: 'You do not have that card' };
    const card = p.hand[ci];
    if (s.drew && card.id !== s.drew) return { ok: false, error: 'You can only play the card you drew' };
    if (!canPlay(s, card)) return { ok: false, error: 'That card does not match' };
    if (card.c === 'wild' && !COLORS.includes(a.color)) return { ok: false, error: 'Pick a color' };
    p.hand.splice(ci, 1);
    s.discard.push(card);
    s.color = card.c === 'wild' ? a.color : card.c;
    s.lastPlay = { by: pid, card, n: s.seq + 1 };
    if (a.clash) s.clash[pid] = true;
    log(s, `${p.name} played ${cardLabel(card)}${card.c === 'wild' ? ` and chose ${COLOR_NAMES[a.color]}` : ''}.`);

    if (p.hand.length === 0) {
      s.phase = 'over';
      s.winner = pid;
      s.drew = null;
      log(s, `${p.name} wins the round!`);
      return { ok: true };
    }
    if (p.hand.length === 1) {
      if (s.clash[pid]) log(s, `${p.name}: CLASH! One card left.`);
      else { s.catchable = pid; s.catchAt = Date.now() + CLASH_MS; }
    }
    if (p.hand.length > 1) delete s.clash[pid];

    const n = s.players.length;
    if (card.v === 'skip') {
      advance(s, 2);
    } else if (card.v === 'rev') {
      s.dir *= -1;
      advance(s, n === 2 ? 2 : 1);
    } else if (card.v === 'd2' || card.v === 'd4') {
      s.pending += card.v === 'd2' ? 2 : 4;
      s.pendingType = card.v;
      advance(s, 1);
      if (!s.settings.stacking) takePending(s);
    } else {
      advance(s, 1);
    }
    return { ok: true };
  }

  if (a.type === 'draw') {
    if (s.pending > 0) { takePending(s); return { ok: true }; }
    if (s.drew) return { ok: false, error: 'You already drew. Play it or pass.' };
    const [c] = drawCards(s, p, 1);
    if (c && canPlay(s, c)) {
      s.drew = c.id;
      log(s, `${p.name} drew a card.`);
    } else {
      log(s, `${p.name} drew a card and passed.`);
      advance(s, 1);
    }
    return { ok: true };
  }

  if (a.type === 'pass') {
    if (!s.drew) return { ok: false, error: 'Draw first' };
    log(s, `${p.name} passed.`);
    advance(s, 1);
    return { ok: true };
  }

  return { ok: false, error: 'Unknown action' };
}

/** Last-card call missed: the player draws 2. */
export function clashPenalty(s) {
  const i = idxOf(s, s.catchable);
  s.catchable = null;
  s.catchAt = 0;
  if (i < 0) return;
  const p = s.players[i];
  drawCards(s, p, 2);
  log(s, `${p.name} didn't call CLASH! in time and draws 2.`);
  s.flash = { n: s.seq, text: `${p.name}: no CLASH! +2`, kind: 'penalty' };
}

/** Turn timer ran out: take any pending cards, otherwise draw one and pass. */
export function timeoutTurn(s) {
  const p = current(s);
  s.flash = { n: s.seq + 1, text: `Time's up, ${p.name}!`, kind: 'timeout' };
  if (s.pending > 0) { takePending(s); return; }
  if (!s.drew) {
    drawCards(s, p, 1);
    log(s, `${p.name} ran out of time and drew a card.`);
  }
  advance(s, 1);
}

function takePending(s) {
  const p = current(s);
  const n = s.pending;
  drawCards(s, p, n);
  log(s, `${p.name} draws ${n} and loses a turn.`);
  s.pending = 0;
  s.pendingType = null;
  advance(s, 1);
}

/** A simple but reasonable bot. Returns an action. */
export function botMove(s, pid, rnd = Math.random) {
  const p = s.players[idxOf(s, pid)];
  const ids = playable(s, pid);
  if (!ids.length) return s.drew ? { type: 'pass' } : { type: 'draw' };
  const cards = p.hand.filter((c) => ids.includes(c.id));
  const next = s.players[mod(s.turn + s.dir, s.players.length)];
  const threat = next.hand.length <= 2;
  const score = (c) => {
    if (c.v === 'd4') return threat ? 50 : 1;
    if (c.v === 'wild') return threat ? 5 : 2;
    if (['skip', 'd2', 'rev'].includes(c.v)) return threat ? 40 : 15;
    return 10 + Number(c.v) / 10 + (c.c === s.color ? 1 : 0);
  };
  cards.sort((a, b) => score(b) - score(a));
  const card = cards[0];
  const a = { type: 'play', cardId: card.id };
  if (card.c === 'wild') {
    const counts = {};
    for (const c of p.hand) if (c.c !== 'wild' && c.id !== card.id) counts[c.c] = (counts[c.c] || 0) + 1;
    a.color = COLORS.slice().sort((x, y) => (counts[y] || 0) - (counts[x] || 0))[0];
    if (!counts[a.color]) a.color = COLORS[Math.floor(rnd() * 4)];
  }
  if (p.hand.length === 2 && rnd() < 0.85) a.clash = true;
  return a;
}

/** What one player is allowed to see. */
export function viewFor(s, pid) {
  const me = s.players.find((p) => p.id === pid);
  return {
    gid: s.gid,
    phase: s.phase,
    you: pid,
    players: s.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot, count: p.hand.length, clash: !!s.clash[p.id] })),
    hand: me ? me.hand : null,
    playable: me ? playable(s, pid) : [],
    top: top(s),
    color: s.color,
    dir: s.dir,
    turn: current(s).id,
    pending: s.pending,
    pendingType: s.pendingType,
    drew: me && current(s).id === pid ? s.drew : null,
    catchable: s.catchable && s.catchable !== pid ? s.catchable : null,
    vulnerable: s.catchable === pid,
    winner: s.winner,
    deckCount: s.draw.length,
    flash: s.flash,
    turnLeft: Math.max(0, TURN_MS - (Date.now() - (s.turnStartedAt || Date.now()))),
    clashLeft: s.catchable === pid ? Math.max(0, s.catchAt - Date.now()) : 0,
    vulnerableId: s.catchable,
    log: s.log.slice(-8),
    lastPlay: s.lastPlay,
    settings: s.settings,
    turnStartedAt: s.turnStartedAt,
  };
}
