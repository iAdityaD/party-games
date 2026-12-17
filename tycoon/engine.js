// Tycoon Town rules engine: a property-trading board game. Pure state, no DOM.
//
// Standard rules:
//   - Everyone starts with ₹1500. Roll two dice and move; pass or land on Start to collect ₹200.
//   - Doubles roll again; a third double in one turn sends you to Lockup.
//   - Land on an unowned property and buy it at its price, or it goes to auction
//     where everyone (you too) can bid.
//   - Land on someone else's property and pay rent. A full colour set doubles
//     the rent of its unbuilt streets. Houses and hotels raise it a lot more.
//     Stations charge 25/50/100/200 for 1-4 owned; utilities 4x the roll, or 10x with both.
//   - Build on a full colour set with no mortgages, evenly (one house per street
//     before a second on any), from a bank of 32 houses and 12 hotels.
//     Sell buildings back at half price, evenly.
//   - Mortgage unbuilt property for half its price; lift the mortgage for that plus 10%.
//     Mortgaged property collects no rent.
//   - Lockup: pay ₹50, use a Leave Lockup Free card, or roll for doubles. After three
//     failed rolls you pay ₹50 and move by the roll. You still collect rent there.
//   - Trade property, cash and cards on your turn. Mortgaged property passes on
//     mortgaged; the new owner pays the bank 10% of its mortgage at once.
//   - If you owe more than you have, sell buildings and mortgage until you can pay,
//     or go bankrupt: everything goes to the player you owe (or back to the bank).
//   - Last player standing wins. With a time limit, the richest player (cash plus
//     property and buildings at cost, mortgaged property at half) wins when it runs out.
// Houses rule options: taxes and fines into a Chill Zone pot that whoever lands there collects.

import { SPACES, GROUPS, GROUP_SPACES, PROPS, STATIONS, UTILITIES, JAIL, DECKS } from './board.js';
export { SPACES, GROUPS, GROUP_SPACES, PROPS, STATIONS, UTILITIES, JAIL, DECKS };

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS = 2;
export const START_CASH = 1500;
export const GO_PAY = 200;
export const JAIL_FINE = 50;
export const HOUSES = 32;
export const HOTELS = 12;
export const TURN_MS = 30000;
export const AUCTION_MS = 10000; // the first bid window
export const BID_MS = 6000; // every bid gives everyone at least this long to answer
export const TRADE_MS = 40000;
export const TRADES_PER_TURN = 3;
export const STEP_MS = 170;
export const CARD_MS = 3400;
export const BANK = -1;
export const POT = -2;
export const COLORS = ['#e63946', '#2f6fdf', '#2a9d4b', '#f4b400', '#8e44ad', '#ff7a1a', '#0fb5c4', '#ff4fa3'];
export const COLOR_NAMES = ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Orange', 'Teal', 'Pink'];
export const TOKENS = ['🛺', '🚕', '🏍️', '🚲', '🚂', '⛵', '🚁', '🛸'];
export const LIMITS = [0, 30, 45, 60, 90]; // minutes; 0 = play until one player is left
export const DEFAULT_LIMIT = 45;

export const space = (i) => SPACES[i];
export const isProp = (i) => !!SPACES[i]?.price;
export const mortgageValue = (i) => SPACES[i].price / 2;
export const unmortgageCost = (i) => Math.ceil((SPACES[i].price / 2) * 1.1);
export const houseCost = (i) => GROUPS[SPACES[i].group]?.house || 0;

/** A fair die from the secure random source (rejection sampling keeps every face at 1 in 6). */
export function fairRandom() {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) return Math.random();
  const b = new Uint8Array(1);
  do c.getRandomValues(b); while (b[0] >= 252);
  return (b[0] % 6 + 0.5) / 6;
}
const die = (rng) => 1 + Math.floor(rng() * 6);
function shuffled(n, rng) {
  const d = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}

export function newGame(seats, settings = {}, now = Date.now(), rng = Math.random) {
  const cash = Number(settings.cash) || START_CASH;
  const limit = LIMITS.includes(Number(settings.limit)) ? Number(settings.limit) : DEFAULT_LIMIT;
  const players = seats.map((s, i) => ({ id: s.id, name: s.name, bot: !!s.bot, color: i % COLORS.length, cash, pos: 0, jail: 0, out: false, cards: [], auto: false }));
  return {
    gid: Math.random().toString(36).slice(2, 9),
    players,
    own: SPACES.map((s) => (s.price ? { o: -1, h: 0, m: false } : null)),
    turn: Math.floor(rng() * players.length),
    phase: 'roll', // roll | buy | auction | done | debt | trade | over
    dice: [1, 1],
    doubles: 0,
    again: false, // the current player rolled doubles and rolls again after this
    offer: null, // the space the current player may buy
    auction: null, // { sp, bid, by, ends, out: [pi] }
    trade: null, // { from, to, give, get, ends, back }
    debts: [], // [{ pi, to, amt, why }] paid in order
    resume: null, // what happens once the debts are paid
    decks: { surprise: shuffled(DECKS.surprise.cards.length, rng), fund: shuffled(DECKS.fund.cards.length, rng) },
    card: null,
    pot: 0,
    settings: { limit, pot: !!settings.pot, cash, fast: !!settings.fast },
    startedAt: now,
    endsAt: limit ? now + limit * 60000 : 0,
    turns: 0,
    tradesThisTurn: 0,
    events: [],
    seq: 0,
    log: [],
    actAt: now + 600,
    winner: null,
    overReason: null,
  };
}

