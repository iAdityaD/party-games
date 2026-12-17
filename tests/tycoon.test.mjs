import assert from 'node:assert/strict';
import * as E from '../tycoon/engine.js';
import { botMove, auctionBid, holdingsValue } from '../tycoon/bots.js';

const seats = (n, bot = true) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot }));
// Dice that come up a, b, a, b, ... (each value in 1..6)
const diceSeq = (...vals) => { let k = 0; return () => (vals[k++ % vals.length] - 1) / 6 + 0.01; };
const T0 = 1_000_000;
function game(n = 2, settings = {}) {
  const g = E.newGame(seats(n), { limit: 0, ...settings }, T0, () => 0);
  g.turn = 0;
  return g;
}
const act = (g, pi, a, rng, now = T0) => E.apply(g, g.players[pi].id, a, rng, now);

// ---------- the board ----------
{
  assert.equal(E.SPACES.length, 40);
  assert.equal(E.PROPS.length, 28);
  assert.equal(E.STATIONS.length, 4);
  assert.equal(E.UTILITIES.length, 2);
  assert.equal(E.SPACES[E.JAIL].type, 'jail');
  assert.equal(E.SPACES[30].type, 'gotojail');
  const sizes = Object.fromEntries(Object.entries(E.GROUP_SPACES).map(([k, v]) => [k, v.length]));
  assert.deepEqual(sizes, { brown: 2, sky: 3, pink: 3, orange: 3, red: 3, yellow: 3, green: 3, blue: 2, station: 4, utility: 2 });
  for (const i of E.PROPS) {
    const s = E.SPACES[i];
    if (s.type === 'street') { assert.equal(s.rent.length, 6, s.name); for (let h = 1; h < 6; h++) assert.ok(s.rent[h] > s.rent[h - 1], s.name); }
  }
  for (const d of Object.values(E.DECKS)) {
    assert.equal(d.cards.length, 16);
    for (const [text, eff] of d.cards) assert.match(eff, /^(gain|pay|goto|back|jail|jailfree|repairs|payeach|collecteach|nearest) ?/, text);
  }
}

// ---------- passing Start, buying, rent, colour sets, houses ----------
{
  const g = game();
  // P0 rolls 1+2 to Pottery Row (3)
  assert.ok(act(g, 0, { type: 'roll' }, diceSeq(1, 2)).ok);
  assert.equal(g.players[0].pos, 3);
  assert.equal(g.phase, 'buy');
  assert.ok(act(g, 0, { type: 'buy' }).ok);
  assert.equal(g.own[3].o, 0);
  assert.equal(g.players[0].cash, 1500 - 60);
  assert.equal(g.phase, 'done');
  assert.ok(act(g, 0, { type: 'endTurn' }).ok);
  assert.equal(g.turn, 1);
  // P1 lands on Pottery Row and pays 4
  act(g, 1, { type: 'roll' }, diceSeq(1, 2));
  assert.equal(g.players[1].cash, 1496);
  assert.equal(g.players[0].cash, 1444);
  act(g, 1, { type: 'endTurn' });
  // owning the whole set doubles rent; houses must be even
  g.own[1].o = 0;
  assert.equal(E.rentFor(g, 3), 8);
  assert.ok(E.canBuild(g, 0, 1));
  assert.ok(act(g, 0, { type: 'build', sp: 1 }).ok);
  assert.equal(act(g, 0, { type: 'build', sp: 1 }).ok, false, 'must build evenly');
  assert.ok(act(g, 0, { type: 'build', sp: 3 }).ok);
  assert.equal(E.rentFor(g, 3), 20);
  assert.equal(E.housesLeft(g), 30);
  assert.equal(act(g, 0, { type: 'mortgage', sp: 3 }).ok, false, 'no mortgage with buildings in the set');
  assert.equal(act(g, 0, { type: 'sell', sp: 1 }).ok, true);
  assert.equal(act(g, 0, { type: 'sell', sp: 1 }).ok, false, 'sell evenly');
  // passing Start pays 200
  g.players[0].pos = 38;
  const before = g.players[0].cash;
  act(g, 0, { type: 'roll' }, diceSeq(2, 3)); // 38 + 5 = 3
  assert.equal(g.players[0].pos, 3);
  assert.equal(g.players[0].cash, before + 200);
}

