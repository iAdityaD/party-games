import assert from 'node:assert/strict';
import * as E from '../stat/engine.js';
import { botAction, botStat, botUlta } from '../stat/bots.js';
import { DECKS, DECK_ORDER, applyCards, deckSig, fmtStat, isLow } from '../stat/decks.js';
import fs from 'node:fs';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
const seeded = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rintOf = (rnd) => (n) => Math.floor(rnd() * n);

// ---------- decks ----------
// Film Stars cards whose weak spot is real but small. These are facts, so they are listed rather than changed.
// Rama is the one Mythology card with no weak stat: only an Ulta or the Giant Killer brings him down.
const KNOWN = { stars: ['Amitabh Bachchan', 'Ramya Krishnan', 'Om Puri'], myth: ['Rama'] };
const POOL_SHARE = [0.05, 0.12, 0.21, 0.29];
const poolCounts = (n) => { const c = POOL_SHARE.map((x) => Math.round(n * x)); return [...c, n - c.reduce((a, b) => a + b, 0)]; };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const RANKED = ['heroes', 'myth']; // decks whose stats have their own scales and a Rank, where the lowest wins
for (const k of DECK_ORDER) {
  const d = DECKS[k];
  const n = d.cards.length;
  if (RANKED.includes(k)) assert.equal(n, 70, k + ' holds the 70 most famous characters');
  else assert.ok(n >= 200, k + ' has about 200 cards or more');
  const ns = RANKED.includes(k) ? 6 : 5;
  assert.equal(d.stats.length, ns, `${k} has ${ns} stats`);
  assert.equal(d.low.length, ns, k + ' says which way each stat wins');
  assert.equal(d.tiers.length, 5, k + ' has 5 tiers');
  assert.equal(d.looks.length, 5, k + ' has a look per tier');
  const by = [0, 1, 2, 3, 4].map((t) => d.cards.filter((c) => c.r === t).length);
  assert.deepEqual(by, poolCounts(n), k + ' tier shares in the pool');
  assert.equal(new Set(d.cards.map((c) => c.n)).size, n, k + ' names are unique');
  for (const c of d.cards) {
    assert.equal(c.s.length, ns, c.n);
    if (k === 'heroes') assert.ok(c.sp, c.n + ' has a Special move');
    assert.ok(c.s.every((v) => Number.isFinite(v) && v >= 0), c.n + ' stats');
    assert.ok(c.i, c.n + ' has an icon');
    assert.ok(c.f, c.n + ' has a fact line');
    if (k === 'stars') assert.ok(['checked', 'headline', 'draft'].includes(c.k), c.n + ' check flag');
  }
  // Values that differ must read differently on a card, or a player can't see why one won.
  for (let s = 0; s < ns; s++) {
    const seen = new Map();
    for (const c of d.cards) {
      const t = fmtStat(k, s, c.s[s]);
      if (seen.has(t)) assert.equal(seen.get(t), c.s[s], `${k} ${d.stats[s]}: ${t} reads the same for two values`);
      seen.set(t, c.s[s]);
    }
  }
  const P = E.percentiles(k);
  if (RANKED.includes(k)) {
    // Every stat has its own scale (not everything out of 100), and Rank runs 1 to n with the lowest winning.
    assert.ok(isLow(k, 0), k + ': Rank is won by the lowest');
    assert.deepEqual(d.cards.map((c) => c.s[0]).sort((a, b) => a - b), d.cards.map((_, i) => i + 1), k + ': ranks are 1 to n');
    assert.ok(d.cards.some((c) => c.s[1] > 1000), k + ': power goes past 100');
    assert.ok(Math.max(...d.cards.map((c) => c.s[4])) === 10, k + ': brains or wisdom is out of 10');
    // Tiers follow Rank, and the top tier holds a few super cards.
    for (const c of d.cards) for (const o of d.cards) if (c.r < o.r) assert.ok(c.s[0] < o.s[0], `${k}: ${c.n} outranks ${o.n}`);
    // Exactly one Giant Killer, from the bottom half of the deck.
    const gk = d.cards.filter((c) => c.gk);
    assert.equal(gk.length, 1, k + ' has one Giant Killer');
    assert.ok(gk[0].r >= 3, k + ': the Giant Killer is a low card');
    // Balance: every card has a strong stat (beats 60% of the pool) and a weak one (beaten by 48%).
    // Super cards are strong in at least three stats.
    d.cards.forEach((c, i) => {
      if ((KNOWN[k] || []).includes(c.n)) return;
      assert.ok(Math.max(...P[i]) >= 0.6, `${k}: ${c.n} needs a strong stat (${P[i].map((x) => x.toFixed(2))})`);
      assert.ok(Math.min(...P[i]) <= 0.52, `${k}: ${c.n} needs a weak stat (${P[i].map((x) => x.toFixed(2))})`);
      if (c.r === 0) assert.ok(P[i].filter((x) => x >= 0.75).length >= 3, `${k}: super card ${c.n} is strong in three stats`);
    });
    continue;
  }
  // Film Stars: tiers follow the average share of the pool a card beats across its stats.
  const power = (i) => sum(P[i]);
  for (let t = 0; t < 4; t++) {
    const lo = Math.min(...d.cards.map((c, i) => [c, i]).filter(([c]) => c.r === t).map(([, i]) => power(i)));
    const hi = Math.max(...d.cards.map((c, i) => [c, i]).filter(([c]) => c.r === t + 1).map(([, i]) => power(i)));
    assert.ok(lo >= hi - 1e-9, `${k}: tier ${t} is at least as strong as tier ${t + 1}`);
  }
  // Facts can't be tuned, so the bar is lower: a weak stat that 30% of the pool beats.
  for (const c of d.cards) {
    const beaten = c.s.map((v, s) => d.cards.filter((o) => o.s[s] > v).length);
    if ((KNOWN[k] || []).includes(c.n)) continue;
    assert.ok(Math.max(...beaten) >= 0.3 * (n - 1), `${k}: ${c.n} needs a weaker stat (beaten ${beaten})`);
  }
}

