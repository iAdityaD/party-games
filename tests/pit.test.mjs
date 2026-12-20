import assert from 'node:assert/strict';
import * as E from '../pit/engine.js';
import { botPick } from '../pit/bots.js';

const seats = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
const seeded = (s) => () => ((s = (s * 16807) % 2147483647) / 2147483647);
const place = (g, spots) => { for (const [id, x, y, a] of spots) Object.assign(E.player(g, id), { x, y, a }); };

// Settings stay in range.
assert.deepEqual(E.clampSettings({ levels: 99, time: 7, bots: 'x', total: 1 }), { levels: 7, time: 8, bots: 'normal', total: 2 });
assert.equal(E.clampSettings({ levels: 3 }).levels, 3);

// A laser goes straight and stops at the cage wall when it hits nobody. It never bounces.
{
  const t = E.trace(0, 0, 0, []);
  assert.ok(Math.abs(t.ex - E.CAGE) < 1e-3 && Math.abs(t.ey) < 1e-3 && t.hit === null);
  const t2 = E.trace(0.5, 0, 0, []);
  assert.ok(Math.abs(t2.ex - E.CAGE) < 1e-3, 'ends on the wall, no bounce back');
}

// A laser stops at the first player it touches, so a player in front shields the one behind.
{
  const g = E.newGame(seats(3), { levels: 5 });
  place(g, [['p0', -0.5, 0, 0], ['p1', 0, 0, Math.PI / 2], ['p2', 0.5, 0, Math.PI / 2]]);
  const rec = E.resolve(g, {});
  assert.deepEqual(rec.hits, [{ by: 'p0', id: 'p1' }]);
  assert.equal(E.player(g, 'p1').alive, false);
  assert.equal(E.player(g, 'p2').alive, true, 'shielded by p1');
  assert.equal(E.player(g, 'p0').hits, 1);
}

// Everyone fires at once: two players can knock each other out in the same volley.
{
  const g = E.newGame(seats(2), {});
  place(g, [['p0', -0.3, 0, 0], ['p1', 0.3, 0, Math.PI]]);
  E.resolve(g, {});
  assert.equal(E.alive(g).length, 0);
}

// A near miss misses.
{
  const g = E.newGame(seats(2), {});
  place(g, [['p0', -0.5, 0, 0.2], ['p1', 0.5, 0, Math.PI / 2]]);
  const rec = E.resolve(g, {});
  assert.equal(rec.hits.length, 0);
}

// Picks: hidden until the lock, clamped to the move range and to the floor.
{
  const g = E.newGame(seats(2), { levels: 5 });
  place(g, [['p0', 0, 0, 0]]);
  assert.equal(E.act(g, 'p0', { type: 'pick', x: 0.9, y: 0, a: 1 }), '');
  assert.ok(Math.abs(g.picks.p0.x - E.MOVE) < 1e-3, 'moves at most MOVE');
  place(g, [['p1', 0.8, 0, 0]]);
  E.act(g, 'p1', { type: 'pick', x: 1.5, y: 0, a: 0 });
  assert.ok(g.picks.p1.x < 1 - E.PR / 2, 'stays on the floor');
  assert.equal(E.act(g, 'p0', { type: 'pick', x: NaN, y: 0, a: 0 }), 'bad pick');
  assert.equal(E.act(g, 'zz', { type: 'pick', x: 0, y: 0, a: 0 }), 'not playing');
  // Both locking in ends the pick early.
  const now = Date.now();
  E.act(g, 'p0', { type: 'lock' }, { now }); E.act(g, 'p1', { type: 'lock' }, { now });
  assert.ok(g.ends <= now + 400);
}

// The outer ring cracks after a volley and drops at the next lock: anyone left on it falls.
{
  const g = E.newGame(seats(3), { levels: 4, time: 5 });
  let now = 1000;
  g.ends = now;
  place(g, [['p0', 0.9, 0, Math.PI / 2], ['p1', -0.2, 0, Math.PI / 2], ['p2', 0, -0.3, Math.PI]]);
  assert.ok(E.tick(g, { now }));
  assert.equal(g.phase, 'fire');
  assert.equal(g.last.dropped, false, 'nothing drops in volley 1');
  now += E.FIRE_MS;
  E.tick(g, { now });
  assert.equal(g.phase, 'pick');
  assert.equal(g.crack, true);
  assert.deepEqual(E.floors(g), { now: 1, next: 0.75 });
  // p0 stays out on the cracked ring; p1 and p2 step in.
  E.act(g, 'p1', { type: 'pick', x: -0.2, y: 0.1, a: Math.PI / 2 });
  E.act(g, 'p2', { type: 'pick', x: 0.1, y: -0.3, a: -Math.PI / 2 });
  now = g.ends; E.tick(g, { now });
  assert.deepEqual(g.last.fell, ['p0']);
  assert.equal(E.player(g, 'p0').out.how, 'fell');
  assert.equal(g.last.shots.some((s) => s.id === 'p0'), false, 'a fallen player does not fire');
  assert.equal(g.dropped, 1);
}

// Standings: winner first, then whoever lasted longest.
{
  const g = E.newGame(seats(3), {});
  E.player(g, 'p2').alive = false; E.player(g, 'p2').out = { volley: 1, how: 'hit' };
  E.player(g, 'p1').alive = false; E.player(g, 'p1').out = { volley: 2, how: 'fell' };
  g.winners = ['p0'];
  assert.deepEqual(E.standings(g).map((r) => [r.id, r.place]), [['p0', 1], ['p1', 2], ['p2', 3]]);
}

// Bots always pick a spot on the safe floor, within reach.
{
  const rnd = seeded(7);
  for (let i = 0; i < 200; i++) {
    const g = E.newGame(seats(4), { levels: 3 + (i % 5), bots: E.BOT_LEVELS[i % 3] }, 0, rnd);
    g.crack = i % 2 === 0;
    const me = g.players[0];
    const k = botPick(g, me.id, rnd);
    assert.ok(Math.hypot(k.x - me.x, k.y - me.y) <= E.MOVE + 1e-6);
    assert.ok(Math.hypot(k.x, k.y) <= E.floors(g).next + 1e-6, 'bot ends on floor that stays');
    assert.ok(Number.isFinite(k.a));
  }
}

// Full games of bots always end, for every level count and table size, with one or more winners.
{
  const rnd = seeded(42);
  let longest = 0;
  for (let levels = E.MIN_LEVELS; levels <= E.MAX_LEVELS; levels++) {
    for (let n = E.MIN_PLAYERS; n <= E.MAX_PLAYERS; n++) {
      for (const bots of E.BOT_LEVELS) {
        let now = 0;
        const g = E.newGame(seats(n), { levels, bots, time: 5 }, now, rnd);
        let guard = 0;
        while (g.phase !== 'over') {
          if (g.phase === 'pick') for (const p of E.alive(g)) E.act(g, p.id, { type: 'pick', ...botPick(g, p.id, rnd) }, { now });
          now = g.ends;
          E.tick(g, { now });
          assert.ok(++guard < 200, 'game ends');
        }
        assert.ok(g.winners.length >= 1);
        assert.ok(g.volley <= levels + E.FINAL_VOLLEYS + 1);
        longest = Math.max(longest, g.volley);
        const st = E.standings(g);
        assert.equal(st.length, n);
        assert.ok(st[0].win);
      }
    }
  }
}

console.log('pit tests passed');
