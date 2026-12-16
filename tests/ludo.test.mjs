import assert from 'node:assert/strict';
import * as E from '../ludo/engine.js';

// Simulated bot games for every player count.
for (let n = 2; n <= 8; n++) {
  let rolls = 0, done = 0;
  const G = 60;
  for (let k = 0; k < G; k++) {
    const seats = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
    const g = E.newGame(seats);
    const F = E.finishPos(g.K);
    let steps = 0;
    while (g.phase !== 'over' && steps < 40000) {
      if (g.phase === 'wait') { E.tick(g, Infinity); continue; }
      const a = E.botMove(g);
      assert.ok(a, 'bot has an action in phase ' + g.phase);
      if (a.type === 'roll') rolls++;
      const r = E.apply(g, E.current(g).id, a);
      assert.ok(r.ok, r.error);
      for (const p of g.players) for (const x of p.pieces) assert.ok(x >= -1 && x <= F);
      steps++;
    }
    if (g.phase === 'over') done++;
    JSON.parse(JSON.stringify(g));
  }
  console.log(`n=${n} K=${E.armsFor(n)} pieces=${E.defaultPieces(n)}: finished ${done}/${G}, avg rolls/game ${Math.round(rolls / G)}, per player ${Math.round(rolls / G / n)}`);
  assert.equal(done, G);
}