// ---------- deck size and tier split by player count ----------
{
  const want = {
    2: [18, 0], 3: [12, 0], 4: [9, 0], 5: [7, 1], 6: [6, 0], 7: [5, 1], 8: [4, 4],
  };
  for (const [n, [per, extra]] of Object.entries(want)) {
    const p = E.deckPlan(+n);
    assert.deepEqual([p.size, p.perPlayer, p.extra, p.counts], [36, per, extra, [1, 4, 7, 10, 14]], `plan for ${n} players: a 36-card pack`);
    assert.equal(sum(p.counts), p.size);
  }
}

// ---------- fair random ----------
{
  const seen = new Array(5).fill(0);
  for (let i = 0; i < 5000; i++) seen[E.fairInt(5)]++;
  assert.ok(seen.every((n) => n > 800 && n < 1200), 'fairInt spreads evenly ' + seen);
  assert.equal(E.fairInt(1), 0);
}

// ---------- deal ----------
// Each game draws its deck from the pool tier by tier and deals each tier around the table,
// so everyone gets the same number of cards and their tier counts differ by at most one.
for (const deck of DECK_ORDER) for (let n = 2; n <= 8; n++) for (const seed of [1, 2, 3]) {
  const g = E.newGame(P(n), { deck }, 0, { rint: rintOf(seeded(seed * 97 + n)) });
  const plan = E.deckPlan(n);
  assert.equal(g.mid.length, plan.extra, 'the leftovers start in the middle pile');
  assert.equal(g.size, plan.size);
  const all = Object.values(g.stacks).flat().concat(g.mid);
  assert.equal(all.length, plan.size, `deal ${deck} ${n}`);
  assert.equal(new Set(all).size, plan.size, 'no card dealt twice');
  assert.deepEqual([0, 1, 2, 3, 4].map((t) => all.filter((i) => DECKS[deck].cards[i].r === t).length), plan.counts, 'tier split');
  for (const p of g.players) assert.equal(g.stacks[p.id].length, plan.perPlayer, `even deal ${n}`);
  for (let t = 0; t < 5; t++) {
    const per = g.players.map((p) => g.stacks[p.id].filter((i) => DECKS[deck].cards[i].r === t).length);
    assert.ok(Math.max(...per) - Math.min(...per) <= 1, `tier ${t} mix for ${n} players: ${per}`);
  }
}
// The leftovers from the deal go to whoever wins the first round.
{
  const g = E.newGame(P(5), { deck: 'heroes', limit: 0 }, 0, { rint: rintOf(seeded(5)) });
  const left = g.mid.slice();
  assert.equal(left.length, 1);
  E.tick(g, { now: E.T.deal });
  for (let k = 0; k < 20 && !g.last?.winner; k++) {
    E.act(g, g.chooser, { type: 'pick', stat: 1 }, { now: E.T.deal + 1 });
    if (!g.last.winner) E.tick(g, { now: g.ends });
  }
  assert.ok(g.last.bonus.includes(left[0]), 'the first winner takes the leftover card');
}
// Different games draw different cards from the pool.
{
  const a = new Set(Object.values(E.newGame(P(2), { deck: 'myth' }, 0).stacks).flat());
  const b = Object.values(E.newGame(P(2), { deck: 'myth' }, 0).stacks).flat();
  assert.ok(b.some((i) => !a.has(i)), 'a new draw each game');
}

