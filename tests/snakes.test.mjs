import assert from 'node:assert/strict';
import * as E from '../snakes/engine.js';

const always = (v) => () => (v - 1) / 6 + 0.01;
const two = () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];

// The Classic board matches the approved design: 8 ladders up, 8 snakes down.
{
  const b = E.BOARDS.classic;
  const lad = b.jumps.filter((j) => j.kind === 'ladder'), sn = b.jumps.filter((j) => j.kind === 'snake');
  assert.equal(b.size, 100);
  assert.equal(lad.length, 8);
  assert.equal(sn.length, 8);
  for (const j of lad) assert.ok(j.from < j.to && j.from > 1 && j.to <= 100, `ladder ${j.from}->${j.to}`);
  for (const j of sn) assert.ok(j.from > j.to && j.to >= 1 && j.from < 100, `snake ${j.from}->${j.to}`);
  // geometry: square 1 bottom-left, 10 bottom-right, 11 right above 10, 100 top-left
  const c = (n) => E.cellXY(b, n);
  assert.ok(c(1).x < c(10).x && c(1).y === c(10).y);
  assert.equal(c(11).x, c(10).x);
  assert.ok(c(11).y < c(10).y);
  assert.ok(c(100).x < 100 && c(100).y < 100);
}

// The adventure boards: 100 spaces, every special space on the board, every card effect understood.
for (const id of ['wildwood', 'starfall']) {
  const b = E.BOARDS[id];
  assert.equal(b.size, 100);
  assert.equal(b.cards.length, 52, id + ' has 52 cards');
  const starts = b.jumps.map((j) => j.from);
  assert.equal(new Set(starts).size, starts.length, id + ': one jump per space');
  for (const x of [...starts, ...b.jumps.map((j) => j.to), ...b.traps, ...b.cardSpaces]) assert.ok(x > 1 && x <= 100, `${id} space ${x}`);
  for (const c of b.cards) for (const st of E.parseEffect(c.effect)) assert.ok(E.VERBS.includes(st.verb), `${id}: unknown effect "${st.verb}" on "${c.text}"`);
  const pts = E.trackOf(b).pts;
  assert.equal(pts.length, 100);
  for (const [x, y] of pts) assert.ok(x > 0 && x < 1000 && y > 0 && y < 1000);
}
assert.ok(E.BOARDS.starfall.jumps.some((j) => j.kind === 'wormhole' && j.from === 13 && j.to === 49));
assert.ok(E.BOARDS.starfall.jumps.some((j) => j.kind === 'wormhole' && j.from === 49 && j.to === 13));

// Simulated games finish for every player count, with and without exact roll.
for (const [board, exact] of [['classic', true], ['classic', false], ['wildwood', true], ['starfall', true], ['starfall', false]]) {
  for (let n = 2; n <= E.MAX_PLAYERS; n++) {
    let rolls = 0;
    const G = 120;
    for (let k = 0; k < G; k++) {
      const g = E.newGame(Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true })), { exact, board });
      let steps = 0;
      while (g.phase !== 'over' && steps < 20000) {
        const a = E.botMove(g);
        assert.ok(a, 'bot has an action in phase ' + g.phase);
        if (board === 'classic') assert.deepEqual(a, { type: 'roll' });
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
    if (n === 2 || n === 4 || n === 8) console.log(`${board} exact=${exact} n=${n}: avg rolls/game ${Math.round(rolls / G)}, per player ${Math.round(rolls / G / n)}`);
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
  assert.ok(!r.ev.steps.some((x) => x.t === 'jump'));
}