export const current = (g) => g.players[g.turn];
export const alive = (g) => g.players.filter((p) => !p.out);
export const ownerOf = (g, i) => (g.own[i] ? g.own[i].o : -1);

/** Who has to act now (for timers and bots). Auctions take bids from everyone, so they have no single actor. */
export function actor(g) {
  if (g.phase === 'debt') return g.debts[0]?.pi ?? -1;
  if (g.phase === 'trade') return g.trade?.to ?? -1;
  if (g.phase === 'roll' || g.phase === 'buy' || g.phase === 'done') return g.turn;
  return -1;
}

// ---------- ownership helpers ----------
export const groupOf = (i) => SPACES[i].group;
export function ownsSet(g, pi, group) { return GROUP_SPACES[group].every((i) => g.own[i].o === pi); }
export function countIn(g, pi, group) { return GROUP_SPACES[group].filter((i) => g.own[i].o === pi).length; }
export function housesLeft(g) { return HOUSES - g.own.reduce((n, o) => n + (o && o.h < 5 ? o.h : 0), 0); }
export function hotelsLeft(g) { return HOTELS - g.own.reduce((n, o) => n + (o && o.h === 5 ? 1 : 0), 0); }
export const propsOf = (g, pi) => PROPS.filter((i) => g.own[i].o === pi);
const groupBuilt = (g, group) => GROUP_SPACES[group].some((i) => g.own[i].h > 0);

/** Rent the owner of space i charges. dice = the mover's roll; opts.double for card trips to a station; opts.ten for card trips to a utility. */
export function rentFor(g, i, dice = 7, opts = {}) {
  const s = SPACES[i], o = g.own[i];
  if (!o || o.o < 0 || o.m) return 0;
  if (s.type === 'street') {
    if (o.h > 0) return s.rent[o.h];
    return ownsSet(g, o.o, s.group) ? s.rent[0] * 2 : s.rent[0];
  }
  if (s.type === 'station') return 25 * 2 ** (countIn(g, o.o, 'station') - 1) * (opts.double ? 2 : 1);
  if (s.type === 'utility') return dice * (opts.ten || countIn(g, o.o, 'utility') === 2 ? 10 : 4);
  return 0;
}

/** Cash plus everything at cost: property at price (half when mortgaged), buildings at what they cost. */
export function netWorth(g, pi) {
  let v = g.players[pi].cash;
  for (const i of PROPS) {
    const o = g.own[i];
    if (o.o !== pi) continue;
    v += o.m ? SPACES[i].price / 2 : SPACES[i].price;
    v += o.h * houseCost(i);
  }
  return v;
}

/** The most cash the player could raise by selling every building and mortgaging everything. */
export function raisable(g, pi) {
  let v = g.players[pi].cash;
  for (const i of PROPS) {
    const o = g.own[i];
    if (o.o !== pi) continue;
    v += (o.h * houseCost(i)) / 2;
    if (!o.m) v += mortgageValue(i);
  }
  return v;
}

export function canBuild(g, pi, i) {
  const s = SPACES[i], o = g.own[i];
  if (!o || s.type !== 'street' || o.o !== pi || o.h >= 5) return false;
  if (!ownsSet(g, pi, s.group)) return false;
  const grp = GROUP_SPACES[s.group];
  if (grp.some((j) => g.own[j].m)) return false;
  if (o.h > Math.min(...grp.map((j) => g.own[j].h))) return false;
  if (o.h < 4 ? housesLeft(g) < 1 : hotelsLeft(g) < 1) return false;
  return g.players[pi].cash >= houseCost(i);
}
export function canSell(g, pi, i) {
  const o = g.own[i];
  if (!o || o.o !== pi || o.h <= 0) return false;
  return o.h >= Math.max(...GROUP_SPACES[SPACES[i].group].map((j) => g.own[j].h));
}
export function canMortgage(g, pi, i) {
  const o = g.own[i];
  return !!o && o.o === pi && !o.m && !groupBuilt(g, SPACES[i].group);
}
export function canUnmortgage(g, pi, i) {
  const o = g.own[i];
  return !!o && o.o === pi && o.m && g.players[pi].cash >= unmortgageCost(i);
}
/** May property i change hands in a trade? (No buildings anywhere in its colour set.) */
export function tradable(g, pi, i) {
  const o = g.own[i];
  return !!o && o.o === pi && !groupBuilt(g, SPACES[i].group);
}

// ---------- events and log ----------

/** Each line of event text stays on screen at least this long, so people can read it. */
export const HOLD_MS = 1300;
export const HOLD_FAST_MS = 650;
const TEXT_STEPS = new Set(['dice', 'move', 'tele', 'buy', 'sold', 'auction', 'nosale', 'card', 'build', 'sell', 'mort', 'bankrupt', 'trade', 'free', 'win']);
/** Does this step put a new line of text in the message bar? (The client's stepText mirrors this.) */
// Money moves that already have their own line (a buy, a build, a card...) stay quiet.
const QUIET_CASH = /^(Bought |Build$|Sold building$|Mortgage$|Lift mortgage$|Mortgage interest$|Auction$|Trade$|Bankrupt$|Card$|Repairs$|Birthday$)/;
export function stepHasText(s) {
  return TEXT_STEPS.has(s.t) || (s.t === 'cash' && !!s.why && !QUIET_CASH.test(s.why));
}