// Build a small hand-made game for exact rule checks.
function fixed(stacks, mid = [], deck = 'myth') {
  const ids = Object.keys(stacks);
  const g = E.newGame(ids.map((id) => ({ id, name: id })), { deck, pickSec: 10, limit: 0 }, 0);
  g.stacks = JSON.parse(JSON.stringify(stacks));
  g.mid = mid.slice();
  g.chooser = ids[0];
  g.wins = Object.fromEntries(ids.map((id) => [id, 0]));
  return g;
}
const idx = (deck, name) => DECKS[deck].cards.findIndex((c) => c.n === name);
const M = (n) => idx('myth', n);
const firstRint = () => 0; // always draw the first card in a stack

// Highest value wins every revealed card plus the middle pile.
{
  const g = fixed({ a: [M('Bhima'), M('Nakula')], b: [M('Shakuni')], c: [M('Vibhishana')] }, [M('Sudama')]);
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(g.phase, 'pick');
  assert.equal(g.top.a, M('Bhima'));
  assert.equal(E.act(g, 'b', { type: 'pick', stat: 0 }, { now: 4100 }), "It's not your pick");
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 1, round: g.round }, { now: 4100 }), ''); // Shakti: Bhima 8,300
  assert.equal(g.last.winner, 'a');
  assert.deepEqual(g.last.bonus, [M('Sudama')]);
  assert.equal(g.stacks.a.length, 5);
  assert.equal(g.mid.length, 0);
  assert.deepEqual(g.last.outNow.sort(), ['b', 'c']);
  assert.equal(g.phase, 'reveal');
  E.tick(g, { now: 4100 + E.T.reveal });
  assert.equal(g.phase, 'over');
  assert.equal(g.result, 'all');
  assert.equal(E.standings(g)[0].id, 'a');
}

// A tie sends the revealed cards to the middle pile, and the same player calls again.
{
  const d = DECKS.myth.cards;
  // find two Common cards with the same value on some stat
  let pair = null;
  outer: for (let s = 0; s < d[0].s.length; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && !d[i].gk && !d[j].gk && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  assert.ok(pair, 'a tie exists in the deck');
  const [i, j, s] = pair;
  const spare = d.findIndex((c, k) => k !== i && k !== j && c.r > 0);
  const g = fixed({ a: [i, spare], b: [j, M('Bhima')] });
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.tie, true);
  assert.deepEqual(g.mid.sort(), [i, j].sort());
  assert.equal(g.chooser, 'a', 'the caller calls again after a tie');
  assert.equal(g.last.next, 'a');
  E.tick(g, { now: 9200, rint: firstRint });
  assert.equal(g.phase, 'pick');
  assert.equal(g.chooser, 'a');
  assert.equal(g.top.a, spare, 'the next card from the top of the pile');
}

