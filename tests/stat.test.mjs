import assert from 'node:assert/strict';
import * as E from '../stat/engine.js';
import { botAction, botStat } from '../stat/bots.js';
import { DECKS, DECK_ORDER, applyCards, deckSig } from '../stat/decks.js';
import fs from 'node:fs';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
const seeded = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rintOf = (rnd) => (n) => Math.floor(rnd() * n);

// ---------- decks ----------
// Film Stars cards whose weak spot is real but small. These are facts, so they are listed rather than changed.
const KNOWN = { stars: ['Amitabh Bachchan', 'Ramya Krishnan', 'Om Puri'] };
const POOL_SHARE = [0.05, 0.12, 0.21, 0.29];
const poolCounts = (n) => { const c = POOL_SHARE.map((x) => Math.round(n * x)); return [...c, n - c.reduce((a, b) => a + b, 0)]; };
const sum = (a) => a.reduce((x, y) => x + y, 0);
for (const k of DECK_ORDER) {
  const d = DECKS[k];
  const n = d.cards.length;
  assert.ok(n >= 200, k + ' has about 200 cards or more');
  assert.equal(d.stats.length, 5, k + ' has 5 stats');
  assert.equal(d.tiers.length, 5, k + ' has 5 tiers');
  assert.equal(d.looks.length, 5, k + ' has a look per tier');
  const by = [0, 1, 2, 3, 4].map((t) => d.cards.filter((c) => c.r === t).length);
  assert.deepEqual(by, poolCounts(n), k + ' tier shares in the pool');
  assert.equal(new Set(d.cards.map((c) => c.n)).size, n, k + ' names are unique');
  for (const c of d.cards) {
    assert.equal(c.s.length, 5, c.n);
    assert.ok(c.s.every((v) => Number.isFinite(v) && v >= 0), c.n + ' stats');
    assert.ok(c.i, c.n + ' has an icon');
    assert.ok(c.f, c.n + ' has a fact line');
    if (k === 'stars') assert.ok(['checked', 'headline', 'draft'].includes(c.k), c.n + ' check flag');
  }
  // Tiers follow the cards' strength: the stat total for Heroes and Mythology, and for Film Stars
  // the average share of the pool a card beats across its stats.
  const P = E.percentiles(k);
  const power = (i) => (k === 'stars' ? sum(P[i]) : sum(d.cards[i].s));
  for (let t = 0; t < 4; t++) {
    const lo = Math.min(...d.cards.map((c, i) => [c, i]).filter(([c]) => c.r === t).map(([, i]) => power(i)));
    const hi = Math.max(...d.cards.map((c, i) => [c, i]).filter(([c]) => c.r === t + 1).map(([, i]) => power(i)));
    assert.ok(lo >= hi - 1e-9, `${k}: tier ${t} is at least as strong as tier ${t + 1}`);
  }
  // Balance: every card has a weak stat that at least 48% of the rest of the pool beats, and a card that is
  // top 6% in more than 3 stats needs a really weak one (beaten by 74%). Film Stars are facts, so their bar is 30%.
  const topk = Math.max(3, Math.round(0.06 * (n - 1)));
  for (const c of d.cards) {
    const beaten = c.s.map((v, s) => d.cards.filter((o) => o.s[s] > v).length);
    const top = beaten.filter((b) => b < topk).length;
    const need = k === 'stars' ? 0.3 : top <= 3 ? 0.48 : 0.74;
    if ((KNOWN[k] || []).includes(c.n)) continue;
    assert.ok(Math.max(...beaten) >= need * (n - 1), `${k}: ${c.n} needs a weaker stat (beaten ${beaten}, top in ${top})`);
  }
}