/** How long clients need to animate an event (the host paces bots and timers with it). */
export function animMs(g, ev) {
  const f = g.settings.fast;
  const hold = f ? HOLD_FAST_MS : HOLD_MS;
  let ms = 120;
  let cash = 0;
  let seg = -1; // time since the current line of text went up, -1 before the first one
  for (const s of ev.steps || []) {
    if (stepHasText(s)) {
      if (seg >= 0 && seg < hold) ms += hold - seg;
      seg = 0;
    }
    let d;
    if (s.t === 'dice') d = f ? 350 : 900;
    else if (s.t === 'move') d = f ? 320 : Math.abs(s.n) * STEP_MS + 180;
    else if (s.t === 'tele') d = f ? 320 : 950;
    else if (s.t === 'cash') d = cash++ < 3 ? (f ? 180 : 650) : 0;
    else if (s.t === 'buy' || s.t === 'sold') d = f ? 350 : 1100;
    else if (s.t === 'card') d = f ? 1800 : CARD_MS;
    else if (s.t === 'bankrupt') d = f ? 600 : 1600;
    else if (s.t === 'trade') d = f ? 500 : 1400;
    else if (s.t === 'win') d = 1500;
    else if (s.t === 'build' || s.t === 'sell' || s.t === 'mort') d = f ? 150 : 420;
    else d = f ? 200 : 650; // jail, free, note, auction, nosale
    ms += d;
    if (seg >= 0) seg += d;
  }
  if (seg >= 0 && seg < hold) ms += hold - seg;
  return ms;
}

function pushEvent(g, ev, now) {
  ev.n = ++g.seq;
  ev.at = now;
  ev.ms = animMs(g, ev);
  g.events.push(ev);
  if (g.events.length > 12) g.events.shift();
  return ev;
}
function log(g, text) {
  g.log.push(text);
  if (g.log.length > 30) g.log.shift();
}
const nm = (g, pi) => (pi === BANK ? 'the bank' : pi === POT ? 'the Chill Zone pot' : g.players[pi].name);
const money = (n) => '₹' + n;

// ---------- money ----------
function transfer(g, T, from, to, amt, why = '') {
  if (amt <= 0) return;
  if (from >= 0) g.players[from].cash -= amt;
  else if (from === POT) g.pot -= amt;
  if (to >= 0) g.players[to].cash += amt;
  else if (to === POT) g.pot += amt;
  T.steps.push({ t: 'cash', from, to, amt, why });
}
const feeTo = (g) => (g.settings.pot ? POT : BANK);

/** Charge a player; if they can't pay right now the debt waits in line until they raise the money. */
function charge(g, T, pi, to, amt, why) {
  if (amt <= 0 || g.players[pi].out) return;
  if (!g.debts.some((d) => d.pi === pi) && g.players[pi].cash >= amt) transfer(g, T, pi, to, amt, why);
  else g.debts.push({ pi, to, amt, why });
}

// ---------- moving ----------
function walk(g, T, pi, n) {
  const p = g.players[pi];
  const from = p.pos;
  const to = (((from + n) % 40) + 40) % 40;
  const pass = n > 0 && from + n >= 40;
  p.pos = to;
  T.steps.push({ t: 'move', pi, from, to, n });
  if (pass) { transfer(g, T, BANK, pi, GO_PAY, 'Start'); log(g, `${p.name} passed Start: +${money(GO_PAY)}`); }
}
function walkTo(g, T, pi, dest) { walk(g, T, pi, (dest - g.players[pi].pos + 40) % 40 || 40); }
function toJail(g, T, pi) {
  const p = g.players[pi];
  T.steps.push({ t: 'tele', pi, from: p.pos, to: JAIL });
  T.steps.push({ t: 'jail', pi });
  p.pos = JAIL;
  p.jail = 1;
  T.jailed = true;
  if (pi === g.turn) g.doubles = 0;
  log(g, `${p.name} went to Lockup`);
}

/** What happens on the space the player just reached. */
function land(g, T, pi, dice, opts = {}) {
  const p = g.players[pi];
  const s = SPACES[p.pos];
  if (s.price) {
    const o = g.own[s.i];
    if (o.o < 0) { T.offer = s.i; return; }
    if (o.o === pi) return;
    if (o.m) { T.steps.push({ t: 'note', pi, text: 'Mortgaged: no rent' }); return; }
    let d = dice;
    if (s.type === 'utility' && opts.ten) {
      const a = die(T.rng), b = die(T.rng);
      d = a + b;
      T.steps.push({ t: 'dice', pi, d: [a, b], side: true });
    }
    const rent = rentFor(g, s.i, d, opts);
    log(g, `${p.name} owes ${g.players[o.o].name} ${money(rent)} rent for ${s.name}`);
    charge(g, T, pi, o.o, rent, 'Rent: ' + s.name);
    return;
  }
  switch (s.type) {
    case 'tax': log(g, `${p.name} paid ${s.name}: ${money(s.amount)}`); charge(g, T, pi, feeTo(g), s.amount, s.name); break;
    case 'surprise': case 'fund': drawCard(g, T, pi, s.type); break;
    case 'gotojail': toJail(g, T, pi); break;
    case 'park':
      if (g.settings.pot && g.pot > 0) { log(g, `${p.name} collected the Chill Zone pot: ${money(g.pot)}`); transfer(g, T, POT, pi, g.pot, 'Chill Zone pot'); }
      break;
    default: break;
  }
}