// A top-tier card wins any tie it is part of, and takes the middle pile.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < d[0].s.length; s++) for (let i = 0; i < d.length; i++) for (let j = 0; j < d.length; j++)
    if (d[i].r === 0 && d[j].r !== 0 && !d[j].gk && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  assert.ok(pair, 'a top-tier tie exists');
  const [i, j, s] = pair;
  const g = fixed({ a: [j, M('Sudama')], b: [i, M('Nakula')] }, [M('Valmiki')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.winner, 'b');
  assert.equal(g.last.legend, true);
  assert.deepEqual(g.last.bonus, [M('Valmiki')]);
  assert.equal(g.chooser, 'b');
}
// Real trump-card rules: the top card is played in order, won cards go to the bottom of the winner's pile,
// and the winner calls the next stat. Anyone out of cards passes the call clockwise.
{
  const g = fixed({ a: [M('Bhima'), M('Arjuna'), M('Karna')], b: [M('Nakula'), M('Sahadeva'), M('Vidura')], c: [M('Shakuni')], d: [M('Sudama'), M('Valmiki'), M('Vyasa')] });
  E.tick(g, { now: 4000 });
  assert.deepEqual([g.top.a, g.top.b, g.top.d], [M('Bhima'), M('Nakula'), M('Sudama')], 'everyone plays their top card');
  g.chooser = 'b';
  E.act(g, 'b', { type: 'pick', stat: 0 }, { now: 4100 }); // Bhima's Rank (#14) wins: the lowest Rank wins
  assert.equal(g.last.winner, 'a');
  assert.deepEqual(g.last.outNow, ['c']);
  assert.equal(g.chooser, 'a', 'the winner calls next');
  assert.deepEqual(g.stacks.a.slice(0, 2), [M('Arjuna'), M('Karna')], 'the next cards move up');
  assert.equal(g.stacks.a[2], M('Bhima'), "the winner's own card goes to the bottom first");
  assert.equal(g.stacks.a.length, 6);
  E.tick(g, { now: 9200 });
  assert.equal(g.top.a, M('Arjuna'));
  // A winner who is then knocked out passes the call clockwise.
  const h = fixed({ a: [M('Sudama')], b: [M('Krishna'), M('Vyasa')], c: [M('Vidura'), M('Valmiki')] });
  E.tick(h, { now: 4000 });
  E.act(h, 'a', { type: 'pick', stat: 0 }, { now: 4100 });
  assert.equal(h.last.winner, 'b');
  assert.equal(h.chooser, 'b');
}

// A hand is shuffled after the deal, so top-tier cards don't all come first.
{
  let firstTop = 0;
  for (let k = 0; k < 40; k++) {
    const g = E.newGame(P(2), { deck: 'heroes' }, 0, { rint: rintOf(seeded(k + 3)) });
    if (DECKS.heroes.cards[g.stacks.p0[0]].r === 0 || DECKS.heroes.cards[g.stacks.p1[0]].r === 0) firstTop++;
  }
  assert.ok(firstTop < 20, 'top cards are spread through the hand ' + firstTop);
}

// Over a whole game the winner of each round calls the next one (the caller again after a tie).
{
  const ids = ['p1', 'p2', 'p3', 'p4'];
  const rnd = seeded(7);
  const rint = (k) => Math.floor(rnd() * k);
  const g = E.newGame(ids.map((id) => ({ id, name: id })), { deck: 'heroes', pickSec: 10, limit: 10 }, 0, { rint });
  let now = 0, prev = null;
  for (let step = 0; step < 40000 && g.phase !== 'over'; step++) {
    now += 500;
    E.tick(g, { now, rint });
    if (g.phase === 'pick' && g.round !== prev) {
      if (prev !== null) {
        let expect = g.last.winner || g.last.chooser;
        if (!g.stacks[expect].length) { const o = ids.slice(ids.indexOf(expect) + 1).concat(ids.slice(0, ids.indexOf(expect) + 1)); expect = o.find((id) => g.stacks[id].length); }
        assert.equal(g.chooser, expect, `round ${g.round}: the winner calls`);
      }
      prev = g.round;
      E.act(g, g.chooser, { type: 'pick', stat: botStat(g.deck, g.top[g.chooser], 'easy', rnd) }, { now });
    }
  }
  assert.equal(g.phase, 'over');
}

// Everyone runs out on a tie: the chooser takes the middle pile and wins.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < d[0].s.length; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && !d[i].gk && !d[j].gk && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  const [i, j, s] = pair;
  const g = fixed({ a: [i], b: [j] }, [M('Valmiki')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.stacks.a.length, 3);
  E.tick(g, { now: 9200 });
  assert.equal(g.phase, 'over');
  assert.equal(E.standings(g)[0].id, 'a');
}

// The last player standing collects the middle pile, so the winner always ends with every card.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < d[0].s.length; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && !d[i].gk && !d[j].gk && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  const [i, j, s] = pair;
  const g = fixed({ a: [i, M('Sudama')], b: [j] }, [M('Valmiki')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.tie, true);
  assert.deepEqual(g.last.outNow, ['b']);
  E.tick(g, { now: 9200 });
  assert.equal(g.phase, 'over');
  assert.equal(g.stacks.a.length, 4);
  assert.equal(g.mid.length, 0);
}

// Timeout: the game picks the chooser's strongest stat. Offline choosers are picked for sooner.
{
  const g = fixed({ a: [M('Arjuna'), M('Nakula')], b: [M('Shakuni'), M('Sudama')] });
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(E.tick(g, { now: 4000 + 9000 }), false);
  E.tick(g, { now: 4000 + 10000 });
  assert.equal(g.phase, 'reveal');
  assert.equal(g.stat, E.bestStat('myth', M('Arjuna')));
  assert.equal(g.last.auto, true);
  const h = fixed({ a: [M('Arjuna')], b: [M('Shakuni')] });
  E.tick(h, { now: 4000, rint: firstRint });
  E.tick(h, { now: 4000 + E.T.offline, online: new Set(['b']) });
  assert.equal(h.phase, 'reveal', 'offline chooser picked for');
}

// Late pick from an old round is ignored.
{
  const g = fixed({ a: [M('Arjuna'), M('Nakula')], b: [M('Shakuni'), M('Sudama')] });
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 1, round: g.round - 1 }, { now: 4100 }), 'Too late');
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 9 }, { now: 4100 }), 'Pick a stat');
}

