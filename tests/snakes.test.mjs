import assert from 'node:assert/strict';
import * as E from '../snakes/engine.js';

const always = (v) => () => (v - 1) / 6 + 0.01;
const two = () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];

// The Classic board matches the approved design: 8 ladders up, 8 snakes down, no clashes.
{
  const b = E.BOARDS.classic;
  assert.equal(b.size, 100);
  assert.equal(b.ladders.length, 8);
  assert.equal(b.snakes.length, 8);
  for (const [a, t] of b.ladders) assert.ok(a < t && a > 1 && t <= 100, `ladder ${a}->${t}`);
  for (const [h, t] of b.snakes) assert.ok(h > t && t >= 1 && h < 100, `snake ${h}->${t}`);
  const starts = [...b.ladders, ...b.snakes].map((x) => x[0]);
  assert.equal(new Set(starts).size, starts.length, 'one jump per square');
  // geometry: square 1 bottom-left, 10 bottom-right, 11 right above 10, 100 top-left
  const c = (n) => E.cellXY(b, n);
  assert.ok(c(1).x < c(10).x && c(1).y === c(10).y);
  assert.equal(c(11).x, c(10).x);
  assert.ok(c(11).y < c(10).y);
  assert.ok(c(100).x < 100 && c(100).y < 100);
}

// Simulated games finish for every player count, with and without exact roll.
for (const exact of [true, false]) {
  for (let n = 2; n <= E.MAX_PLAYERS; n++) {
    let rolls = 0;
    const G = 200;
    for (let k = 0; k < G; k++) {
      const g = E.newGame(Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true })), { exact });
      let steps = 0;
      while (g.phase !== 'over' && steps < 20000) {
        const a = E.botMove(g);
        assert.deepEqual(a, { type: 'roll' });
        const r = E.apply(g, E.current(g).id, a, Math.random);
        assert.ok(r.ok, r.error);
        for (const p of g.players) assert.ok(p.pos >= 1 && p.pos <= 100);
        steps++;
      }
      assert.equal(g.phase, 'over');
      assert.equal(g.players.find((p) => p.id === g.winner).pos, 100);
      rolls += g.rolls;
      JSON.parse(JSON.stringify(g));
    }
    if (n === 2 || n === 4 || n === 8) console.log(`exact=${exact} n=${n}: avg rolls/game ${Math.round(rolls / G)}, per player ${Math.round(rolls / G / n)}`);
  }
}

// Turn order and plain moves.
{
  const g = E.newGame(two());
  g.turn = 0;
  assert.equal(E.apply(g, 'b', { type: 'roll' }).ok, false, 'not your turn');
  assert.equal(E.apply(g, 'a', { type: 'move' }).ok, false, 'only rolls');
  const r = E.apply(g, 'a', { type: 'roll' }, always(2));
  assert.ok(r.ok);
  assert.equal(g.players[0].pos, 3);
  assert.equal(g.turn, 1, 'turn passes');
  assert.equal(r.ev.d, 2);
  assert.deepEqual(r.ev.jumps, []);
}

// Ladders and snakes.
{
  const g = E.newGame(two());
  g.turn = 0;
  E.apply(g, 'a', { type: 'roll' }, always(3)); // 1 -> 4, ladder to 25
  assert.equal(g.players[0].pos, 25);
  assert.equal(g.events.at(-1).jumps[0].kind, 'ladder');
  assert.equal(g.events.at(-1).land, 4);
  g.players[1].pos = 12;
  E.apply(g, 'b', { type: 'roll' }, always(5)); // 12 -> 17, snake to 7
  assert.equal(g.players[1].pos, 7);
  assert.equal(g.events.at(-1).jumps[0].kind, 'snake');
  // a snake that ends on a ladder's foot: 87 -> 36, then ladder 36 -> 57
  g.players[0].pos = 84;
  E.apply(g, 'a', { type: 'roll' }, always(3));
  assert.equal(g.players[0].pos, 57);
  assert.deepEqual(g.events.at(-1).jumps.map((j) => [j.kind, j.from, j.to]), [['snake', 87, 36], ['ladder', 36, 57]]);
}

// Exact roll: overshoot stays put; without it, reaching 100 wins.
{
  const g = E.newGame(two(), { exact: true });
  g.turn = 0;
  g.players[0].pos = 97;
  E.apply(g, 'a', { type: 'roll' }, always(5));
  assert.equal(g.players[0].pos, 97, 'overshoot stays');
  assert.equal(g.events.at(-1).stay, true);
  assert.equal(g.phase, 'roll');
  g.players[1].pos = 96;
  E.apply(g, 'b', { type: 'roll' }, always(4));
  assert.equal(g.phase, 'over');
  assert.equal(g.winner, 'b');
  assert.equal(E.apply(g, 'a', { type: 'roll' }).ok, false, 'game over');
  assert.equal(E.standings(g)[0].id, 'b');

  const h = E.newGame(two(), { exact: false });
  h.turn = 0;
  h.players[0].pos = 97;
  E.apply(h, 'a', { type: 'roll' }, always(6));
  assert.equal(h.players[0].pos, 100);
  assert.equal(h.winner, 'a');
}

// Fair die: every face comes up.
{
  const seen = new Set();
  for (let i = 0; i < 600; i++) seen.add(1 + Math.floor(E.fairRandom() * 6));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);
}

console.log('snakes: all tests passed');