function drawCard(g, T, pi, deck) {
  const d = g.decks[deck];
  const i = d.shift();
  const [text, effect] = DECKS[deck].cards[i];
  const [verb, a, b] = effect.split(/\s+/);
  if (verb !== 'jailfree') d.push(i);
  g.card = { deck, i, text, by: pi };
  T.steps.push({ t: 'card', pi, deck, i, text });
  log(g, `${g.players[pi].name} drew ${DECKS[deck].name}: ${text}`);
  const p = g.players[pi];
  const n = Number(a) || 0;
  switch (verb) {
    case 'gain': transfer(g, T, BANK, pi, n, 'Card'); break;
    case 'pay': charge(g, T, pi, feeTo(g), n, 'Card'); break;
    case 'goto': walkTo(g, T, pi, n); land(g, T, pi, g.dice[0] + g.dice[1]); break;
    case 'back': walk(g, T, pi, -n); land(g, T, pi, g.dice[0] + g.dice[1]); break;
    case 'jail': toJail(g, T, pi); break;
    case 'jailfree': p.cards.push({ deck, i }); break;
    case 'repairs': {
      let houses = 0, hotels = 0;
      for (const j of propsOf(g, pi)) { const h = g.own[j].h; if (h === 5) hotels++; else houses += h; }
      const amt = houses * n + hotels * (Number(b) || 0);
      if (amt) charge(g, T, pi, feeTo(g), amt, 'Repairs');
      else T.steps.push({ t: 'note', pi, text: 'No buildings: nothing to pay' });
      break;
    }
    case 'payeach': for (const [qi, q] of g.players.entries()) if (qi !== pi && !q.out) charge(g, T, pi, qi, n, 'Card'); break;
    case 'collecteach': for (const [qi, q] of g.players.entries()) if (qi !== pi && !q.out) charge(g, T, qi, pi, n, 'Birthday'); break;
    case 'nearest': {
      const list = a === 'utility' ? UTILITIES : STATIONS;
      const dest = list.find((x) => x > p.pos) ?? list[0];
      walkTo(g, T, pi, dest);
      land(g, T, pi, g.dice[0] + g.dice[1], a === 'utility' ? { ten: true } : { double: true });
      break;
    }
    default: break;
  }
}

// ---------- turn flow ----------

/** Turn T's results into the next phase: a purchase offer, debts to settle, a bonus roll, or end of turn. */
function finish(g, T, now, extra = {}) {
  const ev = T.steps.length ? pushEvent(g, { kind: 'turn', who: T.pi, steps: T.steps, ...extra }, now) : null;
  T.steps = [];
  const next = T.next || (T.offer != null ? { phase: 'buy', offer: T.offer, again: T.again && !T.jailed }
    : T.again && !T.jailed ? { phase: 'roll' } : { phase: 'done' });
  if (T.jailed) g.again = false;
  g.actAt = now + (ev ? ev.ms : 0) + 300;
  if (checkWinner(g, T, now)) return ev;
  if (g.debts.length) {
    g.resume = next;
    g.phase = 'debt';
    settle(g, T, now);
    flush(g, T, now);
    return ev;
  }
  goTo(g, next, now);
  return ev;
}

/** Enter the phase a turn step decided on. */
function goTo(g, next, now) {
  if (next.phase === 'next') return nextPlayer(g, now);
  if (next.phase === 'move') {
    // Third failed roll in Lockup: the fine is paid, now move by the roll.
    const T = { pi: g.turn, steps: [], rng: Math.random };
    walk(g, T, g.turn, next.n);
    land(g, T, g.turn, next.n);
    return finish(g, T, now);
  }
  g.phase = next.phase;
  g.offer = next.phase === 'buy' ? next.offer : null;
  if (next.phase === 'buy') g.again = !!next.again;
  else if (next.phase === 'roll') g.again = false;
  g.resume = null;
}

/** Pay waiting debts while the debtor has the cash. Once all are paid, carry on. */
function settle(g, T, now) {
  let paid = false;
  while (g.debts.length) {
    const d = g.debts[0];
    const p = g.players[d.pi];
    if (p.out) { g.debts.shift(); continue; }
    if (p.cash < d.amt) break;
    if (d.to >= 0 && g.players[d.to].out) d.to = BANK;
    transfer(g, T, d.pi, d.to, d.amt, d.why);
    g.debts.shift();
    paid = true;
  }
  if (!g.debts.length && g.phase === 'debt') {
    const r = g.resume || { phase: 'done' };
    g.resume = null;
    if (paid) flush(g, T, now);
    goTo(g, r, now);
  }
}

/** Record whatever steps are waiting as one event. */
function flush(g, T, now, kind = 'turn') {
  if (!T.steps.length) return null;
  const ev = pushEvent(g, { kind, who: T.pi, steps: T.steps }, now);
  T.steps = [];
  g.actAt = Math.max(g.actAt, now + ev.ms + 300);
  return ev;
}