// Rule checks.
const g = E.newGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
g.turn = 0;
const always = (v) => () => (v - 1) / 6 + 0.01;
assert.equal(E.apply(g, 'b', { type: 'roll' }).ok, false, 'not your turn');
E.apply(g, 'a', { type: 'roll' }, always(3));
assert.equal(g.phase, 'wait', 'no move without a 6 when all in base');
E.tick(g, Infinity);
assert.equal(g.turn, 1);
g.turn = 0; g.phase = 'roll';
E.apply(g, 'a', { type: 'roll' }, always(6));
assert.equal(g.phase, 'move');
assert.ok(E.apply(g, 'a', { type: 'move', j: 0 }).ok);
assert.equal(g.players[0].pieces[0], 0);
assert.equal(g.turn, 0, 'extra roll after a 6');
assert.equal(g.phase, 'roll');
// Capture: put B's piece 4 squares ahead of A's piece on a non-safe square.
const absA = E.absOf(g, 0, 0);
g.players[0].pieces[0] = 1; // abs = start+1, not safe
const target = E.absOf(g, 0, 5);
assert.ok(!E.isSafeAbs(g.K, target));
const L = E.trackLen(g.K);
const bPos = (target - (13 * g.players[1].arm + E.START_LOCAL) + L) % L;
g.players[1].pieces[0] = bPos;
assert.equal(E.absOf(g, 1, bPos), target);
E.apply(g, 'a', { type: 'roll' }, always(4));
assert.ok(E.apply(g, 'a', { type: 'move', j: 0 }).ok);
assert.equal(g.players[1].pieces[0], -1, 'captured piece goes back to base');
assert.equal(g.turn, 0, 'extra roll after a capture');
assert.equal(g.events.at(-1).caps.length, 1);
// Safe square: no capture.
g.players[0].pieces[0] = 0; g.players[1].pieces[0] = (E.absOf(g, 0, 0) - (13 * g.players[1].arm + E.START_LOCAL) + L) % L;
g.players[0].pieces[1] = 10;
const startOfA = E.absOf(g, 0, 0);
assert.ok(E.isSafeAbs(g.K, startOfA));
// Exact roll to finish.
const F = E.finishPos(g.K);
g.players[0].pieces = [F - 2, F, F, F];
g.phase = 'roll'; g.turn = 0;
E.apply(g, 'a', { type: 'roll' }, always(5));
assert.equal(g.phase, 'wait', 'overshoot is not allowed');
g.phase = 'roll'; g.turn = 0; g.sixes = 0;
E.apply(g, 'a', { type: 'roll' }, always(2));
assert.ok(E.apply(g, 'a', { type: 'move', j: 0 }).ok);
assert.equal(g.phase, 'over');
assert.equal(g.winner, 'a');
// Three sixes forfeit.
const h = E.newGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
h.turn = 0; h.players[0].pieces = [5, 9, 13, 20];
for (let i = 0; i < 2; i++) { E.apply(h, 'a', { type: 'roll' }, always(6)); E.apply(h, 'a', { type: 'move', j: 0 }); }
E.apply(h, 'a', { type: 'roll' }, always(6));
assert.equal(h.phase, 'wait');
assert.ok(h.events.at(-1).three6);
console.log('ludo rules ok');
// Portals.
{
  const g = E.newGame([1, 2, 3, 4, 5].map((i) => ({ id: 'p' + i, name: 'P' + i })));
  assert.equal(g.portals, true, 'portals default on for 5+ players');
  assert.equal(E.newGame([{ id: 'a' }, { id: 'b' }]).portals, false, 'portals default off for 2-4');
  const out = E.portalOut(g.K);
  g.turn = 0; g.players[0].pieces = [E.PORTAL_IN - 4, -1, -1];
  const victim = g.players[2];
  const L = E.trackLen(g.K);
  const exitAbs = E.absOf(g, 0, out);
  assert.ok(!E.isSafeAbs(g.K, exitAbs));
  victim.pieces[0] = (exitAbs - (13 * victim.arm + E.START_LOCAL) + L) % L;
  E.apply(g, 'p1', { type: 'roll' }, always(4));
  assert.ok(E.apply(g, 'p1', { type: 'move', j: 0 }).ok);
  assert.equal(g.players[0].pieces[0], out, 'teleported to the exit');
  assert.equal(victim.pieces[0], -1, 'enemy on the exit is defeated');
  assert.equal(g.events.at(-1).portal, E.PORTAL_IN);
  // another color landing on red's portal square just stops there
  const redPortal = E.absOf(g, 0, E.PORTAL_IN);
  const rel = (redPortal - (13 * g.players[1].arm + E.START_LOCAL) + L) % L;
  g.turn = 1; g.phase = 'roll'; g.players[1].pieces = [rel - 2, -1, -1];
  E.apply(g, 'p2', { type: 'roll' }, always(2));
  assert.ok(E.apply(g, 'p2', { type: 'move', j: 0 }).ok);
  assert.equal(g.players[1].pieces[0], rel, "a portal only works for its own color");
  for (const K of [4, 6, 8]) { const o = E.portalOut(K); assert.ok(o < 13 * K - 2 - 6 && !E.isSafeAbs(K, (E.START_LOCAL + o) % (13 * K))); }
  console.log('portals ok');
}
// Guards: two knights of one color on a square defeat an enemy that lands there.
{
  const always = (v) => () => (v - 1) / 6 + 0.01;
  const g = E.newGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  const L = E.trackLen(g.K);
  g.turn = 0; g.phase = 'roll';
  g.players[0].pieces = [1, -1, -1, -1];
  const target = E.absOf(g, 0, 5);
  assert.ok(!E.isSafeAbs(g.K, target));
  const bPos = (target - (13 * g.players[1].arm + E.START_LOCAL) + L) % L;
  g.players[1].pieces = [bPos, bPos, -1, -1];
  assert.deepEqual(E.guardAt(g, 0, target), { pi: 1, js: [0, 1] });
  assert.ok(E.scoreMove(g, 0, { j: 0, from: 1, to: 5 }) < 0, 'bots avoid guarded squares');
  E.apply(g, 'a', { type: 'roll' }, always(4));
  assert.ok(E.apply(g, 'a', { type: 'move', j: 0 }).ok);
  assert.equal(g.players[0].pieces[0], -1, 'the attacker goes back to its castle');
  assert.deepEqual(g.players[1].pieces.slice(0, 2), [bPos, bPos], 'the guards stay');
  const ev = g.events.at(-1);
  assert.deepEqual(ev.slain, { by: 1, defs: [0, 1] });
  assert.equal(ev.caps.length, 0);
  assert.equal(g.turn, 1, 'no extra roll for walking into a guard');
  // a single knight is still captured
  g.turn = 0; g.phase = 'roll'; g.players[0].pieces = [1, -1, -1, -1]; g.players[1].pieces = [bPos, -1, -1, -1];
  E.apply(g, 'a', { type: 'roll' }, always(4));
  E.apply(g, 'a', { type: 'move', j: 0 });
  assert.equal(g.players[1].pieces[0], -1);
  assert.equal(g.players[0].pieces[0], 5);
  console.log('guards ok');
}