// Ladders and snakes.
{
  const g = E.newGame(two());
  g.turn = 0;
  E.apply(g, 'a', { type: 'roll' }, always(3)); // 1 -> 4, ladder to 25
  assert.equal(g.players[0].pos, 25);
  assert.deepEqual(g.events.at(-1).steps.filter((x) => x.t === 'jump').map((j) => [j.kind, j.from, j.to]), [['ladder', 4, 25]]);
  g.players[1].pos = 12;
  E.apply(g, 'b', { type: 'roll' }, always(5)); // 12 -> 17, snake to 7
  assert.equal(g.players[1].pos, 7);
  assert.equal(g.events.at(-1).steps.find((x) => x.t === 'jump').kind, 'snake');
  // a snake that ends on a ladder's foot: 87 -> 36, then ladder 36 -> 57
  g.players[0].pos = 84;
  E.apply(g, 'a', { type: 'roll' }, always(3));
  assert.equal(g.players[0].pos, 57);
  assert.deepEqual(g.events.at(-1).steps.filter((x) => x.t === 'jump').map((j) => [j.kind, j.from, j.to]), [['snake', 87, 36], ['ladder', 36, 57]]);
}

// Exact roll: overshoot stays put; without it, reaching 100 wins.
{
  const g = E.newGame(two(), { exact: true });
  g.turn = 0;
  g.players[0].pos = 97;
  E.apply(g, 'a', { type: 'roll' }, always(5));
  assert.equal(g.players[0].pos, 97, 'overshoot stays');
  assert.ok(g.events.at(-1).steps.some((x) => x.t === 'stay'));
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

// Adventure board rules.
const rig = (...faces) => { let i = 0; return () => (faces[Math.min(i++, faces.length - 1)] - 1) / 6 + 0.01; };
const three = () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }];
{
  // a trap skips your next turn
  const g = E.newGame(three(), { board: 'wildwood' });
  g.turn = 0; g.players[0].pos = 11;
  E.apply(g, 'a', { type: 'roll' }, rig(3)); // 11 -> 14 (net)
  assert.equal(g.players[0].pos, 14);
  assert.ok(g.events.at(-1).steps.some((s) => s.t === 'trap'));
  assert.equal(g.turn, 1);
  E.apply(g, 'b', { type: 'roll' }, rig(1)); // 1 -> 2
  E.apply(g, 'c', { type: 'roll' }, rig(1));
  assert.equal(g.turn, 1, 'a is skipped');
  assert.equal(g.events.find((e) => e.kind === 'skip')?.who, 0);
  assert.equal(g.players[0].skip, 0);
}
{
  // a shortcut, a hazard, and a shield
  const g = E.newGame(two(), { board: 'wildwood' });
  g.turn = 0; g.players[0].pos = 5;
  E.apply(g, 'a', { type: 'roll' }, rig(4)); // 5 -> 9, vine to 54
  assert.equal(g.players[0].pos, 54);
  g.players[1].pos = 17; g.players[1].shield = true;
  E.apply(g, 'b', { type: 'roll' }, rig(4)); // 17 -> 21 quicksand, shielded
  assert.equal(g.players[1].pos, 21);
  assert.equal(g.players[1].shield, false);
  assert.ok(g.events.at(-1).steps.some((s) => s.t === 'shield'));
}
{
  // the wormhole works both ways, without bouncing back
  const g = E.newGame(two(), { board: 'starfall' });
  g.turn = 0; g.players[0].pos = 10;
  E.apply(g, 'a', { type: 'roll' }, rig(3));
  assert.equal(g.players[0].pos, 49);
  g.players[1].pos = 45;
  E.apply(g, 'b', { type: 'roll' }, rig(4));
  assert.equal(g.players[1].pos, 13);
}
{
  // landing on a card space draws a card; the deck reshuffles, so every card comes up
  const g = E.newGame(two(), { board: 'starfall' });
  const seen = new Set();
  for (let k = 0; k < 400; k++) {
    g.phase = 'roll'; g.choice = null; g.turn = 0; g.winner = null;
    for (const p of g.players) { p.pos = 1; p.skip = 0; p.mod = null; }
    g.players[0].pos = 1;
    E.apply(g, 'a', { type: 'roll' }, rig(2, ...Array(20).fill(3))); // 1 -> 3, a card space
    const card = g.events.at(-1).steps.find((s) => s.t === 'card');
    assert.ok(card, 'drew a card');
    seen.add(card.i);
  }
  assert.equal(seen.size, 52, 'all 52 cards come up');
}
{
  // a card that asks for a pick waits for it, and the pick applies
  const g = E.newGame(three(), { board: 'wildwood' });
  const ci = E.BOARDS.wildwood.cards.findIndex((c) => c.effect === 'pickPlayer -3');
  g.turn = 0; g.players[0].pos = 1; g.players[2].pos = 30;
  g.deck = [ci];
  E.apply(g, 'a', { type: 'roll' }, rig(2)); // 1 -> 3, a ? stone
  assert.equal(g.phase, 'choose');
  assert.deepEqual(g.choice.options, [1, 2]);
  assert.equal(E.apply(g, 'a', { type: 'roll' }).ok, false, 'pick first');
  assert.equal(E.botMove(g).v, 2, 'bot holds back the leader');
  E.apply(g, 'a', { type: 'choose', v: 2 });
  assert.equal(g.players[2].pos, 27);
  assert.equal(g.turn, 1);
}
{
  // pick a number next turn
  const g = E.newGame(two(), { board: 'starfall' });
  g.turn = 0; g.players[0].mod = { k: 'choose' }; g.players[0].pos = 50;
  g.turn = 1;
  E.apply(g, 'b', { type: 'roll' }, rig(1));
  assert.equal(g.phase, 'choose');
  assert.equal(g.choice.kind, 'number');
  E.apply(g, 'a', { type: 'choose', v: 4 });
  assert.equal(g.players[0].pos, 54);
  assert.equal(g.players[0].mod, null);
}

