// Stat Attack: the rules, as plain functions over a game object (no DOM, no network).
// The host runs these. Times and randomness are passed in so the rules can be tested.

import { DECKS, cardsRev, deckSig, isLow } from './decks.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const T = {
  deal: 3200,     // the deal animation
  reveal: 5000,   // all cards stay face up after a pick
  offline: 4000,  // an offline chooser's pick is made for them after this
};
export const PICK_SECS = [10, 15, 20];
export const LIMITS = [0, 5, 10, 15]; // minutes, 0 = no time limit
export const LEVELS = ['easy', 'normal', 'hard'];
export const DEFAULTS = { deck: 'myth', pickSec: 15, limit: 10, level: 'normal', total: 4 };

/** A fair whole number from 0 to n - 1, using the browser's crypto random source when it has one. */
export function fairInt(n) {
  if (n <= 1) return 0;
  const c = globalThis.crypto;
  if (!c?.getRandomValues) return Math.floor(Math.random() * n);
  const b = new Uint32Array(1);
  const lim = Math.floor(0x100000000 / n) * n; // drop the uneven tail so every value is equally likely
  do c.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
}

export function shuffle(a, rint = fairInt) {
  for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------- deck maths ----------
const pctCache = {};
/**
 * For each card and stat: the share of the other cards in the deck that this value beats (ties count half).
 * On a stat where the lowest number wins (like Rank), a smaller number beats a bigger one.
 */
export function percentiles(deck) {
  if (pctCache[deck]?.rev === cardsRev()) return pctCache[deck].data;
  const cards = DECKS[deck].cards;
  const n = cards.length;
  const out = cards.map((c) => c.s.map((v, s) => {
    const low = isLow(deck, s);
    let beat = 0;
    for (const o of cards) { if (o === c) continue; if (low ? o.s[s] > v : o.s[s] < v) beat += 1; else if (o.s[s] === v) beat += 0.5; }
    return beat / Math.max(1, n - 1);
  }));
  pctCache[deck] = { rev: cardsRev(), data: out };
  return out;
}
/** The card's stats from strongest to weakest, judged against the rest of its deck. */
export function statOrder(deck, idx) {
  const p = percentiles(deck)[idx];
  return p.map((x, s) => [x, s]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map((x) => x[1]);
}
export const bestStat = (deck, idx) => statOrder(deck, idx)[0];

// ---------- deck size and tier split ----------
/** Share of the deck for tiers 0 to 3; the bottom tier takes whatever is left. */
export const TIER_SHARE = [0.04, 0.10, 0.20, 0.28];
export const TARGET_CARDS = 36;
/**
 * How big a game's deck is and how many cards come from each tier.
 * A 36-card pack shared evenly: cards per player = 36 / players, rounded down, so everyone gets the same
 * number. The few cards left over (1, 1 and 4 with 5, 7 and 8 players) start in the middle pile, so the
 * first player to win a round takes them. Tier counts = round(36 x share), the top tier at least 1, and the
 * bottom tier takes the rest.
 */
export function deckPlan(players) {
  const n = Math.max(1, Math.floor(players) || 1);
  const perPlayer = Math.max(1, Math.floor(TARGET_CARDS / n));
  const size = Math.max(TARGET_CARDS, n * perPlayer);
  const extra = size - n * perPlayer;
  const counts = TIER_SHARE.map((sh) => Math.round(size * sh));
  counts[0] = Math.max(1, counts[0]);
  counts.push(size - counts.reduce((a, b) => a + b, 0));
  return { perPlayer, size, extra, counts };
}
/** Card indexes in a deck's pool, grouped by tier. */
const tierCache = {};
export function poolByTier(deck) {
  if (tierCache[deck]?.rev !== cardsRev()) {
    const by = [[], [], [], [], []];
    DECKS[deck].cards.forEach((c, i) => by[c.r].push(i));
    tierCache[deck] = { rev: cardsRev(), data: by };
  }
  return tierCache[deck].data;
}

const tierOf = (g, idx) => DECKS[g.deck].cards[idx].r;
const killerOf = (g, idx) => !!DECKS[g.deck].cards[idx].gk;
const valueOf = (g, idx, stat) => DECKS[g.deck].cards[idx].s[stat];

// ---------- game ----------
export const active = (g) => g.players.filter((p) => g.stacks[p.id].length > 0).map((p) => p.id);
export const counts = (g) => Object.fromEntries(g.players.map((p) => [p.id, g.stacks[p.id].length]));

/**
 * A new game. A deck is drawn at random from the pool, tier by tier, using deckPlan.
 * Each tier's cards are shuffled and dealt around the table, carrying on from where the last tier stopped,
 * so everyone ends with the same number of cards and a similar mix of tiers.
 */
export function newGame(seats, settings, now, { rint = fairInt } = {}) {
  const deck = DECKS[settings.deck] ? settings.deck : DEFAULTS.deck;
  const players = seats.map((s) => ({ id: s.id, name: s.name, bot: !!s.bot }));
  const n = players.length;
  const plan = deckPlan(n);
  const stacks = Object.fromEntries(players.map((p) => [p.id, []]));
  const drawn = [];
  let seat = rint(n);
  // Shuffle each tier. If a tier in the card list is too small, the shortfall comes from the tier below
  // (or above, at the bottom), so the deck is always the right size.
  const pools = poolByTier(deck).map((ids) => shuffle(ids.slice(), rint));
  const want = plan.counts.slice();
  for (let t = 0; t < 5; t++) {
    const short = want[t] - pools[t].length;
    if (short > 0) { want[t] -= short; const to = t < 4 ? t + 1 : 3; want[to] += short; }
  }
  for (let t = 3; t >= 0; t--) { const short = want[t + 1] - pools[t + 1].length; if (short > 0) { want[t + 1] -= short; want[t] += short; } }
  const mid = [];
  pools.forEach((ids, t) => {
    const pick = ids.slice(0, Math.max(0, want[t]));
    for (const idx of pick) {
      // Deal round the table until every hand is full; the leftovers go to the middle for the first winner.
      if (drawn.length < plan.size - plan.extra) { stacks[players[seat].id].push(idx); seat = (seat + 1) % n; }
      else mid.push(idx);
      drawn.push(idx);
    }
  });
  // Each hand is shuffled once, then played from the top in order, like a real pile of trump cards.
  for (const p of players) shuffle(stacks[p.id], rint);
  const pickMs = (PICK_SECS.includes(+settings.pickSec) ? +settings.pickSec : DEFAULTS.pickSec) * 1000;
  const limit = LIMITS.includes(+settings.limit) ? +settings.limit : DEFAULTS.limit;
  return {
    gid: Math.random().toString(36).slice(2, 10),
    deck, players, stacks,
    mid,            // the middle pile: tied cards, and at the start any leftovers from the deal
    dealt: plan.perPlayer,
    size: plan.size,
    split: plan.counts,
    drawn,
    sig: deckSig(deck), // fingerprint of the card list, so players can check theirs matches the host's
    chooser: players[rint(n)].id,
    round: 0,
    phase: 'deal', phaseAt: now, ends: now + T.deal, dur: T.deal,
    pickMs,
    limit,
    gameEnds: limit ? now + T.deal + limit * 60000 : 0,
    top: {},
    stat: null,
    wins: Object.fromEntries(players.map((p) => [p.id, 0])),
    out: [],        // {id, round} in the order players ran out of cards
    last: null,     // the most recent round's result
    log: [],        // short history: {round, stat, winner, n}
    result: null,
    level: LEVELS.includes(settings.level) ? settings.level : DEFAULTS.level,
    ulta: {},       // id -> the round that player used their one Ulta in
  };
}

/** Real trump-card play: everyone still in plays the top card of their pile. Won cards go to the bottom. */
function startRound(g, now) {
  g.round += 1;
  g.top = {};
  for (const id of active(g)) g.top[id] = g.stacks[id][0];
  if (!g.stacks[g.chooser]?.length) g.chooser = nextActive(g, g.chooser);
  g.stat = null;
  g.phase = 'pick'; g.phaseAt = now; g.dur = g.pickMs; g.ends = now + g.pickMs;
}

function nextActive(g, from) {
  const ids = g.players.map((p) => p.id);
  const i = ids.indexOf(from);
  for (let k = 1; k <= ids.length; k++) { const id = ids[(i + k) % ids.length]; if (g.stacks[id].length) return id; }
  return from;
}

/**
 * Compare the revealed cards on one stat and move the cards.
 * The highest number wins, or the lowest on a stat like Rank. An Ulta call flips that for this round.
 * A Giant Killer card beats any top-tier card on the table, whatever the stat.
 */
export function resolve(g, stat, now, { ulta = false } = {}) {
  const ids = Object.keys(g.top).filter((id) => g.stacks[id].includes(g.top[id]));
  const vals = Object.fromEntries(ids.map((id) => [id, valueOf(g, g.top[id], stat)]));
  const low = isLow(g.deck, stat) !== !!ulta;
  const best = (low ? Math.min : Math.max)(...ids.map((id) => vals[id]));
  const leaders = ids.filter((id) => vals[id] === best);
  let winner = leaders.length === 1 ? leaders[0] : null;
  let legend = false;
  let giant = null;
  const killers = ids.filter((id) => killerOf(g, g.top[id]));
  const felled = ids.filter((id) => tierOf(g, g.top[id]) === 0 && !killers.includes(id));
  if (killers.length === 1 && felled.length) { winner = killers[0]; giant = felled; }
  if (!winner) {
    const tops = leaders.filter((id) => tierOf(g, g.top[id]) === 0);
    if (tops.length === 1) { winner = tops[0]; legend = true; } // a top-tier card wins any tie it is part of
  }
  const revealed = Object.fromEntries(ids.map((id) => [id, g.top[id]]));
  for (const id of ids) { const st = g.stacks[id]; st.splice(st.indexOf(g.top[id]), 1); }
  const cards = ids.map((id) => g.top[id]);
  const res = { round: g.round, stat, chooser: g.chooser, cards: revealed, vals, winner, tie: !winner, leaders, legend, low, ulta: !!ulta, giant, gained: [], bonus: [], outNow: [] };
  if (winner) {
    // The winner's own card goes under their pile first, then the cards they won, then the middle pile.
    const won = [g.top[winner], ...cards.filter((c) => c !== g.top[winner])];
    res.gained = won;
    res.bonus = g.mid.slice();
    g.stacks[winner].push(...won, ...g.mid);
    g.mid = [];
    g.wins[winner] += 1;
  } else {
    g.mid.push(...cards);
  }
  for (const id of ids) if (!g.stacks[id].length) { g.out.push({ id, round: g.round }); res.outNow.push(id); }
  // Everyone ran out on a tie: the chooser takes the middle pile.
  if (!active(g).length && g.mid.length) {
    const id = g.chooser;
    g.stacks[id].push(...g.mid); res.bonus = g.mid.slice(); g.mid = [];
    g.out = g.out.filter((o) => o.id !== id);
    res.outNow = res.outNow.filter((x) => x !== id);
    res.winner = id; res.tie = false; res.rescue = true;
  }
  // Real trump-card rules: the winner calls the next stat. On a tie the same player calls again
  // (and the next winner takes the middle pile). Anyone out of cards passes the call clockwise.
  g.chooser = res.winner || res.chooser;
  if (!g.stacks[g.chooser]?.length) g.chooser = nextActive(g, g.chooser);
  res.next = g.chooser;
  g.last = res;
  g.log.push({ round: g.round, stat, winner: res.winner, n: res.gained.length + res.bonus.length, ulta: res.ulta ? res.chooser : null, giant: !!giant });
  if (g.log.length > 60) g.log.shift();
  g.stat = stat;
  g.phase = 'reveal'; g.phaseAt = now; g.dur = T.reveal; g.ends = now + T.reveal;
  return res;
}

function finish(g, why, now) {
  g.phase = 'over'; g.phaseAt = now; g.ends = now; g.dur = 1;
  g.result = why; // 'all' (one player holds every card) or 'time'
}

/** Apply a player's action. Returns an error message, or '' when it worked. */
export function act(g, cid, a, ctx = {}) {
  const now = ctx.now ?? Date.now();
  if (!a || typeof a !== 'object') return 'Bad action';
  if (a.type === 'pick') {
    if (g.phase !== 'pick') return 'Not now';
    if (cid !== g.chooser) return "It's not your pick";
    if (a.round !== undefined && a.round !== g.round) return 'Too late';
    const s = Number(a.stat);
    if (!Number.isInteger(s) || s < 0 || s >= DECKS[g.deck].stats.length) return 'Pick a stat';
    const ulta = a.ulta === true;
    if (ulta) {
      g.ulta = g.ulta || {};
      if (g.ulta[cid]) return 'Your Ulta is used up';
      g.ulta[cid] = g.round;
    }
    resolve(g, s, now, { ulta });
    return '';
  }
  return 'Unknown action';
}

/** Move time forward: deal, timeouts, offline choosers and the end of the game. Returns true if anything changed. */
export function tick(g, ctx = {}) {
  const now = ctx.now ?? Date.now();
  const online = ctx.online;
  if (g.phase === 'over') return false;
  if (g.phase === 'deal') {
    if (now < g.ends) return false;
    startRound(g, now);
    return true;
  }
  if (g.phase === 'pick') {
    const away = online && !online.has(g.chooser) && now - g.phaseAt >= T.offline;
    if (now < g.ends && !away) return false;
    resolve(g, bestStat(g.deck, g.top[g.chooser]), now); // the game picks the chooser's strongest stat
    g.last.auto = true;
    return true;
  }
  if (g.phase === 'reveal') {
    if (now < g.ends) return false;
    const left = active(g);
    if (left.length <= 1) {
      // The last player standing also collects whatever is left in the middle pile.
      if (left.length === 1 && g.mid.length) { g.stacks[left[0]].push(...g.mid); g.mid = []; }
      finish(g, 'all', now);
      return true;
    }
    if (g.gameEnds && now >= g.gameEnds) { finish(g, 'time', now); return true; }
    startRound(g, now);
    return true;
  }
  return false;
}

/** Final ranking: most cards, then most rounds won, then whoever lasted longest. */
export function standings(g) {
  const outRound = Object.fromEntries(g.out.map((o) => [o.id, o.round]));
  const rows = g.players.map((p) => ({ id: p.id, name: p.name, bot: p.bot, cards: g.stacks[p.id].length, wins: g.wins[p.id], outRound: outRound[p.id] ?? null }));
  rows.sort((a, b) => b.cards - a.cards || b.wins - a.wins || (b.outRound ?? 1e9) - (a.outRound ?? 1e9));
  return rows;
}

/** Fun facts for the results screen. */
export function highlights(g) {
  const out = [];
  const big = [...g.log].filter((l) => l.winner).sort((a, b) => b.n - a.n)[0];
  if (big) out.push({ icon: '🏆', name: 'Biggest haul', id: big.winner, why: `${big.n} cards in round ${big.round}` });
  const wins = g.players.map((p) => [p.id, g.wins[p.id]]).sort((a, b) => b[1] - a[1]);
  if (wins[0] && wins[0][1]) out.push({ icon: '⚔️', name: 'Most rounds won', id: wins[0][0], why: `${wins[0][1]} rounds` });
  const gk = g.log.filter((l) => l.giant && l.winner);
  if (gk.length) out.push({ icon: '🗡️', name: 'Giant Killer', id: gk[0].winner, why: `toppled a top card in round ${gk[0].round}` });
  const ul = g.log.filter((l) => l.ulta && l.winner === l.ulta).sort((a, b) => b.n - a.n)[0];
  if (ul) out.push({ icon: '🔄', name: 'Best Ulta', id: ul.winner, why: `${ul.n} cards in round ${ul.round}` });
  return out;
}