// Time limit: the game ends after the round in play, and most cards wins (ties go to more rounds won).
{
  const g = E.newGame(P(3), { deck: 'stars', limit: 5, pickSec: 10 }, 0);
  assert.equal(g.gameEnds, E.T.deal + 5 * 60000);
  let now = 0;
  const rint = rintOf(seeded(7));
  while (g.phase !== 'over' && now < 3600e3) {
    now += 250;
    E.tick(g, { now, rint });
    const a = botAction(g, g.chooser);
    if (a && now - g.phaseAt > 500) E.act(g, g.chooser, a, { now });
  }
  assert.equal(g.phase, 'over');
  if (g.result === 'time') assert.ok(now >= g.gameEnds && now <= g.gameEnds + 20000, 'ends soon after the limit');
  const st = E.standings(g);
  for (let k = 1; k < st.length; k++) assert.ok(st[k - 1].cards > st[k].cards || (st[k - 1].cards === st[k].cards && st[k - 1].wins >= st[k].wins));
  const total = Object.values(g.stacks).reduce((a, b) => a + b.length, 0) + g.mid.length;
  assert.equal(total, g.size, 'no card lost or made up');
}

// ---------- bots ----------
{
  const arj = M('Arjuna');
  assert.equal(botStat('myth', arj, 'hard'), E.bestStat('myth', arj));
  const ord = E.statOrder('myth', arj);
  assert.notEqual(E.bestStat('myth', arj), ord[ord.length - 1], "Arjuna's best is not his weakest stat");
  const counts = new Array(DECKS.myth.stats.length).fill(0);
  const r = seeded(3);
  for (let k = 0; k < 2000; k++) counts[botStat('myth', arj, 'easy', r)]++;
  assert.ok(counts.filter((x) => x > 0).length >= 4, 'easy bots vary their picks');
  assert.ok(counts[E.bestStat('myth', arj)] > counts[ord[ord.length - 1]], 'easy bots still prefer strong stats');
}