function nextPlayer(g, now) {
  g.doubles = 0;
  g.again = false;
  g.offer = null;
  g.tradesThisTurn = 0;
  if (g.phase === 'over') return;
  if (g.endsAt && now >= g.endsAt) return endByTime(g, now);
  const n = g.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (g.turn + k) % n;
    if (!g.players[i].out) { g.turn = i; break; }
  }
  g.turns++;
  g.phase = 'roll';
  g.actAt = Math.max(g.actAt, now + 300);
}

function endGame(g, winnerIdx, now, reason) {
  g.phase = 'over';
  g.winner = g.players[winnerIdx].id;
  g.overReason = reason;
  g.auction = null;
  g.trade = null;
  g.debts = [];
  log(g, reason === 'time' ? `Time's up! ${g.players[winnerIdx].name} is the richest.` : `${g.players[winnerIdx].name} is the last tycoon standing!`);
  pushEvent(g, { kind: 'turn', who: winnerIdx, steps: [{ t: 'win', pi: winnerIdx }] }, now);
}
function endByTime(g, now) {
  const left = alive(g).map((p) => g.players.indexOf(p));
  const best = left.reduce((b, i) => (netWorth(g, i) > netWorth(g, b) ? i : b), left[0]);
  endGame(g, best, now, 'time');
}
function checkWinner(g, T, now) {
  const left = g.players.filter((p) => !p.out);
  if (left.length > 1) return false;
  endGame(g, g.players.indexOf(left[0]), now, 'last');
  return true;
}

/** The debtor gives up: buildings go back to the bank at half price and everything goes to whoever they owe. */
function bankrupt(g, T, pi, to) {
  const p = g.players[pi];
  for (const i of propsOf(g, pi)) {
    const o = g.own[i];
    if (o.h) { p.cash += (o.h * houseCost(i)) / 2; o.h = 0; }
  }
  if (to >= 0 && !g.players[to].out) {
    if (p.cash > 0) transfer(g, T, pi, to, p.cash, 'Bankrupt');
    for (const i of propsOf(g, pi)) g.own[i].o = to;
    g.players[to].cards.push(...p.cards);
  } else {
    for (const i of propsOf(g, pi)) Object.assign(g.own[i], { o: -1, h: 0, m: false });
    for (const c of p.cards) g.decks[c.deck].push(c.i);
    to = BANK;
  }
  p.cards = [];
  p.cash = 0;
  p.out = true;
  p.jail = 0;
  T.steps.push({ t: 'bankrupt', pi, to });
  log(g, `${p.name} went bankrupt${to >= 0 ? ` to ${g.players[to].name}` : ''}`);
  g.debts = g.debts.filter((d) => d.pi !== pi).map((d) => (d.to === pi ? { ...d, to: BANK } : d));
  if (g.trade && (g.trade.from === pi || g.trade.to === pi)) g.trade = null;
  if (pi === g.turn) g.resume = { phase: 'next' };
}

function validOffer(g, from, to, give, get) {
  const A = g.players[from], B = g.players[to];
  if (!B || B.out || to === from) return 'Pick another player.';
  const side = (pi, s) => {
    if (!s || typeof s !== 'object') return false;
    const props = Array.isArray(s.props) ? s.props.map(Number) : [];
    const cash = Math.max(0, Math.floor(Number(s.cash) || 0));
    const cards = Math.max(0, Math.floor(Number(s.cards) || 0));
    if (new Set(props).size !== props.length || props.some((i) => !tradable(g, pi, i))) return false;
    if (cash > g.players[pi].cash || cards > g.players[pi].cards.length) return false;
    return { props, cash, cards };
  };
  const a = side(from, give), b = side(to, get);
  if (!a || !b) return 'That trade is no longer possible.';
  if (!a.props.length && !b.props.length && !a.cards && !b.cards) return 'Add a property or a card to the trade.';
  // 10% interest on mortgaged property changing hands, paid by the new owner.
  const fee = (list) => list.reduce((n, i) => n + (g.own[i].m ? Math.ceil(mortgageValue(i) * 0.1) : 0), 0);
  if (A.cash - a.cash + b.cash < fee(b.props)) return `${A.name} can't cover the mortgage interest.`;
  if (B.cash - b.cash + a.cash < fee(a.props)) return `${B.name} can't cover the mortgage interest.`;
  return { give: a, get: b };
}

function doTrade(g, T, t) {
  const v = validOffer(g, t.from, t.to, t.give, t.get);
  if (typeof v === 'string') return v;
  const move = (pi, qi, s) => {
    for (const i of s.props) g.own[i].o = qi;
    if (s.cash) transfer(g, T, pi, qi, s.cash, 'Trade');
    for (let k = 0; k < s.cards; k++) g.players[qi].cards.push(g.players[pi].cards.pop());
  };
  move(t.from, t.to, v.give);
  move(t.to, t.from, v.get);
  for (const [qi, list] of [[t.to, v.give.props], [t.from, v.get.props]]) {
    const fee = list.reduce((n, i) => n + (g.own[i].m ? Math.ceil(mortgageValue(i) * 0.1) : 0), 0);
    if (fee) transfer(g, T, qi, BANK, fee, 'Mortgage interest');
  }
  T.steps.push({ t: 'trade', from: t.from, to: t.to, ok: true, give: v.give, get: v.get });
  log(g, `${g.players[t.from].name} and ${g.players[t.to].name} made a trade`);
  return null;
}