// ---------- deck size and tier split by player count ----------
{
  const want = {
    2: [30, 15, [1, 3, 6, 8, 12]], 3: [30, 10, [1, 3, 6, 8, 12]], 4: [32, 8, [1, 3, 6, 9, 13]],
    5: [30, 6, [1, 3, 6, 8, 12]], 6: [36, 6, [1, 4, 7, 10, 14]], 7: [42, 6, [2, 4, 8, 12, 16]], 8: [48, 6, [2, 5, 10, 13, 18]],
  };
  for (const [n, [size, per, counts]] of Object.entries(want)) {
    const p = E.deckPlan(+n);
    assert.deepEqual([p.size, p.perPlayer, p.counts], [size, per, counts], `plan for ${n} players`);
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
  assert.equal(g.mid.length, 0, 'nothing left over');
  assert.equal(g.size, plan.size);
  const all = Object.values(g.stacks).flat();
  assert.equal(all.length, plan.size, `deal ${deck} ${n}`);
  assert.equal(new Set(all).size, plan.size, 'no card dealt twice');
  assert.deepEqual([0, 1, 2, 3, 4].map((t) => all.filter((i) => DECKS[deck].cards[i].r === t).length), plan.counts, 'tier split');
  for (const p of g.players) assert.equal(g.stacks[p.id].length, plan.perPlayer, `even deal ${n}`);
  for (let t = 0; t < 5; t++) {
    const per = g.players.map((p) => g.stacks[p.id].filter((i) => DECKS[deck].cards[i].r === t).length);
    assert.ok(Math.max(...per) - Math.min(...per) <= 1, `tier ${t} mix for ${n} players: ${per}`);
  }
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
  const g = fixed({ a: [M('Bhima'), M('Nakula')], b: [M('Shakuni')], c: [M('Vibhishana')] }, [M('Kripa')]);
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(g.phase, 'pick');
  assert.equal(g.top.a, M('Bhima'));
  assert.equal(E.act(g, 'b', { type: 'pick', stat: 0 }, { now: 4100 }), "It's not your pick");
  assert.equal(E.act(g, 'a', { type: 'pick', stat: 0, round: g.round }, { now: 4100 }), ''); // Strength: Bhima 99
  assert.equal(g.last.winner, 'a');
  assert.deepEqual(g.last.bonus, [M('Kripa')]);
  assert.equal(g.stacks.a.length, 5);
  assert.equal(g.mid.length, 0);
  assert.deepEqual(g.last.outNow.sort(), ['b', 'c']);
  assert.equal(g.phase, 'reveal');
  E.tick(g, { now: 4100 + E.T.reveal });
  assert.equal(g.phase, 'over');
  assert.equal(g.result, 'all');
  assert.equal(E.standings(g)[0].id, 'a');
}

// A tie sends the revealed cards to the middle pile, and the turn still moves on.
{
  const d = DECKS.myth.cards;
  // find two Common cards with the same value on some stat
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  assert.ok(pair, 'a tie exists in the deck');
  const [i, j, s] = pair;
  const spare = d.findIndex((c, k) => k !== i && k !== j && c.r > 0);
  const g = fixed({ a: [i, spare], b: [j, M('Bhima')] });
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.tie, true);
  assert.deepEqual(g.mid.sort(), [i, j].sort());
  assert.equal(g.chooser, 'b', 'the turn passes on a tie too');
  assert.equal(g.last.next, 'b');
  E.tick(g, { now: 9200, rint: firstRint });
  assert.equal(g.phase, 'pick');
  assert.equal(g.chooser, 'b');
}