// Full bot games on every deck and table size finish, keep every card, and crown someone.
for (const deck of DECK_ORDER) for (let n = 2; n <= 8; n++) for (const level of E.LEVELS) {
  const g = E.newGame(P(n), { deck, limit: 0, level }, 0);
  let now = 0;
  const rint = rintOf(seeded(n * 31 + deck.length));
  let rounds = 0;
  while (g.phase !== 'over' && rounds < 5000) {
    now += 500;
    if (E.tick(g, { now, rint }) && g.phase === 'pick') rounds++;
    const a = botAction(g, g.chooser);
    if (a) E.act(g, g.chooser, a, { now });
    const total = Object.values(g.stacks).reduce((x, y) => x + y.length, 0) + g.mid.length;
    assert.equal(total, g.size);
  }
  // Without a time limit some games can run very long; the cap keeps the test quick.
  if (g.phase === 'over') assert.equal(E.standings(g)[0].cards, g.size, `${deck} ${n} ${level}`);
}

// Hard bots beat easy bots more often than not.
{
  let hard = 0;
  const games = 120;
  for (let k = 0; k < games; k++) {
    const seats = [{ id: 'h', name: 'H', bot: true }, { id: 'e', name: 'E', bot: true }];
    const g = E.newGame(seats, { deck: 'heroes', limit: 15 }, 0);
    const r = seeded(k + 11), rint = rintOf(r);
    let now = 0;
    while (g.phase !== 'over') {
      now += 500;
      E.tick(g, { now, rint });
      if (g.phase === 'pick') E.act(g, g.chooser, { type: 'pick', stat: botStat(g.deck, g.top[g.chooser], g.chooser === 'h' ? 'hard' : 'easy', r) }, { now });
    }
    if (E.standings(g)[0].id === 'h') hard++;
  }
  assert.ok(hard > games * 0.55, `hard bots should win more (${hard}/${games})`);
}