// Colors: players pick their own, each color only once.
{
  assert.deepEqual(E.pickColors([{}, {}, {}]), [0, 1, 2], 'no picks: colors in order');
  assert.deepEqual(E.pickColors([{ color: 2 }, {}, { color: 0 }]), [2, 1, 0], 'picks kept, the rest fill the gaps');
  assert.deepEqual(E.pickColors([{ color: 3 }, { color: 3 }, { color: 9 }, { color: -1 }]), [3, 0, 1, 2], 'repeats and bad values get free colors');
  const g = E.newGame([{ id: 'a', name: 'A', color: 2 }, { id: 'b', name: 'B', color: 5 }, { id: 'c', name: 'C' }]);
  assert.deepEqual(g.players.map((p) => p.color), [2, 5, 0]);
  assert.deepEqual(g.players.map((p) => p.arm), [0, 1, 3], 'seats around the board do not depend on color');
  const many = E.newGame(Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: 'P' + i, color: 7 - i })));
  assert.equal(new Set(many.players.map((p) => p.color)).size, 8);
}

// Board turn: every player sees their own castle at the bottom left, and the
// next player in turn order sits next clockwise.
{
  const { makeGeom } = await import('../ludo/board.js');
  for (const n of [2, 3, 4, 5, 6, 7, 8]) {
    const seats = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
    const g = E.newGame(seats);
    const plain = makeGeom(g);
    for (let i = 0; i < n; i++) {
      const me = g.players[i];
      const G = makeGeom(g, me.arm);
      const b = G.baseCenter(me.arm);
      const ang = Math.atan2(b.y, b.x);
      assert.ok(Math.abs(ang - (3 * Math.PI) / 4) < 1e-9, `n=${n} player ${i}: castle at bottom left`);
      assert.ok(b.x < 0 && b.y > 0);
      assert.ok(Math.abs(G.ext - plain.ext) < 1e-9, 'turning keeps the board size');
      // the next player's castle is the next one clockwise (screen y points down)
      const nx = g.players[(i + 1) % n];
      const nb = G.baseCenter(nx.arm);
      let d = Math.atan2(nb.y, nb.x) - ang;
      while (d <= 0) d += 2 * Math.PI;
      const step = (2 * Math.PI * (((nx.arm - me.arm) % g.K + g.K) % g.K)) / g.K;
      assert.ok(Math.abs(d - step) < 1e-9, 'turn order still runs clockwise');
      // a knight on its start square stays beside its own castle
      const s = G.pieceXY(i, 0, 0);
      assert.ok(Math.hypot(s.x - b.x, s.y - b.y) < G.Rb, 'start square next to the castle');
    }
  }
  // spectators get the plain layout
  const g = E.newGame([{ id: 'a' }, { id: 'b' }]);
  assert.equal(makeGeom(g, null).phi, 0);
  console.log('ludo colors and board turn ok');
}

// Portals: from the last square of your own arm, straight across the keep to the
// first square of the opposite arm (Sunny's drawn lines).
{
  for (const n of [2, 4, 5, 6, 8]) {
    const g = E.newGame(Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i })), { portals: true });
    const L = E.trackLen(g.K);
    g.players.forEach((p, pi) => {
      const abs = E.absOf(g, pi, E.PORTAL_IN);
      assert.equal(abs % 13, 12, 'portal on the last square of an arm');
      assert.equal(Math.floor(abs / 13), p.arm, 'on your own arm');
      assert.equal(E.PORTAL_IN, 4, '4 squares after your start');
      assert.ok(!E.isSafeAbs(g.K, abs), 'portal is not a safe square');
      const out = E.absOf(g, pi, E.portalOut(g.K));
      assert.equal(out % 13, 0, 'exit on the first square of an arm');
      assert.equal(Math.floor(out / 13), (p.arm + g.K / 2) % g.K, 'exit on the opposite arm');
      assert.ok(!E.isSafeAbs(g.K, out), 'exit is a plain square');
      assert.ok(E.portalOut(g.K) < L - 8, 'exit before the home stretch');
    });
  }
}

// Space theme draws the same board parts.
{
  const B = await import('../ludo/board.js');
  const g = E.newGame([1, 2, 3, 4].map((i) => ({ id: 'p' + i, name: 'P' + i })), { portals: true });
  const G = B.makeGeom(g, 0);
  const sp = B.boardSvg(g, G, 0, 'space'), ca = B.boardSvg(g, G, 0);
  const count = (s, re) => (s.match(re) || []).length;
  assert.equal(count(sp, /class="sq/g), count(ca, /class="sq/g), 'same number of squares');
  assert.equal(count(sp, /class="portal wormhole"/g), 4);
  assert.equal(count(sp, /class="base planet/g), 4);
  assert.ok(B.knightSvg('#ff0000', 'space').includes('class="kn-arm"'), 'space knight keeps the sword arm for animations');
  assert.deepEqual(B.THEMES, ['castle', 'space']);
  console.log('ludo portals and space theme ok');
}