// ---------- stations and utilities ----------
{
  const g = game();
  for (const i of [5, 15]) g.own[i].o = 1;
  assert.equal(E.rentFor(g, 5), 50);
  g.own[25].o = 1; g.own[35].o = 1;
  assert.equal(E.rentFor(g, 5), 200);
  g.own[12].o = 1;
  assert.equal(E.rentFor(g, 12, 7), 28);
  g.own[28].o = 1;
  assert.equal(E.rentFor(g, 12, 7), 70);
  g.own[12].m = true;
  assert.equal(E.rentFor(g, 12, 7), 0, 'mortgaged property collects nothing');
}

// ---------- jail ----------
{
  const g = game();
  g.players[0].pos = 27;
  act(g, 0, { type: 'roll' }, diceSeq(1, 2)); // lands on Go to Lockup (30)
  assert.equal(g.players[0].pos, E.JAIL);
  assert.equal(g.players[0].jail, 1);
  assert.equal(g.phase, 'done');
  act(g, 0, { type: 'endTurn' });
  act(g, 1, { type: 'roll' }, diceSeq(1, 3));
  if (g.phase === 'buy') act(g, 1, { type: 'auction' });
  E.tick(g, T0 + 60000);
  act(g, 1, { type: 'endTurn' });
  // two failed tries, then the third forces the fine and a move
  for (let k = 0; k < 2; k++) {
    act(g, 0, { type: 'roll' }, diceSeq(1, 2));
    assert.equal(g.players[0].pos, E.JAIL);
    act(g, 0, { type: 'endTurn' });
    g.turn = 0;
  }
  const c = g.players[0].cash;
  act(g, 0, { type: 'roll' }, diceSeq(2, 3));
  assert.equal(g.players[0].jail, 0);
  assert.equal(g.players[0].pos, 15);
  assert.ok(g.players[0].cash <= c - 50);
  // doubles leave for free, with no extra roll
  const h = game();
  h.players[0].pos = E.JAIL; h.players[0].jail = 1;
  act(h, 0, { type: 'roll' }, diceSeq(3, 3));
  assert.equal(h.players[0].pos, 16);
  assert.equal(h.phase === 'buy' || h.phase === 'done', true);
  if (h.phase === 'buy') act(h, 0, { type: 'buy' });
  assert.equal(h.phase, 'done', 'doubles out of Lockup do not roll again');
  // three doubles in a row
  const k = game();
  act(k, 0, { type: 'roll' }, diceSeq(1, 1)); // 2: Town Fund card
  if (k.phase === 'debt') k.players[0].cash = 99999;
  k.phase = 'roll'; k.players[0].pos = 0; k.players[0].jail = 0;
  act(k, 0, { type: 'roll' }, diceSeq(2, 2));
  if (k.phase === 'buy') act(k, 0, { type: 'auction' }), E.tick(k, T0 + 60000);
  k.phase = 'roll';
  act(k, 0, { type: 'roll' }, diceSeq(3, 3));
  assert.equal(k.players[0].pos, E.JAIL);
  assert.equal(k.players[0].jail, 1);
}

// ---------- auctions ----------
{
  const g = game(3);
  act(g, 0, { type: 'roll' }, diceSeq(1, 2));
  assert.ok(act(g, 0, { type: 'auction' }).ok);
  assert.equal(g.phase, 'auction');
  assert.ok(act(g, 1, { type: 'bid', amt: 10 }).ok);
  assert.equal(act(g, 2, { type: 'bid', amt: 10 }).ok, false, 'must beat the top bid');
  assert.ok(act(g, 2, { type: 'bid', amt: 30 }).ok);
  assert.ok(act(g, 0, { type: 'pass' }).ok);
  assert.ok(act(g, 1, { type: 'pass' }).ok);
  assert.equal(g.own[3].o, 2, 'last bidder standing wins');
  assert.equal(g.players[2].cash, 1470);
  // the clock also closes an auction
  const h = game(2);
  act(h, 0, { type: 'roll' }, diceSeq(1, 2));
  act(h, 0, { type: 'auction' });
  act(h, 0, { type: 'bid', amt: 20 });
  assert.equal(E.tick(h, T0 + 1000), false);
  assert.equal(E.tick(h, T0 + 60000), true);
  assert.equal(h.own[3].o, 0);
}

