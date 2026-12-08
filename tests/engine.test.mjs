import assert from 'node:assert/strict';
import * as E from '../cards/engine.js';
assert.equal(E.makeDeck().length, 108);
let wins = 0, turns = 0;
for (let g = 0; g < 500; g++) {
  const n = 1 + (g % 8) + (g % 8 === 0 ? 1 : 0);
  const ps = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));
  const s = E.newGame(ps, { stacking: g % 2 === 0 });
  let steps = 0;
  while (s.phase === 'play' && steps < 5000) {
    const pid = E.current(s).id;
    const r = E.apply(s, pid, E.botMove(s, pid));
    assert.ok(r.ok, r.error);
    if (s.catchable && Math.random() < 0.5) E.apply(s, ps.find(p => p.id !== s.catchable).id, { type: 'catch' });
    const total = s.draw.length + s.discard.length + s.players.reduce((a, p) => a + p.hand.length, 0);
    assert.equal(total, 108);
    steps++;
  }
  if (s.phase === 'over') wins++;
  turns += steps;
  JSON.parse(JSON.stringify(s));
}
console.log('games finished', wins, '/ 500, avg turns', Math.round(turns / 500));
// rule checks
const s = E.newGame([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
s.turn = 0; s.discard = [{ id: 'x', c: 'ember', v: '5' }]; s.color = 'ember';
s.players[0].hand = [{ id: 'c1', c: 'tide', v: '7' }, { id: 'c2', c: 'wild', v: 'wild' }];
assert.equal(E.apply(s, 'a', { type: 'play', cardId: 'c1' }).ok, false);
assert.equal(E.apply(s, 'b', { type: 'draw' }).ok, false);
assert.equal(E.apply(s, 'a', { type: 'play', cardId: 'c2' }).ok, false);
assert.equal(E.apply(s, 'a', { type: 'play', cardId: 'c2', color: 'tide' }).ok, true);
assert.equal(s.catchable, 'a');
assert.equal(E.apply(s, 'b', { type: 'catch' }).ok, true);
assert.equal(s.players[0].hand.length, 3);
const v = E.viewFor(s, 'b'); assert.equal(v.players[0].count, 3); assert.ok(!JSON.stringify(v).includes('"c1"'));
console.log('ok');