function endAuction(g, now) {
  const a = g.auction;
  const T = { pi: g.turn, steps: [] };
  if (a.by >= 0) {
    transfer(g, T, a.by, BANK, a.bid, 'Auction');
    g.own[a.sp].o = a.by;
    T.steps.push({ t: 'sold', pi: a.by, sp: a.sp, amt: a.bid });
    log(g, `${g.players[a.by].name} won ${SPACES[a.sp].name} at auction for ${money(a.bid)}`);
  } else {
    T.steps.push({ t: 'nosale', sp: a.sp });
    log(g, `Nobody bid on ${SPACES[a.sp].name}`);
  }
  g.auction = null;
  T.next = { phase: g.again ? 'roll' : 'done' };
  finish(g, T, now);
}

/** Host clock: closes auctions and unanswered trades. Returns true if anything changed. */
export function tick(g, now = Date.now()) {
  if (g.phase === 'auction' && g.auction && now >= g.auction.ends) { endAuction(g, now); return true; }
  if (g.phase === 'trade' && g.trade && now >= g.trade.ends) {
    const t = g.trade;
    g.trade = null;
    g.phase = t.back;
    log(g, `${g.players[t.to].name} didn't answer the trade`);
    pushEvent(g, { kind: 'turn', who: t.from, steps: [{ t: 'note', pi: t.to, text: 'No answer' }] }, now);
    return true;
  }
  return false;
}

const MANAGE_PHASES = new Set(['roll', 'buy', 'done']);
function canManage(g, pi) {
  if (g.phase === 'debt') return g.debts[0]?.pi === pi;
  return MANAGE_PHASES.has(g.phase) && pi === g.turn;
}

/**
 * Apply a player's action. Returns {ok, error?}. rng is injectable for tests.
 * Actions: roll, payJail, useCard, buy, auction, bid {amt}, pass, build/sell/mortgage/unmortgage {sp},
 *   trade {to, give, get}, tradeReply {ok}, tradeCancel, endTurn, bankrupt.
 */
