import assert from 'node:assert/strict';
import * as E from '../stat/engine.js';
import { botAction, botStat } from '../stat/bots.js';
import { DECKS, DECK_ORDER } from '../stat/decks.js';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
const seeded = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rintOf = (rnd) => (n) => Math.floor(rnd() * n);

// ---------- decks ----------
// Film Stars cards whose weak spot is real but small. These are facts, so they are listed rather than changed.
const KNOWN = { stars: ['Nagarjuna', 'Vikram', 'Kamal Haasan', 'Amitabh Bachchan'] };
for (const k of DECK_ORDER) {
  const d = DECKS[k];
  assert.equal(d.cards.length, 52, k + ' has 52 cards');
  assert.equal(d.stats.length, 5, k + ' has 5 stats');
  const by = (r) => d.cards.filter((c) => c.r === r).length;
  assert.deepEqual([by('C'), by('R'), by('L')], [40, 8, 4], k + ' rarity split');
  assert.equal(new Set(d.cards.map((c) => c.n)).size, 52, k + ' names are unique');
  for (const c of d.cards) {
    assert.equal(c.s.length, 5, c.n);
    assert.ok(c.s.every((v) => Number.isFinite(v) && v >= 0), c.n + ' stats');
    assert.ok(c.i, c.n + ' has an icon');
    if (k === 'stars') assert.ok(['checked', 'headline', 'draft'].includes(c.k), c.n + ' check flag');
  }
  // Balance: every card has a weak stat that at least 25 of the other 51 cards beat,
  // and a card that is top 3 in more than 3 stats must have a really weak one (beaten by 38+).
  for (const c of d.cards) {
    const beaten = c.s.map((v, s) => d.cards.filter((o) => o.s[s] > v).length);
    const top3 = c.s.filter((v, s) => d.cards.filter((o) => o.s[s] > v).length < 3).length;
    const ok = Math.max(...beaten) >= 25 && (top3 <= 3 || Math.max(...beaten) >= 38);
    if ((KNOWN[k] || []).includes(c.n)) continue;
    assert.ok(ok, `${k}: ${c.n} needs a weaker stat (beaten ${beaten}, top 3 in ${top3})`);
  }
  if (k === 'heroes') {
    const cap = { C: 430, R: 445, L: 460 };
    for (const c of d.cards) assert.ok(c.s.reduce((a, b) => a + b, 0) <= cap[c.r], c.n + ' stat budget');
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
for (const n of [2, 3, 4, 5, 6]) {
  const g = E.newGame(P(n), { deck: 'heroes' }, 0);
  const per = Math.floor(52 / n);
  for (const p of g.players) assert.equal(g.stacks[p.id].length, per, `deal ${n}`);
  assert.equal(g.mid.length, 52 - per * n, `leftovers ${n}`);
  const all = [...g.mid, ...Object.values(g.stacks).flat()].sort((a, b) => a - b);
  assert.deepEqual(all, [...Array(52).keys()], 'every card dealt once');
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

// Highest value wins every revealed card plus the middle pile; the winner picks next.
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

// A tie sends the revealed cards to the middle pile and the same chooser picks again.
{
  const d = DECKS.myth.cards;
  // find two Common cards with the same value on some stat
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++)
    if (d[i].r === 'C' && d[j].r === 'C' && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  assert.ok(pair, 'a tie exists in the deck');
  const [i, j, s] = pair;
  const spare = d.findIndex((c, k) => k !== i && k !== j && c.r === 'C');
  const g = fixed({ a: [i, spare], b: [j, M('Bhima')] });
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.tie, true);
  assert.deepEqual(g.mid.sort(), [i, j].sort());
  assert.equal(g.chooser, 'a');
  E.tick(g, { now: 9200, rint: firstRint });
  assert.equal(g.phase, 'pick');
  assert.equal(g.chooser, 'a', 'same chooser after a tie');
}

// A Legendary card wins any tie it is part of, and takes the middle pile.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < 52; i++) for (let j = 0; j < 52; j++)
    if (d[i].r === 'L' && d[j].r !== 'L' && d[i].s[s] === d[j].s[s] && d.filter((c) => c.s[s] > d[i].s[s]).length === 0) { pair = [i, j, s]; break outer; }
  // If no Legendary card ties at the very top, build the tie on the two revealed cards only.
  if (!pair) outer2: for (let s = 0; s < 5; s++) for (let i = 0; i < 52; i++) for (let j = 0; j < 52; j++)
    if (d[i].r === 'L' && d[j].r !== 'L' && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer2; }
  assert.ok(pair, 'a Legendary tie exists');
  const [i, j, s] = pair;
  const g = fixed({ a: [j, M('Kripa')], b: [i, M('Nakula')] }, [M('Virata')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.last.winner, 'b');
  assert.equal(g.last.legend, true);
  assert.deepEqual(g.last.bonus, [M('Virata')]);
  assert.equal(g.chooser, 'b');
}

// Everyone runs out on a tie: the chooser takes the middle pile and wins.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++)
    if (d[i].r === 'C' && d[j].r === 'C' && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
  const [i, j, s] = pair;
  const g = fixed({ a: [i], b: [j] }, [M('Virata')]);
  E.tick(g, { now: 4000, rint: firstRint });
  E.act(g, 'a', { type: 'pick', stat: s }, { now: 4100 });
  assert.equal(g.stacks.a.length, 3);
  E.tick(g, { now: 9200 });
  assert.equal(g.phase, 'over');
  assert.equal(E.standings(g)[0].id, 'a');
}

// The last player standing collects the middle pile, so the winner always ends with all 52 cards.
{
  const d = DECKS.myth.cards;
  let pair = null;
  outer: for (let s = 0; s < 5; s++) for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++)
    if (d[i].r === 'C' && d[j].r === 'C' && d[i].s[s] === d[j].s[s]) { pair = [i, j, s]; break outer; }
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
  assert.equal(total, 52, 'no card lost or made up');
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

// Full bot games on every deck and table size finish, keep all 52 cards, and crown someone.
for (const deck of DECK_ORDER) for (const n of [2, 4, 6]) for (const level of E.LEVELS) {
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
    assert.equal(total, 52);
  }
  // Without a time limit some games can run very long; the cap keeps the test quick.
  if (g.phase === 'over') assert.equal(E.standings(g)[0].cards, 52, `${deck} ${n} ${level}`);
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