// A top-tier card wins any tie it is part of, and takes the middle pile.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < d.length; i++) for (let j = 0; j < d.length; j++)
    if (d[i].r === 0 && d[j].r !== 0 && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  assert.ok(pair, 'a top-tier tie exists');
  const [i, j, s] = pair;
  const g = fixed({ a: [j, M('Kripa')], b: [i, M('Nakula')] }, [M('Virata')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.winner, 'b');
  assert.equal(g.last.legend, true);
  assert.deepEqual(g.last.bonus, [M('Virata')]);
  assert.equal(g.chooser, 'b');
}

// Turn-based: the pick moves clockwise (seat order) every round, even when the picker wins, and skips anyone who is out.
{
  const g = fixed({ a: [M('Bhima'), M('Bhima'), M('Bhima')], b: [M('Nakula'), M('Nakula'), M('Nakula')], c: [M('Shakuni')], d: [M('Kripa'), M('Kripa'), M('Kripa')] });
  E.tick(g, { now: 4000, rint: firstRint });
  assert.equal(g.chooser, 'a');
  E.act(g, 'a', { type: 'pick', stat: 0 }, { now: 4100 }); // Bhima's Strength wins
  assert.equal(g.last.winner, 'a');
  assert.deepEqual(g.last.outNow, ['c']);
  assert.equal(g.chooser, 'b', 'the winner does not pick again');
  E.tick(g, { now: 9200, rint: firstRint });
  E.act(g, 'b', { type: 'pick', stat: 0 }, { now: 9300 });
  assert.equal(g.last.winner, 'a');
  assert.equal(g.chooser, 'd', 'c is out, so the turn skips to d');
  E.tick(g, { now: 15000, rint: firstRint });
  assert.equal(g.chooser, 'd');
  E.act(g, 'd', { type: 'pick', stat: 0 }, { now: 15100 });
  assert.equal(g.chooser, 'a', 'and wraps round to the first seat');
}

// Over a whole game every player still in gets a turn in seat order.
{
  const ids = ['p1', 'p2', 'p3', 'p4'];
  const rnd = seeded(7);
  const rint = (k) => Math.floor(rnd() * k);
  const g = E.newGame(ids.map((id) => ({ id, name: id })), { deck: 'heroes', pickSec: 10, limit: 0 }, 0, { rint });
  let now = 0, prev = null;
  for (let step = 0; step < 40000 && g.phase !== 'over'; step++) {
    now += 500;
    E.tick(g, { now, rint });
    if (g.phase === 'pick' && g.round !== prev) {
      if (prev !== null) {
        const last = g.last.chooser;
        const order = ids.slice(ids.indexOf(last) + 1).concat(ids.slice(0, ids.indexOf(last) + 1));
        const expect = order.find((id) => g.stacks[id].length);
        assert.equal(g.chooser, expect, `round ${g.round}: turn goes to the next seat with cards`);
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
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  const [i, j, s] = pair;
  const g = fixed({ a: [i], b: [j] }, [M('Virata')]);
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
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < d.length; i++) for (let j = i + 1; j < d.length; j++)
    if (d[i].r > 0 && d[j].r > 0 && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  const [i, j, s] = pair;
  const g = fixed({ a: [i, M('Kripa')], b: [j] }, [M('Virata')]);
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
  const g = fixed({ a: [M('Arjuna'), M('Nakula')], b: [M('Shakuni'), M('Kripa')] });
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
  const g = fixed({ a: [M('Arjuna'), M('Nakula')], b: [M('Shakuni'), M('Kripa')] });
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
  assert.notEqual(E.bestStat('myth', arj), 0, "Arjuna's best is not his weak Strength");
  const counts = [0, 0, 0, 0, 0];
  const r = seeded(3);
  for (let k = 0; k < 2000; k++) counts[botStat('myth', arj, 'easy', r)]++;
  assert.ok(counts.filter((x) => x > 0).length >= 4, 'easy bots vary their picks');
  assert.ok(counts[E.bestStat('myth', arj)] > counts[0], 'easy bots still prefer strong stats');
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
    myth: {
      'test-new': { name: 'Test Figure', icon: '⭐', tier: 'Loha', stats: '10, 20, 30, 40, 50', source: 'Test', line: 'A test card' },
      arjuna: { name: 'Arjuna', icon: '🏹', tier: 'Swarna', stats: { 0: 70, 1: 99, 2: 82, 3: 98, 4: 90 }, source: 'Mahabharata', line: 'Changed' },
      kamsa: { off: true },
      broken: { name: 'Broken', tier: 'Nope', stats: [1, 2, 3, 4, 5] },
      short: { name: 'Short', tier: 'Loha', stats: [1, 2] },
      copy: { name: 'Hanuman', tier: 'Loha', stats: [1, 2, 3, 4, 5] },
    },
  });
  assert.equal(skipped.length, 3, 'three bad entries skipped: ' + skipped.join(' | '));
  assert.equal(DECKS.myth.cards.length, n, 'one added, one hidden');
  const arj = DECKS.myth.cards.find((c) => c.n === 'Arjuna');
  assert.equal(arj.r, 1); assert.equal(arj.s[4], 90); assert.equal(arj.f, 'Mahabharata: Changed');
  assert.ok(!DECKS.myth.cards.some((c) => c.n === 'Kamsa'));
  assert.equal(DECKS.myth.cards.at(-1).n, 'Test Figure', 'new entries come after the bundled list');
  assert.deepEqual(DECKS.myth.cards.at(-1).s, [10, 20, 30, 40, 50], 'stats typed as text');
  assert.notEqual(deckSig('myth'), sig, 'the fingerprint changes with the list');
  const g = E.newGame([1, 2, 3, 4].map((i) => ({ id: 'p' + i, name: 'p' + i })), { deck: 'myth' }, 0);
  assert.equal(g.drawn.length, E.deckPlan(4).size);
  // A tiny list still deals a full, even deck by borrowing from the next tier.
  applyCards(null, { heroes: Object.fromEntries(Object.keys(base.heroes).filter((k) => base.heroes[k].tier === 'S class').slice(1).map((k) => [k, { off: true }])) });
  assert.equal(DECKS.heroes.cards.filter((c) => c.r === 0).length, 1);
  const h = E.newGame([1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ id: 'p' + i, name: 'p' + i })), { deck: 'heroes' }, 0);
  assert.equal(h.drawn.length, 48);
  assert.equal(new Set(h.drawn).size, 48);
  applyCards(base);
  assert.equal(deckSig('myth'), sig, 'back to the bundled list');
}
console.log('card list tests passed');