export function apply(g, cid, a, rng = fairRandom, now = Date.now()) {
  if (!a || typeof a !== 'object') return { ok: false, error: 'Unknown action.' };
  if (g.phase === 'over') return { ok: false, error: 'The game is over.' };
  const pi = g.players.findIndex((p) => p.id === cid);
  if (pi < 0) return { ok: false, error: "You're watching this game." };
  const me = g.players[pi];
  if (me.out) return { ok: false, error: "You're out of this game." };
  const T = { pi, steps: [], rng };
  const myTurn = pi === g.turn;
  const sp = Number(a.sp);

  switch (a.type) {
    case 'roll': {
      if (!myTurn || g.phase !== 'roll') return { ok: false, error: g.phase === 'roll' ? "It's not your turn." : 'Not now.' };
      const d = [die(rng), die(rng)];
      const dbl = d[0] === d[1];
      g.dice = d;
      g.card = null;
      T.steps.push({ t: 'dice', pi, d });
      if (me.jail > 0) {
        if (dbl) {
          me.jail = 0;
          T.steps.push({ t: 'free', pi, how: 'doubles' });
          log(g, `${me.name} rolled doubles and left Lockup`);
          walk(g, T, pi, d[0] + d[1]);
          land(g, T, pi, d[0] + d[1]);
        } else if (me.jail >= 3) {
          me.jail = 0;
          T.steps.push({ t: 'free', pi, how: 'fine' });
          log(g, `${me.name} paid ${money(JAIL_FINE)} after three tries and left Lockup`);
          if (me.cash >= JAIL_FINE) {
            transfer(g, T, pi, feeTo(g), JAIL_FINE, 'Lockup fine');
            walk(g, T, pi, d[0] + d[1]);
            land(g, T, pi, d[0] + d[1]);
          } else {
            charge(g, T, pi, feeTo(g), JAIL_FINE, 'Lockup fine');
            T.next = { phase: 'move', n: d[0] + d[1] };
          }
        } else {
          me.jail++;
          T.steps.push({ t: 'note', pi, text: 'No doubles: still in Lockup' });
          T.next = { phase: 'done' };
        }
        return { ok: true, ev: finish(g, T, now, { d }) };
      }
      if (dbl) g.doubles++;
      if (dbl && g.doubles >= 3) {
        T.steps.push({ t: 'note', pi, text: 'Third doubles!' });
        toJail(g, T, pi);
        return { ok: true, ev: finish(g, T, now, { d }) };
      }
      walk(g, T, pi, d[0] + d[1]);
      land(g, T, pi, d[0] + d[1]);
      T.again = dbl;
      if (dbl && !T.jailed) T.steps.push({ t: 'note', pi, text: 'Doubles! Roll again' });
      return { ok: true, ev: finish(g, T, now, { d }) };
    }
    case 'payJail': {
      if (!myTurn || g.phase !== 'roll' || !me.jail) return { ok: false, error: 'Not now.' };
      if (me.cash < JAIL_FINE) return { ok: false, error: `You need ${money(JAIL_FINE)}.` };
      transfer(g, T, pi, feeTo(g), JAIL_FINE, 'Lockup fine');
      me.jail = 0;
      T.steps.push({ t: 'free', pi, how: 'paid' });
      log(g, `${me.name} paid ${money(JAIL_FINE)} to leave Lockup`);
      T.next = { phase: 'roll' };
      return { ok: true, ev: finish(g, T, now) };
    }
    case 'useCard': {
      if (!myTurn || g.phase !== 'roll' || !me.jail || !me.cards.length) return { ok: false, error: 'Not now.' };
      const c = me.cards.pop();
      g.decks[c.deck].push(c.i);
      me.jail = 0;
      T.steps.push({ t: 'free', pi, how: 'card' });
      log(g, `${me.name} used a Leave Lockup Free card`);
      T.next = { phase: 'roll' };
      return { ok: true, ev: finish(g, T, now) };
    }
    case 'buy': {
      if (!myTurn || g.phase !== 'buy') return { ok: false, error: 'Not now.' };
      const i = g.offer, price = SPACES[i].price;
      if (me.cash < price) return { ok: false, error: `You need ${money(price)}. Mortgage something or let it go to auction.` };
      transfer(g, T, pi, BANK, price, 'Bought ' + SPACES[i].name);
      g.own[i].o = pi;
      T.steps.push({ t: 'buy', pi, sp: i, amt: price });
      log(g, `${me.name} bought ${SPACES[i].name} for ${money(price)}`);
      T.next = { phase: g.again ? 'roll' : 'done' };
      return { ok: true, ev: finish(g, T, now) };
    }
    case 'auction': {
      if (!myTurn || g.phase !== 'buy') return { ok: false, error: 'Not now.' };
      const i = g.offer;
      g.offer = null;
      g.auction = { sp: i, bid: 0, by: -1, ends: now + AUCTION_MS, out: [] };
      g.phase = 'auction';
      log(g, `${SPACES[i].name} is up for auction`);
      T.steps.push({ t: 'auction', sp: i, pi });
      finishSilent(g, T, now);
      return { ok: true };
    }
    case 'bid': {
      const A = g.auction;
      if (g.phase !== 'auction' || !A) return { ok: false, error: 'The auction is over.' };
      if (A.out.includes(pi)) return { ok: false, error: 'You passed on this one.' };
      const amt = Math.floor(Number(a.amt) || 0);
      if (amt <= A.bid) return { ok: false, error: `Bid more than ${money(A.bid)}.` };
      if (amt > me.cash) return { ok: false, error: "You don't have that much cash." };
      A.bid = amt;
      A.by = pi;
      A.ends = Math.max(A.ends, now + BID_MS);
      A.n = (A.n || 0) + 1;
      return { ok: true };
    }
    case 'pass': {
      const A = g.auction;
      if (g.phase !== 'auction' || !A || A.out.includes(pi) || A.by === pi) return { ok: false, error: 'Not now.' };
      A.out.push(pi);
      const left = g.players.map((p, i) => i).filter((i) => !g.players[i].out && !A.out.includes(i));
      if (!left.length || (left.length === 1 && left[0] === A.by)) endAuction(g, now);
      return { ok: true };
    }
    case 'build': case 'sell': case 'mortgage': case 'unmortgage': {
      if (!canManage(g, pi)) return { ok: false, error: 'You can only do that on your turn.' };
      if (!isProp(sp)) return { ok: false, error: 'Pick a property.' };
      const o = g.own[sp], s = SPACES[sp];
      if (a.type === 'build') {
        if (g.phase === 'debt' || !canBuild(g, pi, sp)) return { ok: false, error: buildBlocker(g, pi, sp) };
        transfer(g, T, pi, BANK, houseCost(sp), 'Build');
        o.h++;
        T.steps.push({ t: 'build', pi, sp, h: o.h });
        log(g, `${me.name} built a ${o.h === 5 ? 'hotel' : 'house'} on ${s.name}`);
      } else if (a.type === 'sell') {
        if (!canSell(g, pi, sp)) return { ok: false, error: 'Sell evenly: take from the street with the most buildings first.' };
        let refund;
        if (o.h === 5 && housesLeft(g) < 4) { refund = ((5 - housesLeft(g)) * houseCost(sp)) / 2; o.h = housesLeft(g); }
        else { refund = houseCost(sp) / 2; o.h--; }
        transfer(g, T, BANK, pi, refund, 'Sold building');
        T.steps.push({ t: 'sell', pi, sp, h: o.h });
        log(g, `${me.name} sold a building on ${s.name}`);
      } else if (a.type === 'mortgage') {
        if (!canMortgage(g, pi, sp)) return { ok: false, error: o.m ? 'Already mortgaged.' : 'Sell the buildings in this colour set first.' };
        o.m = true;
        transfer(g, T, BANK, pi, mortgageValue(sp), 'Mortgage');
        T.steps.push({ t: 'mort', pi, sp, m: true });
        log(g, `${me.name} mortgaged ${s.name}`);
      } else {
        if (g.phase === 'debt') return { ok: false, error: 'Pay what you owe first.' };
        if (!canUnmortgage(g, pi, sp)) return { ok: false, error: `You need ${money(unmortgageCost(sp))}.` };
        transfer(g, T, pi, BANK, unmortgageCost(sp), 'Lift mortgage');
        o.m = false;
        T.steps.push({ t: 'mort', pi, sp, m: false });
        log(g, `${me.name} lifted the mortgage on ${s.name}`);
      }
      flush(g, T, now, 'manage');
      if (g.phase === 'debt') { settle(g, T, now); flush(g, T, now); }
      return { ok: true };
    }
    case 'trade': {
      if (!myTurn || (g.phase !== 'roll' && g.phase !== 'done')) return { ok: false, error: 'You can trade on your turn, before rolling or after moving.' };
      if (g.tradesThisTurn >= TRADES_PER_TURN) return { ok: false, error: `Up to ${TRADES_PER_TURN} trade offers a turn.` };
      const to = Number(a.to);
      const v = validOffer(g, pi, to, a.give, a.get);
      if (typeof v === 'string') return { ok: false, error: v };
      g.tradesThisTurn++;
      g.trade = { from: pi, to, give: v.give, get: v.get, ends: now + TRADE_MS, back: g.phase };
      g.phase = 'trade';
      g.actAt = now + 300;
      log(g, `${me.name} offered ${g.players[to].name} a trade`);
      return { ok: true };
    }
    case 'tradeReply': {
      const t = g.trade;
      if (g.phase !== 'trade' || !t || t.to !== pi) return { ok: false, error: 'No trade to answer.' };
      g.trade = null;
      g.phase = t.back;
      if (a.ok) {
        const err = doTrade(g, T, t);
        if (err) { log(g, 'The trade fell through: ' + err); T.steps.push({ t: 'note', pi, text: 'Trade fell through' }); }
      } else {
        T.steps.push({ t: 'trade', from: t.from, to: t.to, ok: false });
        log(g, `${me.name} turned down the trade`);
      }
      pushEvent(g, { kind: 'turn', who: t.from, steps: T.steps }, now);
      g.actAt = now + 1200;
      return { ok: true };
    }
    case 'tradeCancel': {
      const t = g.trade;
      if (g.phase !== 'trade' || !t || t.from !== pi) return { ok: false, error: 'No trade to cancel.' };
      g.trade = null;
      g.phase = t.back;
      log(g, `${me.name} withdrew the trade`);
      return { ok: true };
    }
    case 'endTurn': {
      if (!myTurn || g.phase !== 'done') return { ok: false, error: g.phase === 'roll' ? 'Roll first.' : 'Not now.' };
      nextPlayer(g, now);
      return { ok: true };
    }
    case 'bankrupt': {
      if (g.phase !== 'debt' || g.debts[0]?.pi !== pi) return { ok: false, error: 'Not now.' };
      bankrupt(g, T, pi, g.debts[0].to);
      flush(g, T, now);
      if (checkWinner(g, T, now)) return { ok: true };
      if (!g.debts.length) {
        const r = g.resume || { phase: 'done' };
        g.resume = null;
        goTo(g, r, now);
      } else { settle(g, T, now); flush(g, T, now); }
      return { ok: true };
    }
  }
  return { ok: false, error: 'Unknown action.' };
}