// A card that says "roll" waits for the player to tap the die; bots just roll.
{
  const g = E.newGame(two(), { board: 'wildwood' });
  const ci = E.BOARDS.wildwood.cards.findIndex((c) => c.effect === 'rollRisk 1-3 -roll');
  g.turn = 0; g.players[0].pos = 1;
  g.deck = [ci];
  E.apply(g, 'a', { type: 'roll' }, rig(2)); // 1 -> 3, a ? stone
  assert.equal(g.phase, 'choose');
  assert.equal(g.choice.kind, 'roll');
  assert.equal(g.players[0].pos, 3, 'nothing rolled yet');
  assert.equal(g.turn, 0);
  assert.deepEqual(E.botMove(g), { type: 'roll' });
  assert.equal(E.apply(g, 'b', { type: 'roll' }).ok, false, 'only the card holder rolls');
  assert.equal(E.apply(g, 'a', { type: 'choose', v: 0 }).ok, false, 'tap the die, not a pick');
  const r = E.apply(g, 'a', { type: 'roll' }, rig(2));
  assert.ok(r.ok);
  assert.equal(r.ev.d, 2);
  assert.ok(r.ev.cardRoll);
  assert.equal(g.players[0].pos, 1, 'rolled 2: back 2');
  assert.equal(g.turn, 1, 'turn passes after the card roll');
}
{
  // gamble, rollCheck and lowestRoll all wait too; "move 1; again" still hands the player a normal roll
  for (const eff of ['gamble 3', 'rollCheck 4 5 1', 'lowestRoll -3', 'rollMove 1', 'doubles 10']) {
    const g = E.newGame(three(), { board: 'wildwood' });
    g.turn = 0; g.players[0].pos = 1; g.players[1].pos = 30; g.players[2].pos = 40;
    g.deck = [E.BOARDS.wildwood.cards.findIndex((c) => c.effect === eff)];
    E.apply(g, 'a', { type: 'roll' }, rig(2));
    assert.equal(g.choice?.kind, 'roll', eff + ' waits for a roll');
    const r = E.apply(g, 'a', { type: 'roll' }, rig(4, 4, 6, 6));
    assert.ok(r.ok, eff);
    if (eff === 'rollMove 1') assert.equal(g.players[0].pos, 7, 'rolled 4: ahead 4');
    if (eff === 'rollCheck 4 5 1') assert.equal(g.players[0].pos, 8, 'rolled 4: ahead 5');
    if (eff === 'gamble 3') assert.equal(g.players[0].pos, 6, 'even: ahead 3');
    if (eff === 'doubles 10') assert.equal(g.players[0].pos, 13, 'double 4s: ahead 10');
    if (eff === 'lowestRoll -3') assert.equal(g.players[0].pos, 1, 'lowest roll: back 3 (to the start)');
  }
}
{
  // guess low or high, then roll
  const g = E.newGame(two(), { board: 'starfall' });
  g.turn = 0; g.players[0].pos = 1;
  g.deck = [E.BOARDS.starfall.cards.findIndex((c) => c.effect === 'hilo 3')];
  E.apply(g, 'a', { type: 'roll' }, rig(2)); // 1 -> 3, a card space
  assert.equal(g.choice.kind, 'hilo');
  E.apply(g, 'a', { type: 'choose', v: 2 });
  assert.equal(g.choice.kind, 'roll');
  assert.equal(g.turn, 0);
  E.apply(g, 'a', { type: 'roll' }, rig(5));
  assert.equal(g.players[0].pos, 6, 'guessed high, rolled 5: ahead 3');
}
{
  // new cards: join the player ahead, gift a shield, the leader skips
  const g = E.newGame(three(), { board: 'starfall' });
  g.turn = 0; g.players[0].pos = 1; g.players[1].pos = 30; g.players[2].pos = 60;
  g.deck = [E.BOARDS.starfall.cards.findIndex((c) => c.effect === 'toAhead')];
  E.apply(g, 'a', { type: 'roll' }, rig(2));
  assert.equal(g.players[0].pos, 30);
  g.turn = 0; g.phase = 'roll'; g.players[0].pos = 1;
  g.deck = [E.BOARDS.starfall.cards.findIndex((c) => c.effect === 'stealTurn')];
  E.apply(g, 'a', { type: 'roll' }, rig(2));
  assert.equal(g.players[2].skip, 1);
  g.turn = 0; g.phase = 'roll'; g.players[0].pos = 1;
  g.deck = [E.BOARDS.starfall.cards.findIndex((c) => c.effect === 'giftShield')];
  E.apply(g, 'a', { type: 'roll' }, rig(2));
  assert.equal(g.choice.kind, 'player');
  E.apply(g, 'a', { type: 'choose', v: 1 });
  assert.equal(g.players[1].shield, true);
}
// "Capped at 3": any roll above 3 moves exactly 3; 3 or less moves as rolled.
for (const [d, want] of [[1, 1], [3, 3], [4, 3], [5, 3], [6, 3]]) {
  const g = E.newGame(two());
  g.turn = 0; g.players[0].pos = 40; g.players[0].mod = { k: 'cap', n: 3 };
  E.apply(g, 'a', { type: 'roll' }, rig(d));
  assert.equal(g.players[0].pos, 40 + want, `capped: rolled ${d}`);
  assert.equal(g.players[0].mod, null, 'the cap is used up');
}