// ---------- lowest wins, Ulta and the Giant Killer ----------
const H = (n) => idx('heroes', n);
// Rank: the lowest number wins. Weight: the lightest wins.
{
  const g = fixed({ a: [H('Penguin'), H('Robin')], b: [H('Thanos'), H('Joker')] }, [], 'heroes');
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: 0 }, { now: 4100 });
  assert.equal(g.last.winner, 'b', 'Rank #1 beats Rank #70');
  assert.equal(g.last.low, true);
  const h = fixed({ a: [H('Rocket'), H('Robin')], b: [H('Hulk'), H('Joker')] }, [], 'heroes');
  E.tick(h, { now: 4000, rint: firstRint });
  E.act(h, 'a', { type: 'pick', stat: 5 }, { now: 4100 });
  assert.equal(h.last.winner, 'a', 'Rocket at 25 kg beats Hulk at 635 kg');
}
// Ulta flips the call for one round, once per game for each player.
{
  const g = fixed({ a: [H('Joker'), H('Robin'), H('Riddler')], b: [H('Thanos'), H('Hulk'), H('Superman')] }, [], 'heroes');
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 1, ulta: true, round: g.round }, { now: 4100 }), '');
  assert.equal(g.last.ulta, true);
  assert.equal(g.last.low, true, 'Ulta on Power: the lowest Power wins');
  assert.equal(g.last.winner, 'a', 'Joker (300) beats Thanos (9,900) on an Ulta');
  assert.equal(g.ulta.a, 1);
  assert.equal(g.chooser, 'a', 'the winner calls next');
  E.tick(g, { now: 4100 + E.T.reveal, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: 1 }, { now: 9300 }); // Power: Hulk beats Robin
  assert.equal(g.last.winner, 'b');
  E.tick(g, { now: 9300 + E.T.reveal, rint: firstRint });
  E.act(g, 'b', { type: 'pick', stat: 0, ulta: true }, { now: 15000 }); // b's Ulta on Rank: the highest Rank number wins
  assert.equal(g.last.low, false);
  assert.equal(g.last.winner, 'a', 'Riddler #69 beats Superman #2 on an Ulta');
  E.tick(g, { now: 15000 + E.T.reveal, rint: firstRint });
  assert.equal(g.chooser, 'a');
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 1, ulta: true }, { now: 15000 }), 'Your Ulta is used up');
  assert.equal(g.phase, 'pick', 'a refused Ulta changes nothing');
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 1, ulta: 'yes' }, { now: 15000 }), '', 'only ulta: true counts');
  assert.equal(g.last.ulta, false);
}
// The Giant Killer beats any top-tier card, whatever the stat; against anyone else it plays as normal.
{
  const g = fixed({ a: [H('Thanos'), H('Robin')], b: [H('Ant-Man'), H('Joker')], c: [H('Iron Man'), H('Penguin')] }, [H('Riddler')], 'heroes');
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: 1 }, { now: 4100 }); // Power: Thanos 9,900 would win
  assert.equal(g.last.winner, 'b');
  assert.deepEqual(g.last.giant, ['a']);
  assert.deepEqual(g.last.bonus, [H('Riddler')]);
  assert.equal(g.stacks.b.length, 5);
  const h = fixed({ a: [H('Iron Man'), H('Robin')], b: [H('Ant-Man'), H('Joker')] }, [], 'heroes');
  E.tick(h, { now: 4000, rint: firstRint });
  E.act(h, 'a', { type: 'pick', stat: 1 }, { now: 4100 });
  assert.equal(h.last.winner, 'a', 'no top card on the table, so Power decides');
  assert.equal(h.last.giant, null);
  const m = fixed({ a: [M('Krishna'), M('Sudama')], b: [M('Vamana'), M('Valmiki')] });
  E.tick(m, { now: 4000, rint: firstRint });
  E.act(m, 'a', { type: 'pick', stat: 0 }, { now: 4100 });
  assert.equal(m.last.winner, 'b', 'Vamana fells Krishna');
  assert.ok(E.highlights(m).some((x) => x.name === 'Giant Killer'));
}
// Bots save their Ulta for a weak card with one very weak stat, and use it at most once.
{
  const groot = H('Groot');
  assert.equal(botUlta('heroes', groot, 'hard'), 4, 'Groot flips his Brains of 2');
  assert.equal(botUlta('heroes', H('Thanos'), 'hard'), null, 'a super card never needs Ulta');
  const g = fixed({ a: [groot, groot, groot], b: [H('Joker'), H('Robin'), H('Riddler')] }, [], 'heroes');
  g.level = 'hard';
  E.tick(g, { now: 4000, rint: firstRint });
  const a1 = botAction(g, 'a');
  assert.deepEqual([a1.stat, a1.ulta], [4, true]);
  E.act(g, 'a', a1, { now: 4100 });
  g.chooser = 'a';
  E.tick(g, { now: 4100 + E.T.reveal, rint: firstRint });
  g.chooser = 'a';
  assert.equal(botAction(g, 'a').ulta, undefined, 'the Ulta is spent');
}

