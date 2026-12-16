// Ludo Knights rules engine. Pure state + functions, no DOM.
//
// Board: K arms around a central keep (K = 4, 6 or 8 depending on player count).
// Each arm is 3 lanes x 6 rows. The shared track runs out along one lane, across
// the tip and back in along the other lane: 13 squares per arm, L = 13K in all.
//
// A piece's position (pos) is relative to its owner:
//   -1            in base
//   0 .. L-2      on the shared track (0 = the owner's start square)
//   L-1 .. L+3    the owner's home column (5 squares)
//   L+4           home (finished)

export const MAX_PLAYERS = 8;
export const TURN_MS = 20000;
export const STEP_MS = 190;
export const COLORS = ['#ff4d4d', '#3d8bff', '#2fc46b', '#ffc21a', '#9b5cff', '#ff8a1f', '#19c7d6', '#ff5fb0'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Gold', 'Violet', 'Orange', 'Teal', 'Pink'];

export const armsFor = (n) => (n <= 4 ? 4 : n <= 6 ? 6 : 8);
export const defaultPieces = (n) => (n <= 4 ? 4 : n <= 6 ? 3 : 2);
export const trackLen = (K) => 13 * K;
export const finishPos = (K) => 13 * K + 4;

/** Local index (0..12) inside an arm of the start square and the star square. */
export const START_LOCAL = 8;
export const STAR_LOCAL = 3;

/** Portals: one per color, at the same spot along every color's own path (fair for all).
 *  The portal is the corner square right beside the keep where the path turns into
 *  the next arm (local square 0 of that arm): the risky stretch between the safe
 *  squares. Landing exactly on your own portal jumps you about a third of a lap ahead. */
export const PORTAL_IN = 13 - START_LOCAL;
export const portalsDefault = (n) => n >= 5;
export function portalOut(K) {
  const L = trackLen(K);
  const entries = new Set();
  for (let a = 0; a < K; a++) entries.add((13 * a + START_LOCAL + PORTAL_IN) % L);
  let out = PORTAL_IN + Math.round(L / 3);
  // never on a safe square or on another color's portal, and always before the home stretch
  while (out < L - 8 && (isSafeAbs(K, (START_LOCAL + out) % L) || [...Array(K)].some((_, a) => entries.has((13 * a + START_LOCAL + out) % L)))) out++;
  return out;
}

export function isSafeAbs(K, abs) {
  const local = abs % 13;
  return local === START_LOCAL || local === STAR_LOCAL;
}

/** Absolute track index of a piece, or -1 when it is not on the shared track. */
export function absOf(g, pi, pos) {
  const L = trackLen(g.K);
  if (pos < 0 || pos > L - 2) return -1;
  return (13 * g.players[pi].arm + START_LOCAL + pos) % L;
}

/** A valid color index (0..7), or -1. */
export const validColor = (c) => (Number.isInteger(c) && c >= 0 && c < COLORS.length ? c : -1);

/**
 * One distinct color per seat. A seat keeps the color it picked when it is
 * valid and nobody earlier in the list already has it; the rest get the first
 * free colors in order.
 */
export function pickColors(seats) {
  const used = new Set();
  const out = seats.map((s) => {
    const c = validColor(s?.color);
    if (c >= 0 && !used.has(c)) { used.add(c); return c; }
    return -1;
  });
  return out.map((c) => {
    if (c >= 0) return c;
    let k = 0;
    while (used.has(k)) k++;
    used.add(k);
    return k;
  });
}

/**
 * Turn for the board so that the viewer's base sits at the bottom left,
 * in radians (added to every arm angle). null viewer: the plain layout.
 */
export function viewTurn(K, arm) {
  if (arm == null || arm < 0) return 0;
  const baseAngle = -Math.PI / 2 + (2 * Math.PI * arm) / K + Math.PI / K;
  return (3 * Math.PI) / 4 - baseAngle;
}

export function newGame(seats, settings = {}) {
  const n = seats.length;
  const K = armsFor(n);
  const pc = Math.max(1, Math.min(4, settings.pieces || defaultPieces(n)));
  const colors = pickColors(seats);
  const players = seats.map((s, i) => ({
    id: s.id, name: s.name, bot: !!s.bot, color: colors[i],
    arm: Math.round((i * K) / n) % K,
    pieces: Array(pc).fill(-1),
  }));
  const g = {
    gid: Math.random().toString(36).slice(2, 9),
    K, pc, players,
    fast: !!settings.fast,
    portals: settings.portals == null ? portalsDefault(n) : !!settings.portals,
    turn: Math.floor(Math.random() * n),
    phase: 'roll', // roll | move | wait | over
    dice: null,
    sixes: 0,
    movable: [],
    seq: 0,
    events: [],
    waitUntil: 0,
    turnStartedAt: Date.now() + 600,
    winner: null,
  };
  return g;
}

export const current = (g) => g.players[g.turn];

function pushEvent(g, ev) {
  ev.n = ++g.seq;
  ev.at = Date.now();
  ev.ms = animMs(g, ev);
  g.events.push(ev);
  if (g.events.length > 8) g.events.shift();
  return ev;
}

/** How long clients need to animate an event (host uses it to pace bots and timers). */
export function animMs(g, ev) {
  if (g.fast) return ev.kind === 'roll' ? 350 : 300;
  if (ev.kind === 'roll') return 950 + (ev.noMove || ev.three6 ? 500 : 0);
  if (ev.kind === 'move') {
    let ms = ev.out ? 1100 : Math.max(1, (ev.portal ?? ev.to) - ev.from) * STEP_MS + 150 + (ev.portal != null ? 1000 : 0);
    if (ev.caps?.length || ev.slain) ms += 2100;
    if (ev.home) ms += 1300;
    return ms;
  }
  return 0;
}

export function legalMoves(g, pi, d) {
  const p = g.players[pi];
  const F = finishPos(g.K);
  const out = [];
  p.pieces.forEach((pos, j) => {
    if (pos === F) return;
    if (pos === -1) { if (d === 6) out.push({ j, from: -1, to: 0 }); return; }
    if (pos + d > F) return;
    if (g.portals && pos + d === PORTAL_IN) out.push({ j, from: pos, to: portalOut(g.K), portal: PORTAL_IN });
    else out.push({ j, from: pos, to: pos + d });
  });
  return out;
}

/** Moves that differ in outcome (pieces stacked on the same square count once). */
export function distinctMoves(moves) {
  const seen = new Set();
  return moves.filter((m) => (seen.has(m.from) ? false : (seen.add(m.from), true)));
}

/** An enemy color with 2+ knights on track square abs (a guarded square), or null. */
export function guardAt(g, pi, abs) {
  if (abs < 0 || isSafeAbs(g.K, abs)) return null;
  for (let oi = 0; oi < g.players.length; oi++) {
    if (oi === pi) continue;
    const js = [];
    g.players[oi].pieces.forEach((op, oj) => { if (absOf(g, oi, op) === abs) js.push(oj); });
    if (js.length >= 2) return { pi: oi, js };
  }
  return null;
}

function startTimer(g, delay = 0) { g.turnStartedAt = Date.now() + delay; }

export function nextTurn(g) {
  const n = g.players.length;
  g.turn = (g.turn + 1) % n;
  g.phase = 'roll';
  g.dice = null;
  g.sixes = 0;
  g.movable = [];
  startTimer(g, 300);
}

function doRoll(g, d) {
  const pi = g.turn;
  g.dice = d;
  g.sixes = d === 6 ? g.sixes + 1 : 0;
  if (g.sixes >= 3) {
    const ev = pushEvent(g, { kind: 'roll', who: pi, d, three6: true });
    g.phase = 'wait';
    g.movable = [];
    g.waitUntil = Date.now() + ev.ms + 500;
    return ev;
  }
  const moves = legalMoves(g, pi, d);
  g.movable = moves.map((m) => m.j);
  const ev = pushEvent(g, { kind: 'roll', who: pi, d, noMove: moves.length === 0 });
  if (!moves.length) {
    g.phase = 'wait';
    g.waitUntil = Date.now() + ev.ms + 500;
  } else {
    g.phase = 'move';
    startTimer(g, ev.ms);
  }
  return ev;
}

function doMove(g, j) {
  const pi = g.turn;
  const p = g.players[pi];
  const d = g.dice;
  const m = legalMoves(g, pi, d).find((x) => x.j === j);
  if (!m) return { ok: false, error: 'That knight cannot move.' };
  const F = finishPos(g.K);
  p.pieces[j] = m.to;
  const caps = [];
  let slain = null;
  const abs = absOf(g, pi, m.to);
  if (abs >= 0 && !isSafeAbs(g.K, abs)) {
    // Two or more knights of one color on a square guard it: an enemy landing there is defeated.
    const guard = guardAt(g, pi, abs);
    if (guard) {
      slain = { by: guard.pi, defs: guard.js };
      p.pieces[j] = -1;
    } else {
      g.players.forEach((o, oi) => {
        if (oi === pi) return;
        o.pieces.forEach((op, oj) => {
          if (absOf(g, oi, op) === abs) { caps.push({ pi: oi, j: oj, from: op }); o.pieces[oj] = -1; }
        });
      });
    }
  }
  const home = m.to === F;
  const ev = pushEvent(g, { kind: 'move', who: pi, j, from: m.from, to: m.to, out: m.from === -1, caps, slain, home, portal: m.portal ?? null });
  g.movable = [];
  if (p.pieces.every((x) => x === F)) {
    g.phase = 'over';
    g.winner = p.id;
    return { ok: true, ev };
  }
  if (d === 6 || caps.length || home) {
    g.phase = 'roll';
    g.dice = null;
    g.bonus = d === 6 ? 'six' : caps.length ? 'capture' : 'home';
    startTimer(g, ev.ms);
  } else {
    g.bonus = null;
    nextTurn(g);
    startTimer(g, ev.ms + 300);
  }
  return { ok: true, ev };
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
  return (b[0] % 6 + 0.5) / 6; // the middle of face k's slice, so floor(x * 6) === k
}

/** Apply a player's action. Returns {ok, error?}. rng is injectable for tests. */
export function apply(g, cid, a, rng = fairRandom) {
  if (g.phase === 'over') return { ok: false, error: 'The game is over.' };
  const cur = current(g);
  if (cur.id !== cid) return { ok: false, error: "It's not your turn." };
  if (a.type === 'roll') {
    if (g.phase !== 'roll') return { ok: false, error: 'Move a knight first.' };
    const d = 1 + Math.floor(rng() * 6);
    doRoll(g, d);
    return { ok: true };
  }
  if (a.type === 'move') {
    if (g.phase !== 'move') return { ok: false, error: 'Roll the die first.' };
    return doMove(g, Number(a.j));
  }
  return { ok: false, error: 'Unknown action.' };
}

/** Host tick for the 'wait' phase (no legal move, or three sixes). */
export function tick(g, now = Date.now()) {
  if (g.phase === 'wait' && now >= g.waitUntil) { nextTurn(g); return true; }
  return false;
}

// ---------- bots ----------
function threatsAt(g, pi, abs) {
  if (abs < 0 || isSafeAbs(g.K, abs)) return 0;
  const L = trackLen(g.K);
  let n = 0;
  g.players.forEach((o, oi) => {
    if (oi === pi) return;
    for (const op of o.pieces) {
      const oa = absOf(g, oi, op);
      if (oa < 0) continue;
      const dist = (abs - oa + L) % L;
      // only count opponents that still travel past this square
      if (dist >= 1 && dist <= 6 && op + dist <= L - 2) n++;
    }
  });
  return n;
}

export function scoreMove(g, pi, m) {
  const F = finishPos(g.K);
  const L = trackLen(g.K);
  let s = m.to / 10;
  if (m.to === F) s += 80;
  if (m.from === -1) s += 55;
  const abs = absOf(g, pi, m.to);
  if (guardAt(g, pi, abs)) return s - 300 - m.from; // walking into a guarded square loses the knight
  if (abs >= 0 && !isSafeAbs(g.K, abs)) {
    let caught = 0;
    g.players.forEach((o, oi) => { if (oi !== pi) o.pieces.forEach((op) => { if (absOf(g, oi, op) === abs) caught += 1 + op / 20; }); });
    s += caught * 100;
  }
  if (abs >= 0 && isSafeAbs(g.K, abs)) s += 14;
  if (m.from <= L - 2 && m.to > L - 2) s += 30;
  if (m.portal != null) s += 25;
  const fromAbs = absOf(g, pi, m.from);
  const before = threatsAt(g, pi, fromAbs);
  // joining your own knight on a square makes a guard that single enemies can't take
  const pairs = abs >= 0 && !isSafeAbs(g.K, abs) && g.players[pi].pieces.some((x, k) => k !== m.j && absOf(g, pi, x) === abs);
  if (pairs) s += 18;
  const after = pairs ? 0 : threatsAt(g, pi, abs);
  s += before * (20 + m.from / 4);
  s -= after * (22 + m.to / 5);
  return s;
}

export function botMove(g, rng = Math.random) {
  if (g.phase === 'roll') return { type: 'roll' };
  if (g.phase !== 'move') return null;
  const moves = distinctMoves(legalMoves(g, g.turn, g.dice));
  if (!moves.length) return null;
  let best = moves[0], bs = -Infinity;
  for (const m of moves) {
    const sc = scoreMove(g, g.turn, m) + rng() * 3;
    if (sc > bs) { bs = sc; best = m; }
  }
  return { type: 'move', j: best.j };
}

/** Rank players for the end screen: finished pieces, then total progress. */
export function standings(g) {
  const F = finishPos(g.K);
  return g.players.map((p) => ({
    id: p.id, name: p.name, color: p.color,
    home: p.pieces.filter((x) => x === F).length,
    progress: p.pieces.reduce((a, x) => a + Math.max(0, x + 1), 0),
  })).sort((a, b) => (a.id === g.winner ? -1 : b.id === g.winner ? 1 : b.home - a.home || b.progress - a.progress));
}