/** Record an event with no phase change logic of its own (auction start). */
function finishSilent(g, T, now) {
  const ev = pushEvent(g, { kind: 'turn', who: T.pi, steps: T.steps }, now);
  g.actAt = now + ev.ms + 300;
  if (g.auction) g.auction.ends = Math.max(g.auction.ends, now + ev.ms + AUCTION_MS);
}

export function buildBlocker(g, pi, i) {
  const s = SPACES[i], o = g.own[i];
  if (!o || s.type !== 'street') return 'You can only build on streets.';
  if (o.o !== pi) return "That isn't yours.";
  if (o.h >= 5) return 'It already has a hotel.';
  if (!ownsSet(g, pi, s.group)) return `Own all of ${GROUPS[s.group].name} to build.`;
  if (GROUP_SPACES[s.group].some((j) => g.own[j].m)) return 'Lift the mortgages in this colour set first.';
  if (o.h > Math.min(...GROUP_SPACES[s.group].map((j) => g.own[j].h))) return 'Build evenly: add to the street with the fewest houses first.';
  if (o.h < 4 && housesLeft(g) < 1) return 'The bank has run out of houses.';
  if (o.h === 4 && hotelsLeft(g) < 1) return 'The bank has run out of hotels.';
  if (g.players[pi].cash < houseCost(i)) return `You need ${money(houseCost(i))}.`;
  return "You can't build here now.";
}

/** Rank players for the end screen: winner first, then by net worth (bankrupt players last, in order of going out). */
export function standings(g) {
  return g.players
    .map((p, i) => ({ id: p.id, name: p.name, color: p.color, worth: p.out ? 0 : netWorth(g, i), out: p.out, i }))
    .sort((a, b) => (a.id === g.winner ? -1 : b.id === g.winner ? 1 : a.out - b.out || b.worth - a.worth));
}

/** What a player's screen gets: everything is public except the order of the card decks. */
export function publicGame(g, now = Date.now()) {
  const { decks, ...rest } = g;
  return { ...rest, deckSize: { surprise: decks.surprise.length, fund: decks.fund.length }, actLeft: TURN_MS - (now - g.actAt), auctionLeft: g.auction ? g.auction.ends - now : 0, tradeLeft: g.trade ? g.trade.ends - now : 0, timeLeft: g.endsAt ? g.endsAt - now : 0 };
}