// Fair die: every face comes up.
{
  const seen = new Set();
  for (let i = 0; i < 600; i++) seen.add(1 + Math.floor(E.fairRandom() * 6));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5, 6]);
}

// A 6 rolls again; a third 6 in a row doesn't count and the turn passes.
{
  const g = E.newGame(two());
  g.turn = 0;
  g.players[0].pos = 40; g.players[1].pos = 40;
  let r = E.apply(g, 'a', { type: 'roll' }, always(6));
  assert.equal(g.turn, 0, 'first 6 rolls again');
  assert.equal(g.phase, 'roll');
  assert.ok(r.ev.steps.some((x) => x.t === 'note' && /roll again/.test(x.text)));
  const after1 = g.players[0].pos;
  r = E.apply(g, 'a', { type: 'roll' }, always(6));
  assert.equal(g.turn, 0, 'second 6 rolls again');
  const after2 = g.players[0].pos;
  assert.notEqual(after2, after1);
  r = E.apply(g, 'a', { type: 'roll' }, always(6));
  assert.equal(r.ev.voided, true);
  assert.equal(g.players[0].pos, after2, 'third 6 does not move');
  assert.equal(g.turn, 1, 'turn passes after the third 6');
  assert.equal(g.sixes, 0);
  // a 6 then a lower roll ends the turn and resets the count
  E.apply(g, 'b', { type: 'roll' }, always(6));
  assert.equal(g.turn, 1);
  E.apply(g, 'b', { type: 'roll' }, always(2));
  assert.equal(g.turn, 0);
  assert.equal(g.sixes, 0);
}

console.log('snakes: all tests passed');