// ---------- debts, mortgages and bankruptcy ----------
{
  const g = game();
  for (const i of [37, 39]) g.own[i].o = 1;
  g.own[39].h = 5;
  g.players[0].cash = 300;
  g.own[1].o = 0; g.own[3].o = 0;
  g.players[0].pos = 35;
  act(g, 0, { type: 'roll' }, diceSeq(1, 3)); // lands on Diamond Bay (39), hotel rent 2000
  assert.equal(g.phase, 'debt');
  assert.equal(g.debts[0].amt, 2000);
  assert.ok(act(g, 0, { type: 'mortgage', sp: 1 }).ok);
  assert.equal(g.players[0].cash, 330);
  assert.ok(act(g, 0, { type: 'bankrupt' }).ok);
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'p1');
  assert.equal(g.own[1].o, 1, 'property goes to the creditor');
  assert.equal(g.own[1].m, true, 'still mortgaged');

  // paying a debt by mortgaging carries on with the turn
  const h = game();
  h.own[39].o = 1; h.own[37].o = 1;
  h.players[0].cash = 40;
  h.own[5].o = 0;
  h.players[0].pos = 35;
  act(h, 0, { type: 'roll' }, diceSeq(1, 3)); // rent 100 with the set
  assert.equal(h.phase, 'debt');
  assert.ok(act(h, 0, { type: 'mortgage', sp: 5 }).ok);
  assert.equal(h.phase, 'done');
  assert.equal(h.players[0].cash, 40);
  assert.equal(h.players[1].cash, 1600);
}

// ---------- trades ----------
{
  const g = game();
  g.own[1].o = 0; g.own[6].o = 1; g.own[6].m = true;
  assert.ok(act(g, 0, { type: 'trade', to: 1, give: { props: [1], cash: 50, cards: 0 }, get: { props: [6], cash: 0, cards: 0 } }).ok);
  assert.equal(g.phase, 'trade');
  assert.equal(act(g, 0, { type: 'tradeReply', ok: true }).ok, false, 'only the other player answers');
  assert.ok(act(g, 1, { type: 'tradeReply', ok: true }).ok);
  assert.equal(g.own[1].o, 1);
  assert.equal(g.own[6].o, 0);
  assert.equal(g.players[0].cash, 1500 - 50 - 5, 'new owner pays 10% interest on the mortgage');
  assert.equal(g.phase, 'roll');
  // no trading property from a set with buildings
  g.own[37].o = 0; g.own[39].o = 0; g.own[37].h = 1;
  assert.equal(act(g, 0, { type: 'trade', to: 1, give: { props: [39], cash: 0, cards: 0 }, get: { props: [], cash: 100, cards: 0 } }).ok, false);
}

// ---------- cards ----------
{
  const g = game(3);
  g.decks.fund = [8, ...g.decks.fund.filter((x) => x !== 8)]; // birthday
  act(g, 0, { type: 'roll' }, diceSeq(1, 1)); // space 2
  assert.equal(g.players[0].cash, 1520);
  assert.equal(g.players[1].cash, 1490);
  const h = game();
  h.decks.surprise = [5, ...h.decks.surprise.filter((x) => x !== 5)]; // nearest station, double rent
  h.own[15].o = 1;
  h.players[0].pos = 3;
  act(h, 0, { type: 'roll' }, diceSeq(1, 3)); // space 7 -> Rail Junction (15)
  assert.equal(h.players[0].pos, 15);
  assert.equal(h.players[1].cash, 1550);
  const k = game();
  k.decks.surprise = [9, ...k.decks.surprise.filter((x) => x !== 9)]; // leave lockup free
  k.players[0].pos = 3;
  act(k, 0, { type: 'roll' }, diceSeq(1, 3));
  assert.equal(k.players[0].cards.length, 1);
  assert.equal(k.decks.surprise.length, 15, 'kept card leaves the deck');
}