console.log('stat tests passed');

// ---------- the card list ----------
{
  const base = JSON.parse(fs.readFileSync(new URL('../stat/cards.json', import.meta.url), 'utf8'));
  assert.deepEqual(applyCards(base), [], 'every bundled entry is usable');
  const n = DECKS.myth.cards.length;
  const sig = deckSig('myth');
  for (const name of ['Krishna', 'Rama', 'Hanuman', 'Ganesha', 'Kamsa', 'Lakshmana', 'Bharata', 'Surya', 'Vayu', 'Agni', 'Indra', 'Kartikeya'])
    assert.ok(DECKS.myth.cards.some((c) => c.n === name), name + ' is in Mythology');
  // Database entries add a card, replace one by key, or hide one; broken entries are skipped, not fatal.
  const skipped = applyCards(null, {
    // Old-format Mythology entries (stats out of 100) sit under "myth" and are ignored.
    myth: { 'old-shani': { name: 'Shani', icon: '🪐', tier: 'Tamra', stats: '70, 75, 88, 95, 60' } },
    myth2: {
      'test-new': { name: 'Test Figure', icon: '⭐', tier: 'Loha', stats: '10, 20, 3, 30, 4, 50', source: 'Test', line: 'A test card' },
      arjuna: { name: 'Arjuna', icon: '🏹', tier: 'Swarna', stats: { 0: 9, 1: 8600, 2: 38, 3: 16, 4: 7, 5: 90 }, source: 'Mahabharata', line: 'Changed', giantKiller: 'true' },
      kamsa: { off: true },
      broken: { name: 'Broken', tier: 'Nope', stats: [1, 2, 3, 4, 5] },
      short: { name: 'Short', tier: 'Loha', stats: [1, 2] },
      copy: { name: 'Hanuman', tier: 'Loha', stats: [1, 2, 3, 4, 5] },
    },
  });
  assert.equal(skipped.length, 3, 'three bad entries skipped: ' + skipped.join(' | '));
  assert.equal(DECKS.myth.cards.length, n, 'one added, one hidden');
  const arj = DECKS.myth.cards.find((c) => c.n === 'Arjuna');
  assert.equal(arj.r, 1); assert.equal(arj.s[5], 90); assert.equal(arj.f, 'Mahabharata: Changed'); assert.equal(arj.gk, true);
  assert.ok(!DECKS.myth.cards.some((c) => c.n === 'Shani'), 'old-format entries are ignored');
  assert.ok(!DECKS.myth.cards.some((c) => c.n === 'Kamsa'));
  assert.equal(DECKS.myth.cards.at(-1).n, 'Test Figure', 'new entries come after the bundled list');
  assert.deepEqual(DECKS.myth.cards.at(-1).s, [10, 20, 3, 30, 4, 50], 'stats typed as text');
  assert.notEqual(deckSig('myth'), sig, 'the fingerprint changes with the list');
  const g = E.newGame([1, 2, 3, 4].map((i) => ({ id: 'p' + i, name: 'p' + i })), { deck: 'myth' }, 0);
  assert.equal(g.drawn.length, E.deckPlan(4).size);
  // A tiny list still deals a full, even deck by borrowing from the next tier.
  applyCards(null, { heroes2: Object.fromEntries(Object.keys(base.heroes).filter((k) => base.heroes[k].tier === 'S class').slice(1).map((k) => [k, { off: true }])) });
  assert.equal(DECKS.heroes.cards.filter((c) => c.r === 0).length, 1);
  const h = E.newGame([1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: 'p' + i, name: 'p' + i })), { deck: 'heroes' }, 0);
  assert.equal(h.drawn.length, 36);
  assert.equal(new Set(h.drawn).size, 36);
  assert.equal(h.mid.length, 4, '8 players: 4 leftovers wait in the middle');
  applyCards(base);
  assert.equal(deckSig('myth'), sig, 'back to the bundled list');
}
console.log('card list tests passed');
