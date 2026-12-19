// Dice race rules engine (Dice Quest: Classic snakes and ladders plus the adventure boards). Pure state, no DOM.
//
// Every board is a track of spaces 1..size. You roll one die and move that
// many spaces; the first to reach the last space wins. What you land on can
// move you again:
//   ladder / shortcut / boost   carries you forward
//   snake / hazard / meteor     sends you back (a shield ignores one)
//   wormhole                    links two spaces, both ways
//   trap (net, black hole)      you skip your next turn
//   card space (? or ★)         draws the next card from a shuffled deck
// If a jump lands you on another special space, that one counts too. Cards
// come from a shuffled deck that is reshuffled when it runs out, so the same
// space does something different each time.

import { WILDWOOD, STARFALL } from './boards.js';

export const MAX_PLAYERS = 8;
export const TURN_MS = 20000;
export const STEP_MS = 190;
export const JUMP_MS = 950;
export const CARD_MS = 3900; // the card pops up for 3 seconds before anything moves
export const COLORS = ['#e63946', '#2f6fdf', '#2a9d4b', '#f4b400', '#8e44ad', '#ff7a1a', '#0fb5c4', '#ff4fa3'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Teal', 'Pink'];

const BAD = new Set(['snake', 'hazard', 'meteor']);

function adventure(id, name, data, kinds) {
  const jumps = [
    ...data.shortcuts.map(([from, to, label]) => ({ from, to, kind: kinds.up, label })),
    ...data.hazards.map(([from, to, label]) => ({ from, to, kind: kinds.down, label })),
    ...data.wormholes.flatMap(([a, b]) => [{ from: a, to: b, kind: 'wormhole', label: 'Wormhole' }, { from: b, to: a, kind: 'wormhole', label: 'Wormhole' }]),
  ];
  return {
    id, name, kind: 'path', size: data.length, jumps,
    traps: data.traps, cardSpaces: data.cardSpaces,
    cards: data.cards.map(([text, effect]) => ({ text, effect })),
    words: kinds.words,
  };
}

export const BOARDS = {
  classic: {
    id: 'classic', name: 'Classic', kind: 'grid', size: 100, cols: 10,
    jumps: [
      ...[[4, 25], [9, 31], [21, 42], [28, 76], [36, 57], [51, 67], [71, 92], [80, 99]].map(([from, to]) => ({ from, to, kind: 'ladder', label: 'Ladder' })),
      ...[[17, 7], [54, 34], [62, 19], [64, 60], [87, 36], [93, 73], [95, 75], [98, 58]].map(([from, to]) => ({ from, to, kind: 'snake', label: 'Snake' })),
    ],
    traps: [], cardSpaces: [], cards: [],
    words: { space: 'Square', start: 'Start', finish: 'Finish' },
  },
  wildwood: adventure('wildwood', 'Wildwood Trail', WILDWOOD, { up: 'shortcut', down: 'hazard', words: { space: 'Stone', trap: 'Caught in a net!', card: 'Message Stone', start: 'Camp', finish: 'Hidden Clearing' } }),
  starfall: adventure('starfall', 'Starfall Run', STARFALL, { up: 'boost', down: 'meteor', words: { space: 'Space', trap: 'Black hole!', card: 'Mission card', start: 'Launch pad', finish: 'Home Beacon' } }),
};
export const DEFAULT_BOARD = 'classic';
export const boardOf = (id) => BOARDS[id] || BOARDS[DEFAULT_BOARD];

export function jumpAt(board, sq, noWormhole = false) {
  return board.jumps.find((j) => j.from === sq && !(noWormhole && j.kind === 'wormhole')) || null;
}

// ---------- card effects ----------
// A card's effect is steps separated by ';'. Each step is a verb and numbers:
//   move N, skip, again, shield, all N (everyone but you), everyone N,
//   leader N, last N, ahead N, near R N, pickPlayer N, pickPlayerBoth N,
//   pickSkip, nextPlayerSkip, swapBehind, swapAhead, swapAny, swapFirstLast,
//   toNextShortcut, toLastCard, toBehindLeader, repeatLast, gamble N,
//   rollCheck T A [B], rollRisk 1-3 -roll, lowestRoll N, drawTwo,
//   nextRollDouble, nextRollHalf, nextRollLow2, nextRollCap N, chooseRoll, reverseNext,
//   rollMove M (roll, move roll x M), doubles N (two dice: a double moves N),
//   hilo N (guess low or high, then roll: right +N, wrong -N), behind N (everyone
//   behind you moves N), toAhead (jump to the player closest ahead), giftShield
//   (pick a player to get a shield), stealTurn (the leader skips next turn)
// Steps that roll a die (gamble, rollCheck, rollRisk, lowestRoll, rollMove,
// doubles, hilo) pause the turn so the player taps the die themselves; only
// bots, Auto, away players and the turn timer roll for them.
export function parseEffect(s) {
  return String(s).split(';').map((x) => x.trim()).filter(Boolean).map((x) => {
    const [verb, ...args] = x.split(/\s+/);
    return { verb, args };
  });
}
export const VERBS = ['move', 'skip', 'again', 'shield', 'all', 'everyone', 'leader', 'last', 'ahead', 'near', 'pickPlayer', 'pickPlayerBoth', 'pickSkip', 'nextPlayerSkip', 'swapBehind', 'swapAhead', 'swapAny', 'swapFirstLast', 'toNextShortcut', 'toLastCard', 'toBehindLeader', 'repeatLast', 'gamble', 'rollCheck', 'rollRisk', 'lowestRoll', 'drawTwo', 'nextRollDouble', 'nextRollHalf', 'nextRollLow2', 'nextRollCap', 'chooseRoll', 'reverseNext', 'rollMove', 'doubles', 'hilo', 'behind', 'toAhead', 'giftShield', 'stealTurn'];
const PICKS = new Set(['pickPlayer', 'pickPlayerBoth', 'pickSkip', 'swapAny', 'giftShield']);
// Steps where the player rolls the die for the card.
const ROLLS = new Set(['gamble', 'rollCheck', 'rollRisk', 'lowestRoll', 'rollMove', 'doubles']);

/** What the player is told when a card wants them to roll. */
function rollPrompt(verb, args) {
  const n = Number(args[0]) || 0;
  switch (verb) {
    case 'gamble': return `Roll! Even: ahead ${n}. Odd: back ${n}`;
    case 'rollCheck': { const a = Number(args[1]) || 0, b = Number(args[2]) || 0; return `Roll ${n === 6 ? 'a 6' : `${n} or more`}: ${a ? `ahead ${a}` : 'safe'}${b ? `. Otherwise back ${-b}` : ''}`; }
    case 'rollRisk': return 'Roll! 1, 2 or 3: back that many. 4 to 6: safe';
    case 'lowestRoll': return 'Roll for everyone: the lowest roll moves back ' + Math.abs(n);
    case 'rollMove': { const m = Number(args[0]) || 1; return `Roll and move ${m < 0 ? 'back' : 'ahead'} ${Math.abs(m) === 1 ? 'that many' : `${Math.abs(m)} × your roll`}`; }
    case 'doubles': return `Roll two dice: a double moves you ahead ${n}`;
    case 'hiloRoll': return `You said ${Number(args[0]) === 2 ? 'high (4 to 6)' : 'low (1 to 3)'}. Roll!`;
    default: return 'Roll the die';
  }
}

export function newGame(seats, settings = {}) {
  const board = boardOf(settings.board);
  const n = seats.length;
  const players = seats.map((s, i) => ({ id: s.id, name: s.name, bot: !!s.bot, color: i, pos: 1, skip: 0, shield: false, mod: null, last: 0 }));
  return {
    gid: Math.random().toString(36).slice(2, 9),
    board: board.id,
    size: board.size,
    exact: settings.exact !== false,
    fast: !!settings.fast,
    players,
    turn: Math.floor(Math.random() * n),
    phase: 'roll', // roll | choose | over
    choice: null, // { who, kind: 'player' | 'card' | 'number', options, prompt, ... }
    dice: null,
    seq: 0,
    events: [],
    rolls: 0,
    sixes: 0, // 6s in a row this turn: a 6 rolls again, the third 6 doesn't count
    deck: [],
    card: null, // the last card drawn, shown in the middle of the board
    turnStartedAt: Date.now() + 600,
    winner: null,
  };
}

export const current = (g) => g.players[g.turn];

/** How long clients need to animate an event (the host paces bots and timers with it). */
export function animMs(g, ev) {
  if (ev.kind === 'skip') return g.fast ? 600 : 1400;
  let ms = ev.d ? (g.fast ? 350 : 950) : 150;
  for (const s of ev.steps || []) {
    if (g.fast) { ms += s.t === 'card' ? CARD_MS : s.t === 'rolls' ? 1000 : 280; continue; }
    if (s.t === 'walk') ms += Math.abs(s.to - s.from) * STEP_MS + 80;
    else if (s.t === 'jump') ms += JUMP_MS + 350;
    else if (s.t === 'card') ms += CARD_MS;
    else if (s.t === 'mass') ms += 750;
    else if (s.t === 'swap') ms += 950;
    else if (s.t === 'rolls') ms += 1700;
    else if (s.t === 'gamble') ms += 1100;
    else ms += 700; // trap, stay, shield, note, win
  }
  return ms;
}

function pushEvent(g, ev, at = Date.now()) {
  ev.n = ++g.seq;
  ev.at = at;
  ev.ms = animMs(g, ev);
  g.events.push(ev);
  if (g.events.length > 10) g.events.shift();
  return ev;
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
const die = (rng) => 1 + Math.floor(rng() * 6);

/** The next card from the shuffled deck; a fresh shuffle once it runs out. */
function drawCard(g, rng) {
  const board = boardOf(g.board);
  if (!g.deck.length) {
    const d = board.cards.map((_, i) => i);
    for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
    g.deck = d;
  }
  return g.deck.pop();
}

// ---------- a turn in progress: T = { g, pi, steps, rng, cardUsed, again, pause } ----------

const clampPos = (g, x) => Math.max(1, Math.min(g.size, x));
const leaderIdx = (g) => g.players.reduce((b, p, i) => (p.pos > g.players[b].pos ? i : b), 0);
const lastIdx = (g) => g.players.reduce((b, p, i) => (p.pos < g.players[b].pos ? i : b), 0);

/** Move other players (they don't trigger jumps or cards) as one step. */
function massMove(T, list) {
  const moves = [];
  for (const [pi, d] of list) {
    const p = T.g.players[pi];
    const to = clampPos(T.g, p.pos + d);
    if (to !== p.pos) { moves.push({ pi, from: p.pos, to }); p.pos = to; }
  }
  if (moves.length) T.steps.push({ t: 'mass', moves });
}

/** Walk the current player by delta, then resolve where they land. */
function walk(T, delta, { dice = false } = {}) {
  const g = T.g, p = g.players[T.pi];
  const from = p.pos;
  let to = from + delta;
  if (to > g.size) {
    if (dice && g.exact) { T.steps.push({ t: 'stay', pi: T.pi, need: g.size - from }); return; }
    to = g.size;
  }
  to = Math.max(1, to);
  if (to === from) return;
  T.steps.push({ t: 'walk', pi: T.pi, from, to });
  p.pos = to;
  land(T);
}

/** Resolve the space the current player stands on: jumps (chained), then a trap or a card. */
function land(T) {
  const g = T.g, p = g.players[T.pi], board = boardOf(g.board);
  let lastKind = null;
  for (let k = 0; k < 6 && p.pos < g.size; k++) {
    const j = jumpAt(board, p.pos, lastKind === 'wormhole');
    if (!j) break;
    if (BAD.has(j.kind) && p.shield) {
      p.shield = false;
      T.steps.push({ t: 'shield', pi: T.pi, at: p.pos, kind: j.kind });
      break;
    }
    T.steps.push({ t: 'jump', pi: T.pi, from: j.from, to: j.to, kind: j.kind, label: j.label });
    p.pos = j.to;
    lastKind = j.kind;
  }
  if (p.pos >= g.size) return;
  if (board.traps.includes(p.pos)) {
    p.skip++;
    T.steps.push({ t: 'trap', pi: T.pi, at: p.pos });
  }
  // One card per turn, so a card that moves you onto another card space doesn't chain forever.
  if (board.cardSpaces.includes(p.pos) && !T.cardUsed && board.cards.length) {
    T.cardUsed = true;
    playCard(T, drawCard(g, T.rng));
  }
}

function playCard(T, ci) {
  const g = T.g, card = boardOf(g.board).cards[ci];
  g.card = { i: ci, text: card.text, by: T.pi };
  T.steps.push({ t: 'card', pi: T.pi, i: ci, text: card.text });
  runEffect(T, parseEffect(card.effect), ci);
}

const won = (g) => g.players.some((p) => p.pos >= g.size);

/** Run card steps in order; a step that needs the player's pick pauses the turn. */
function runEffect(T, steps, ci) {
  const g = T.g, me = g.players[T.pi];
  for (let s = 0; s < steps.length && !won(g); s++) {
    const { verb, args } = steps[s];
    const n = Number(args[0]) || 0;
    const others = g.players.map((_, i) => i).filter((i) => i !== T.pi);
    if (ROLLS.has(verb)) {
      T.pause = { kind: 'roll', verb, n, args, options: [0], prompt: rollPrompt(verb, args), rest: steps.slice(s + 1), ci };
      return;
    }
    if (verb === 'hilo') {
      T.pause = { kind: 'hilo', verb, n, args, options: [1, 2], prompt: `Guess your roll: low (1 to 3) or high (4 to 6)? Right: ahead ${n}. Wrong: back ${n}`, rest: steps.slice(s + 1), ci };
      return;
    }
    if (PICKS.has(verb) || verb === 'drawTwo') {
      let options, kind = 'player', prompt;
      if (verb === 'drawTwo') {
        const cards = boardOf(g.board).cards;
        const pool = cards.map((_, i) => i).filter((i) => i !== ci && !cards[i].effect.includes('drawTwo'));
        options = [pool.splice(Math.floor(T.rng() * pool.length), 1)[0], pool.splice(Math.floor(T.rng() * pool.length), 1)[0]];
        kind = 'card';
        prompt = 'Pick one card';
      } else {
        if (!others.length) continue;
        options = others;
        prompt = verb === 'swapAny' ? 'Pick a player to swap places with'
          : verb === 'giftShield' ? 'Pick a player to get a shield'
          : verb === 'pickSkip' ? 'Pick a player to skip their next turn'
            : verb === 'pickPlayerBoth' ? `Pick a player to move ahead ${n} with you`
              : `Pick a player to move ${n < 0 ? 'back' : 'ahead'} ${Math.abs(n)}`;
      }
      T.pause = { kind, verb, n, options, prompt, rest: steps.slice(s + 1), ci };
      return;
    }
    switch (verb) {
      case 'move': walk(T, n); break;
      case 'skip': me.skip++; T.steps.push({ t: 'note', pi: T.pi, text: 'Skips next turn' }); break;
      case 'again': T.again = true; T.steps.push({ t: 'note', pi: T.pi, text: 'Roll again!' }); break;
      case 'shield': me.shield = true; T.steps.push({ t: 'note', pi: T.pi, text: '🛡️ Shield up' }); break;
      case 'all': massMove(T, others.map((i) => [i, n])); break;
      case 'everyone': massMove(T, others.map((i) => [i, n])); walk(T, n); break;
      case 'leader': { const i = leaderIdx(g); if (i === T.pi) walk(T, n); else massMove(T, [[i, n]]); break; }
      case 'last': { const i = lastIdx(g); if (i === T.pi) walk(T, n); else massMove(T, [[i, n]]); break; }
      case 'ahead': massMove(T, others.filter((i) => g.players[i].pos > me.pos).map((i) => [i, n])); break;
      case 'near': {
        // "near R N": everyone within R spaces moves N. Accepts the numbers either way round (the range is the positive one).
        const a = Number(args[0]) || 0, b = Number(args[1]) || 0;
        const r = a > 0 && b <= 0 ? a : b > 0 && a <= 0 ? b : Math.max(a, b);
        const d = r === a ? b : a;
        massMove(T, others.filter((i) => Math.abs(g.players[i].pos - me.pos) <= r).map((i) => [i, d]));
        break;
      }
      case 'nextPlayerSkip': { const i = (T.pi + 1) % g.players.length; if (i !== T.pi) { g.players[i].skip++; T.steps.push({ t: 'note', pi: i, text: 'Skips next turn' }); } break; }
      case 'swapBehind': case 'swapAhead': {
        const cand = others.filter((i) => (verb === 'swapBehind' ? g.players[i].pos < me.pos : g.players[i].pos > me.pos));
        if (!cand.length) { T.steps.push({ t: 'note', pi: T.pi, text: verb === 'swapBehind' ? 'Nobody behind you' : 'Nobody ahead of you' }); break; }
        const i = cand.reduce((b, x) => (Math.abs(g.players[x].pos - me.pos) < Math.abs(g.players[b].pos - me.pos) ? x : b));
        swap(T, T.pi, i);
        break;
      }
      case 'swapFirstLast': { const a = leaderIdx(g), b = lastIdx(g); if (g.players[a].pos !== g.players[b].pos) swap(T, a, b); break; }
      case 'toNextShortcut': {
        const up = boardOf(g.board).jumps.filter((j) => j.to > j.from && j.kind !== 'wormhole' && j.from > me.pos).sort((x, y) => x.from - y.from)[0];
        if (up) walk(T, up.from - me.pos); else T.steps.push({ t: 'note', pi: T.pi, text: 'No shortcut ahead' });
        break;
      }
      case 'toLastCard': {
        const prev = boardOf(g.board).cardSpaces.filter((x) => x < me.pos).at(-1);
        if (prev) walk(T, prev - me.pos);
        break;
      }
      case 'toBehindLeader': {
        const top = Math.max(0, ...others.map((i) => g.players[i].pos));
        if (top - 1 > me.pos) walk(T, top - 1 - me.pos); else T.steps.push({ t: 'note', pi: T.pi, text: "You're already up front" });
        break;
      }
      case 'repeatLast': if (me.last) walk(T, me.last); break;
      case 'behind': massMove(T, others.filter((i) => g.players[i].pos < me.pos).map((i) => [i, n])); break;
      case 'toAhead': {
        const cand = others.filter((i) => g.players[i].pos > me.pos);
        if (!cand.length) { T.steps.push({ t: 'note', pi: T.pi, text: 'Nobody ahead of you' }); break; }
        const i = cand.reduce((b, x) => (g.players[x].pos < g.players[b].pos ? x : b));
        walk(T, g.players[i].pos - me.pos);
        break;
      }
      case 'stealTurn': {
        const i = leaderIdx(g);
        if (i === T.pi) { T.steps.push({ t: 'note', pi: T.pi, text: "You're in the lead: nothing happens" }); break; }
        g.players[i].skip++; T.steps.push({ t: 'note', pi: i, text: 'Skips next turn' });
        break;
      }
      case 'nextRollDouble': me.mod = { k: 'double' }; T.steps.push({ t: 'note', pi: T.pi, text: 'Next roll ×2' }); break;
      case 'nextRollHalf': me.mod = { k: 'half' }; T.steps.push({ t: 'note', pi: T.pi, text: 'Next roll halved' }); break;
      case 'nextRollLow2': me.mod = { k: 'low2' }; T.steps.push({ t: 'note', pi: T.pi, text: 'Next turn: lower of 2 dice' }); break;
      case 'nextRollCap': me.mod = { k: 'cap', n: n || 3 }; T.steps.push({ t: 'note', pi: T.pi, text: `Next roll: ${n || 3} at most` }); break;
      case 'chooseRoll': me.mod = { k: 'choose' }; T.steps.push({ t: 'note', pi: T.pi, text: 'Next turn: pick your number' }); break;
      case 'reverseNext': me.mod = { k: 'reverse' }; T.steps.push({ t: 'note', pi: T.pi, text: 'Next move goes backward' }); break;
      default: break; // an unknown verb is skipped, so a typo in the data never breaks a game
    }
  }
}

/** The player rolled the die for a card step: work out and play the result. */
function resolveRoll(T, verb, args) {
  const g = T.g, n = Number(args[0]) || 0;
  const d = die(T.rng);
  let d2 = null, delta = 0;
  if (verb === 'gamble') delta = d % 2 === 0 ? n : -n;
  else if (verb === 'rollCheck') delta = d >= n ? Number(args[1]) || 0 : Number(args[2]) || 0;
  else if (verb === 'rollRisk') delta = d <= 3 ? -d : 0;
  else if (verb === 'rollMove') delta = d * (Number(args[0]) || 1);
  else if (verb === 'doubles') { d2 = die(T.rng); delta = d === d2 ? n : 0; }
  else if (verb === 'hiloRoll') { const hit = (Number(args[0]) === 2) === (d >= 4); delta = hit ? Number(args[1]) || 0 : -(Number(args[1]) || 0); }
  else if (verb === 'lowestRoll') {
    const rolls = g.players.map((_, i) => (i === T.pi ? d : die(T.rng)));
    const low = Math.min(...rolls);
    T.steps.push({ t: 'rolls', rolls, low });
    const losers = rolls.map((r, i) => (r === low ? i : -1)).filter((i) => i >= 0);
    massMove(T, losers.filter((i) => i !== T.pi).map((i) => [i, n]));
    if (losers.includes(T.pi)) walk(T, n);
    return { d };
  }
  T.steps.push({ t: 'gamble', pi: T.pi, d, d2, delta });
  if (delta) walk(T, delta);
  return { d, d2 };
}

function swap(T, a, b) {
  const g = T.g, A = g.players[a], B = g.players[b];
  T.steps.push({ t: 'swap', a, b, pa: A.pos, pb: B.pos });
  [A.pos, B.pos] = [B.pos, A.pos];
}

/** Close a turn: a winner, a pick to wait for, a bonus roll, or the next player. */
function finish(g, T, extra = {}) {
  const winnerIdx = g.players[T.pi].pos >= g.size ? T.pi : g.players.findIndex((p) => p.pos >= g.size);
  if (winnerIdx >= 0) T.steps.push({ t: 'win', pi: winnerIdx });
  const ev = pushEvent(g, { kind: 'turn', who: T.pi, steps: T.steps, ...extra });
  if (winnerIdx >= 0) {
    g.phase = 'over';
    g.winner = g.players[winnerIdx].id;
    g.choice = null;
    return ev;
  }
  if (T.pause) {
    const c = T.pause;
    g.phase = 'choose';
    g.choice = { who: T.pi, kind: c.kind, verb: c.verb, n: c.n, options: c.options, prompt: c.prompt, args: c.args || [], rest: c.rest.map((x) => [x.verb, ...x.args].join(' ')).join(';'), ci: c.ci, again: !!T.again };
    g.turnStartedAt = Date.now() + ev.ms;
    return ev;
  }
  g.choice = null;
  if (T.again) { g.phase = 'roll'; g.turnStartedAt = Date.now() + ev.ms + 200; return ev; }
  advance(g, ev.ms);
  return ev;
}

/** Hand the turn to the next player, passing over anyone who must skip. */
function advance(g, delay) {
  g.sixes = 0;
  const n = g.players.length;
  let wait = delay;
  for (let k = 0; k < n * 4; k++) {
    g.turn = (g.turn + 1) % n;
    const p = g.players[g.turn];
    if (p.skip <= 0) break;
    p.skip--;
    const ev = pushEvent(g, { kind: 'skip', who: g.turn }, Date.now() + wait);
    wait += ev.ms;
  }
  const p = g.players[g.turn];
  g.phase = 'roll';
  if (p.mod?.k === 'choose') {
    g.phase = 'choose';
    g.choice = { who: g.turn, kind: 'number', options: [1, 2, 3, 4, 5, 6], prompt: 'Pick your move: 1 to 6' };
  }
  g.turnStartedAt = Date.now() + wait + 300;
}

/** Apply a player's action ({type:'roll'} or {type:'choose', v}). Returns {ok, error?, ev?}. rng is injectable for tests. */
export function apply(g, cid, a, rng = fairRandom) {
  if (g.phase === 'over') return { ok: false, error: 'The game is over.' };
  const cur = current(g);
  if (cur.id !== cid) return { ok: false, error: "It's not your turn." };
  const pi = g.turn;
  if (a?.type === 'roll' && g.phase === 'choose' && g.choice?.kind === 'roll') {
    // A card asked this player to roll: the tap rolls for the card, not a move.
    const c = g.choice;
    if (c.who !== pi) return { ok: false, error: 'Nothing to roll.' };
    g.choice = null;
    const T = { g, pi, steps: [], rng, cardUsed: true, again: !!c.again };
    const { d, d2 } = resolveRoll(T, c.verb, c.args || []);
    g.dice = d;
    if (!T.pause && !won(g)) runEffect(T, parseEffect(c.rest || ''), c.ci);
    return { ok: true, ev: finish(g, T, { d, d2, cardRoll: true }) };
  }
  if (a?.type === 'roll') {
    if (g.phase !== 'roll') return { ok: false, error: 'Make your pick first.' };
    const T = { g, pi, steps: [], rng, cardUsed: false, again: false };
    const d = die(rng);
    let d2 = null, move = d, note = null;
    const mod = cur.mod;
    cur.mod = null;
    if (mod?.k === 'double') { move = d * 2; note = `×2 = ${move}`; }
    else if (mod?.k === 'half') { move = Math.ceil(d / 2); note = `Halved: ${move}`; }
    else if (mod?.k === 'low2') { d2 = die(rng); move = Math.min(d, d2); note = `Rolled ${d} and ${d2}: ${move}`; }
    else if (mod?.k === 'cap') { const cap = Number(mod.n) || 3; move = Math.min(d, cap); if (move !== d) note = `Rolled ${d}, capped: moves ${move}`; }
    else if (mod?.k === 'reverse') { move = -d; note = `Backward ${d}!`; }
    g.dice = d;
    g.rolls++;
    g.sixes = d === 6 ? (g.sixes || 0) + 1 : 0;
    if (g.sixes >= 3) {
      // Third 6 in a row: this roll doesn't count and the turn passes.
      g.sixes = 0;
      T.steps.push({ t: 'note', pi, text: 'Third 6 in a row! It doesn\'t count' });
      return { ok: true, ev: finish(g, T, { d, d2, voided: true }) };
    }
    cur.last = Math.abs(move);
    if (note) T.steps.push({ t: 'note', pi, text: note });
    walk(T, move, { dice: true });
    if (d === 6 && !T.again) { T.again = true; T.steps.push({ t: 'note', pi, text: 'Rolled a 6: roll again!' }); }
    return { ok: true, ev: finish(g, T, { d, d2, mv: move }) };
  }
  if (a?.type === 'choose') {
    const c = g.choice;
    if (g.phase !== 'choose' || !c || c.who !== pi) return { ok: false, error: 'Nothing to pick.' };
    const v = Number(a.v);
    if (c.kind === 'roll') return { ok: false, error: 'Tap the die to roll.' };
    if (!c.options.includes(v)) return { ok: false, error: 'Pick one of the choices.' };
    g.choice = null;
    if (c.kind === 'number') {
      const T = { g, pi, steps: [], rng, cardUsed: false, again: false };
      cur.mod = null;
      g.dice = v;
      g.rolls++;
      cur.last = v;
      walk(T, v, { dice: true });
      return { ok: true, ev: finish(g, T, { d: v, picked: true }) };
    }
    const T = { g, pi, steps: [], rng, cardUsed: true, again: !!c.again };
    if (c.kind === 'card') playCard(T, v);
    else if (c.kind === 'hilo') {
      const args = [v, c.n];
      T.pause = { kind: 'roll', verb: 'hiloRoll', n: c.n, args, options: [0], prompt: rollPrompt('hiloRoll', args), rest: parseEffect(c.rest || ''), ci: c.ci };
      T.steps.push({ t: 'note', pi, text: v === 2 ? 'Guessed high!' : 'Guessed low!' });
    }
    else {
      const me = g.players[pi];
      if (c.verb === 'pickPlayer') massMove(T, [[v, c.n]]);
      else if (c.verb === 'pickPlayerBoth') { massMove(T, [[v, c.n]]); walk(T, c.n); }
      else if (c.verb === 'pickSkip') { g.players[v].skip++; T.steps.push({ t: 'note', pi: v, text: 'Skips next turn' }); }
      else if (c.verb === 'swapAny' && g.players[v].pos !== me.pos) swap(T, pi, v);
      else if (c.verb === 'giftShield') { g.players[v].shield = true; T.steps.push({ t: 'note', pi: v, text: '🛡️ Shield up' }); }
      if (!T.pause) runEffect(T, parseEffect(c.rest || ''), c.ci);
    }
    return { ok: true, ev: finish(g, T, { chose: v, ck: c.kind }) };
  }
  return { ok: false, error: 'Unknown action.' };
}

// ---------- bots ----------

/** Where a token ends after landing on x, following jumps only. */
function settleAt(g, x) {
  const board = boardOf(g.board);
  let last = null;
  for (let k = 0; k < 6; k++) { const j = jumpAt(board, x, last === 'wormhole'); if (!j) break; x = j.to; last = j.kind; }
  return x;
}

/** Rough value of a card for whoever plays it. */
export function cardValue(g, ci) {
  let v = 0;
  for (const { verb, args } of parseEffect(boardOf(g.board).cards[ci].effect)) {
    const n = Number(args[0]) || 0;
    if (verb === 'move' || verb === 'everyone') v += n;
    else if (verb === 'skip') v -= 4;
    else if (verb === 'again') v += 3.5;
    else if (verb === 'shield' || verb === 'nextRollDouble' || verb === 'chooseRoll') v += 2.5;
    else if (/^nextRoll|^reverse/.test(verb)) v -= 2;
    else if (verb === 'all' || verb === 'ahead') v -= n / 2;
    else if (verb === 'behind') v -= n / 3;
    else if (verb === 'rollMove') v += 3.5 * (n || 1);
    else if (verb === 'doubles') v += n / 6;
    else if (verb === 'toAhead' || verb === 'stealTurn') v += 3;
    else if (/^pick|nextPlayerSkip|toNextShortcut|toBehindLeader|repeatLast/.test(verb)) v += 3;
  }
  return v;
}

/** The bot's action for the current turn (bots, away players, Auto, and time-outs). */
export function botMove(g) {
  if (g.phase === 'roll') return { type: 'roll' };
  if (g.phase !== 'choose' || !g.choice) return null;
  const c = g.choice, me = g.players[c.who];
  if (c.kind === 'roll') return { type: 'roll' };
  if (c.kind === 'hilo') return { type: 'choose', v: Math.random() < 0.5 ? 1 : 2 };
  let best = c.options[0], bs = -Infinity;
  for (const o of c.options) {
    let s;
    if (c.kind === 'number') {
      const x = me.pos + o;
      s = x > g.size ? (g.exact ? me.pos : g.size) : settleAt(g, x);
      if (boardOf(g.board).traps.includes(s)) s -= 3;
    } else if (c.kind === 'card') s = cardValue(g, o);
    else {
      const p = g.players[o];
      if (c.verb === 'pickPlayerBoth' || c.verb === 'giftShield') s = -p.pos; // give the one furthest behind a hand
      else if (c.verb === 'swapAny') s = p.pos - me.pos;
      else s = p.pos; // hold back the leader
    }
    s += Math.random() * 0.01;
    if (s > bs) { bs = s; best = o; }
  }
  return { type: 'choose', v: best };
}

/** Rank players for the end screen: the winner, then by space. */
export function standings(g) {
  return g.players
    .map((p, i) => ({ id: p.id, name: p.name, color: p.color, pos: p.pos, i }))
    .sort((a, b) => (a.id === g.winner ? -1 : b.id === g.winner ? 1 : b.pos - a.pos || a.i - b.i));
}

// ---------- board geometry (shared by the board drawing and the tokens) ----------

/** Center of square n on a grid board (1000 x 1000), row 1 at the bottom, zig-zagging up. */
export function cellXY(board, n) {
  const cols = board.cols || 10;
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

// Path boards: the track is a curve, and the spaces sit at equal distances along it.
function sampleEven(d, n) {
  const L = [0];
  for (let i = 1; i < d.length; i++) L.push(L[i - 1] + Math.hypot(d[i][0] - d[i - 1][0], d[i][1] - d[i - 1][1]));
  const tot = L[L.length - 1], o = [];
  let k = 0;
  for (let i = 0; i < n; i++) {
    const t = (tot * i) / (n - 1);
    while (k < L.length - 2 && L[k + 1] < t) k++;
    const s = (t - L[k]) / (L[k + 1] - L[k] || 1), a = d[k], b = d[k + 1];
    o.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s]);
  }
  return o;
}
function catmull(p, st) {
  const o = [];
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[i - 1] || p[i], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2] || p2;
    for (let t = 0; t < st; t++) {
      const u = t / st, u2 = u * u, u3 = u2 * u;
      o.push([0, 1].map((c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * u + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * u2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * u3)));
    }
  }
  o.push(p[p.length - 1]);
  return o;
}
const TRACKS = {
  // a trail spiraling 2.5 times in to the clearing in the middle
  wildwood: () => {
    const d = [];
    for (let i = 0; i <= 3000; i++) { const t = i / 3000, th = Math.PI * 0.62 + t * Math.PI * 2 * 2.5, r = 452 - t * 212 + 8 * Math.sin(t * 60); d.push([500 + r * Math.cos(th), 500 + r * Math.sin(th) * 0.97]); }
    return d;
  },
  // a route winding up and down the sky
  starfall: () => catmull([[70, 945], [300, 965], [520, 905], [740, 960], [935, 905], [950, 780], [790, 735], [600, 775], [420, 735], [250, 785], [75, 760], [55, 630], [190, 590], [300, 650], [330, 520], [200, 440], [65, 400], [60, 250], [210, 265], [350, 210], [390, 80], [560, 55], [720, 105], [880, 55], [960, 175], [880, 290], [740, 250], [650, 320], [800, 380], [945, 430], [930, 560], [800, 610]], 40),
};
const _geo = {};
/** {line: dense points along the track, pts: space n -> pts[n - 1] = [x, y]} for a path board. */
export function trackOf(board) {
  if (!_geo[board.id]) { const line = TRACKS[board.id](); _geo[board.id] = { line, pts: sampleEven(line, board.size) }; }
  return _geo[board.id];
}

/** Center of space n on any board, plus the space's rough size. */
export function spaceXY(board, n) {
  if (board.kind === 'grid') return cellXY(board, n);
  const [x, y] = trackOf(board).pts[Math.max(1, Math.min(board.size, n)) - 1];
  return { x, y, w: 40, h: 40 };
}