// ---------- bots play whole games ----------
function simulate(n, settings = {}, maxActions = 40000) {
  const g = E.newGame(seats(n), { limit: 0, ...settings }, T0);
  let now = T0, acts = 0;
  while (g.phase !== 'over' && acts < maxActions) {
    now += 500;
    if (E.tick(g, now)) continue;
    if (g.phase === 'auction') {
      let bid = false;
      for (let pi = 0; pi < n; pi++) {
        const a = auctionBid(g, pi);
        if (a != null) { const r = E.apply(g, g.players[pi].id, { type: 'bid', amt: a }, Math.random, now); assert.ok(r.ok, r.error); bid = true; break; }
      }
      if (!bid) now = g.auction.ends;
      acts++;
      continue;
    }
    const pi = E.actor(g);
    assert.ok(pi >= 0, 'someone must act in phase ' + g.phase);
    const a = botMove(g, pi);
    assert.ok(a, `bot has a move in ${g.phase}`);
    const r = E.apply(g, g.players[pi].id, a, Math.random, now);
    assert.ok(r.ok, `${a.type} failed: ${r.error} (phase ${g.phase})`);
    acts++;
    // invariants
    assert.ok(E.housesLeft(g) >= 0 && E.hotelsLeft(g) >= 0, 'building supply');
    for (const p of g.players) if (!p.out && g.phase !== 'debt') assert.ok(p.cash >= 0, `${p.name} cash ${p.cash}`);
    for (const i of E.PROPS) { const o = g.own[i]; if (o.m) assert.equal(o.h, 0); if (o.o < 0) assert.equal(o.h, 0); }
  }
  return { g, acts, now };
}
{
  let finished = 0, turns = 0, trades = 0;
  const N = 60;
  for (let k = 0; k < N; k++) {
    const n = 2 + (k % 7);
    const { g } = simulate(n, { pot: k % 3 === 0 });
    if (g.phase === 'over') finished++;
    turns += g.turns;
    trades += g.log.filter((l) => l.includes('made a trade')).length;
  }
  assert.ok(finished >= N * 0.7, `most bot games end with one player left (${finished}/${N})`);
  console.log(`bots: ${finished}/${N} games finished, ${Math.round(turns / N)} turns on average, ${trades} trades`);
}
// a time limit ends the game with the richest player
{
  const g = E.newGame(seats(4), { limit: 30 }, T0);
  let now = T0;
  for (let acts = 0; g.phase !== 'over' && acts < 40000; acts++) {
    now += 4000;
    if (E.tick(g, now)) continue;
    if (g.phase === 'auction') { now = g.auction.ends; continue; }
    const pi = E.actor(g);
    E.apply(g, g.players[pi].id, botMove(g, pi), Math.random, now);
  }
  assert.equal(g.phase, 'over');
  if (g.overReason === 'time') {
    const w = g.players.findIndex((p) => p.id === g.winner);
    for (let i = 0; i < 4; i++) if (!g.players[i].out) assert.ok(E.netWorth(g, w) >= E.netWorth(g, i));
  }
}
// bots value a finished set far above loose streets
{
  const g = game();
  g.own[1].o = 0;
  const one = holdingsValue(g, 0);
  g.own[3].o = 0;
  assert.ok(holdingsValue(g, 0) > one * 3);
}
// views hide the card order
{
  const g = game();
  const v = E.publicGame(g);
  assert.equal(v.decks, undefined);
  assert.equal(v.deckSize.surprise, 16);
}

// ---------- message pacing: each line of event text gets time to be read ----------
{
  const g = game(2);
  // A quick build (420ms) and a mortgage right after: the first line must stay up for HOLD_MS.
  const ev = { steps: [{ t: 'build', pi: 0, sp: 1, h: 1 }, { t: 'mort', pi: 0, sp: 3, m: true }] };
  assert.ok(E.animMs(g, ev) >= 120 + 2 * E.HOLD_MS, 'two text lines need two holds');
  // Purchases and builds keep their money move quiet; rent and taxes get their own line.
  assert.equal(E.stepHasText({ t: 'cash', why: 'Build' }), false);
  assert.equal(E.stepHasText({ t: 'cash', why: 'Bought Kite Street' }), false);
  assert.equal(E.stepHasText({ t: 'cash', why: 'Rent: Kite Street' }), true);
  assert.equal(E.stepHasText({ t: 'cash', why: 'Income Tax' }), true);
  g.settings.fast = true;
  assert.ok(E.animMs(g, ev) >= 120 + 2 * E.HOLD_FAST_MS);
}
console.log('tycoon tests passed');
