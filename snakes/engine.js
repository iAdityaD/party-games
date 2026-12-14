// Snakes and Ladders rules engine. Pure state + functions, no DOM.
//
// A board is a numbered track of squares 1..size, laid out as a zig-zag grid,
// plus "jumps": ladders carry a token up from their foot to their top, snakes
// slide it down from their head to their tail. Only the Classic board exists
// today; other boards plug into BOARDS with the same shape.
//
// Everyone starts on square 1. On your turn you roll one die and move that
// many squares. Land on a ladder's foot to climb, on a snake's head to slide
// (and if that drops you on another ladder or snake, it takes you too).
// Reach the last square to win. With "exact roll" on, a roll that would go
// past the last square leaves you where you are.

export const MAX_PLAYERS = 8;
export const TURN_MS = 20000;
export const STEP_MS = 200;
export const CLIMB_MS = 900;
export const COLORS = ['#e63946', '#2f6fdf', '#2a9d4b', '#f4b400', '#8e44ad', '#ff7a1a', '#0fb5c4', '#ff4fa3'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Teal', 'Pink'];

export const BOARDS = {
  classic: {
    id: 'classic',
    name: 'Classic',
    size: 100,
    cols: 10,
    ladders: [[4, 25], [9, 31], [21, 42], [28, 76], [36, 57], [51, 67], [71, 92], [80, 99]],
    snakes: [[17, 7], [54, 34], [62, 19], [64, 60], [87, 36], [93, 73], [95, 75], [98, 58]],
  },
};
export const DEFAULT_BOARD = 'classic';
export const boardOf = (id) => BOARDS[id] || BOARDS[DEFAULT_BOARD];

/** Square -> where a ladder or snake starting there ends, plus which it is. */
export function jumpAt(board, sq) {
  for (const [a, b] of board.ladders) if (a === sq) return { kind: 'ladder', to: b };
  for (const [a, b] of board.snakes) if (a === sq) return { kind: 'snake', to: b };
  return null;
}

export function newGame(seats, settings = {}) {
  const board = boardOf(settings.board);
  const n = seats.length;
  const players = seats.map((s, i) => ({ id: s.id, name: s.name, bot: !!s.bot, color: i, pos: 1 }));
  return {
    gid: Math.random().toString(36).slice(2, 9),
    board: board.id,
    size: board.size,
    exact: settings.exact !== false,
    fast: !!settings.fast,
    players,
    turn: Math.floor(Math.random() * n),
    phase: 'roll', // roll | over
    dice: null,
    seq: 0,
    events: [],
    rolls: 0,
    turnStartedAt: Date.now() + 600,
    winner: null,
  };
}

export const current = (g) => g.players[g.turn];

/** How long clients need to animate an event (the host uses it to pace bots and timers). */
export function animMs(g, ev) {
  if (g.fast) return 450 + (ev.jumps?.length || 0) * 300;
  let ms = 950; // die spin
  ms += Math.abs(ev.land - ev.from) * STEP_MS;
  if (ev.stay) ms += 600;
  ms += (ev.jumps?.length || 0) * (CLIMB_MS + 350);
  if (ev.win) ms += 600;
  return ms;
}

function pushEvent(g, ev) {
  ev.n = ++g.seq;
  ev.at = Date.now();
  ev.ms = animMs(g, ev);
  g.events.push(ev);
  if (g.events.length > 8) g.events.shift();
  return ev;
}

/**
 * Where a roll of d from square `from` ends up: {land, to, jumps, stay, win}.
 * A jump can drop a token onto the start of another (on Classic, snake 87 ends
 * on ladder 36), so jumps chain until the token rests.
 */
export function resolveRoll(g, from, d) {
  const board = boardOf(g.board);
  let land = from + d;
  let stay = false;
  if (land > g.size) {
    if (g.exact) { land = from; stay = true; } else land = g.size;
  }
  const jumps = [];
  let to = land;
  while (!stay && jumps.length < 4) {
    const j = jumpAt(board, to);
    if (!j) break;
    jumps.push({ kind: j.kind, from: to, to: j.to });
    to = j.to;
  }
  return { land, to, jumps, stay, win: to === g.size };
}

/**
 * A fair die: each face exactly 1 in 6, from the browser's secure random
 * source. Rejection sampling drops the few top values of a byte that would
 * favor low faces.
 */
export function fairRandom() {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) return Math.random();
  const b = new Uint8Array(1);
  do c.getRandomValues(b); while (b[0] >= 252); // 252 = 42 * 6
  return (b[0] % 6 + 0.5) / 6;
}

/** Apply a player's action. Returns {ok, error?, ev?}. rng is injectable for tests. */
export function apply(g, cid, a, rng = fairRandom) {
  if (g.phase === 'over') return { ok: false, error: 'The game is over.' };
  const cur = current(g);
  if (cur.id !== cid) return { ok: false, error: "It's not your turn." };
  if (a?.type !== 'roll') return { ok: false, error: 'Unknown action.' };
  const d = 1 + Math.floor(rng() * 6);
  const pi = g.turn;
  const from = cur.pos;
  const r = resolveRoll(g, from, d);
  cur.pos = r.to;
  g.dice = d;
  g.rolls++;
  const ev = pushEvent(g, { kind: 'turn', who: pi, d, from, land: r.land, to: r.to, jumps: r.jumps, stay: r.stay, win: r.win });
  if (r.win) {
    g.phase = 'over';
    g.winner = cur.id;
    return { ok: true, ev };
  }
  g.turn = (g.turn + 1) % g.players.length;
  g.turnStartedAt = Date.now() + ev.ms + 300;
  return { ok: true, ev };
}

/** Bots (and away players) only ever roll. */
export function botMove(g) {
  return g.phase === 'roll' ? { type: 'roll' } : null;
}

/** Rank players for the end screen: the winner, then by square. */
export function standings(g) {
  return g.players
    .map((p, i) => ({ id: p.id, name: p.name, color: p.color, pos: p.pos, i }))
    .sort((a, b) => (a.id === g.winner ? -1 : b.id === g.winner ? 1 : b.pos - a.pos || a.i - b.i));
}

// ---------- board geometry (shared by the board drawing and the tokens) ----------

/** Center of square n in a 1000 x 1000 board, row 1 at the bottom, zig-zagging up. */
export function cellXY(board, n) {
  const cols = board.cols;
  const rows = Math.ceil(board.size / cols);
  const w = 1000 / cols, h = 1000 / rows;
  const r = Math.floor((n - 1) / cols);
  let k = (n - 1) % cols;
  if (r % 2) k = cols - 1 - k;
  return { x: k * w + w / 2, y: 1000 - r * h - h / 2, w, h, row: r, col: k };
}

/** Points along a snake's body from head to tail (used to draw it and to slide along it). */
export function snakePath(board, head, tail, steps = 60) {
  const H = cellXY(board, head), T = cellXY(board, tail);
  const dx = T.x - H.x, dy = T.y - H.y, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
  const waves = Math.max(1.5, Math.min(4, l / 160));
  const amp = Math.min(26, l / 10);
  const pts = [];
  for (let k = 0; k <= steps; k++) {
    const u = k / steps;
    const w = Math.sin(u * Math.PI * waves) * amp * (1 - u * 0.4);
    pts.push([H.x + dx * u + nx * w, H.y + dy * u + ny * w]);
  }
  return pts;
}
