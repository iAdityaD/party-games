import assert from 'node:assert/strict';
import * as E from '../odd/engine.js';
import { botAction } from '../odd/bots.js';
import { CATS } from '../odd/words.js';

const P = (n) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i, bot: true }));

// Word pairs: every pair has two different words and enough one-word clues.
for (const [k, c] of Object.entries(CATS)) {
  assert.ok(c.pairs.length >= 8, k + ' has enough pairs');
  for (const p of c.pairs) {
    assert.notEqual(E.norm(p.a), E.norm(p.b), `${k}: ${p.a} vs ${p.b}`);
    assert.ok(p.ca.length >= 5 && p.cb.length >= 5, `${k}: ${p.a}/${p.b} clues`);
    for (const w of [...p.ca, ...p.cb]) assert.ok(!/\s/.test(w), 'one-word clue ' + w);
  }
}

// Clue checks.
assert.equal(E.clueProblem('rice', 'Biryani', []), '');
assert.match(E.clueProblem('ice cream', 'Kulfi', []), /One word/);
assert.match(E.clueProblem('Biryanis', 'Biryani', []), /secret/);
assert.match(E.clueProblem('pani', 'Pani puri', []), /secret/);
assert.match(E.clueProblem('Rice', 'Biryani', ['rice']), /already/);
assert.match(E.clueProblem('dogs', 'Cat', ['dog']), /already/);
assert.equal(E.clueProblem('rice', null, []), '');
assert.match(E.clueProblem('', 'x', []), /Type/);

// Guessing the word.
assert.ok(E.sameWord('biriyani', 'Biryani'));
assert.ok(E.sameWord('pani puri', 'Pani puri'));
assert.ok(E.sameWord('lionking', 'The Lion King'));
assert.ok(!E.sameWord('pulao', 'Biryani'));
assert.ok(!E.sameWord('cat', 'Bat'));

// A scripted game: 4 players, p3 is the imposter.
function script() {
  let now = 1000;
  const ctx = () => ({ now, online: null });
  const g = E.newGame(P(4), { cats: ['food'], mode: 'similar', rounds: 1 }, now, { cat: 'food', pair: 0, flip: false, imposter: 'p3', rnd: () => 0.99 });
  assert.equal(g.real, 'Biryani');
  assert.equal(g.words.p3, 'Pulao');
  assert.equal(g.words.p0, 'Biryani');
  g.order = ['p0', 'p1', 'p2', 'p3'];
  for (const id of ['p0', 'p1', 'p2', 'p3']) E.act(g, id, { type: 'ready' }, ctx());
  assert.equal(g.phase, 'clue');
  const words = { p0: 'dum', p1: 'saffron', p2: null, p3: 'peas' };
  for (const id of g.order) {
    assert.equal(E.author(g), id);
    now += 4000;
    if (words[id]) {
      assert.equal(E.act(g, id, { type: 'clue', word: words[id] }, ctx()), '');
      assert.equal(g.phase, 'rate');
      for (const r of g.order) if (r !== id) E.act(g, r, { type: 'rate', stars: id === 'p3' ? (r === 'p0' ? 1 : 2) : 5 }, ctx());
    } else {
      now += E.T.clue;
      E.tick(g, ctx());
      assert.equal(g.phase, 'silence');
      now += E.T.silence; E.tick(g, ctx());
    }
  }
  assert.equal(g.phase, 'chart');
  const ch = E.chart(g);
  assert.deepEqual(E.mostSus(ch), ['p2']); // silence counts as 0 stars
  return { g, ctx, setNow: (n) => (now = n), getNow: () => now };
}

{ // Caught, then fails the steal: the regular players win.
  const { g, ctx } = script();
  E.act(g, 'p0', { type: 'skip' }, ctx());
  assert.equal(g.phase, 'vote');
  E.act(g, 'p0', { type: 'vote', target: 'p3' }, ctx());
  E.act(g, 'p1', { type: 'vote', target: 'p3' }, ctx());
  E.act(g, 'p2', { type: 'vote', target: 'p1' }, ctx());
  assert.equal(E.act(g, 'p3', { type: 'vote', target: 'p3' }, ctx()), 'bad target');
  E.act(g, 'p3', { type: 'vote', target: 'p2' }, ctx());
  assert.equal(g.phase, 'drum');
  assert.equal(g.accused, 'p3');
  const t = ctx().now;
  E.tick(g, { now: t + E.T.drum });
  assert.equal(g.phase, 'flip');
  E.tick(g, { now: t + E.T.drum + E.T.flip });
  assert.equal(g.phase, 'steal');
  E.act(g, 'p3', { type: 'steal', word: 'pulao' }, ctx());
  assert.equal(g.result, 'caught');
  const st = E.standings(g);
  assert.equal(st.imposterWon, false);
  assert.notEqual(st.winner, 'p3');
  const sc = E.scores(g);
  // p0: word in time (10 + speed) + 5 stars x2 + 20 detect + 3 for doubting p3's word
  assert.ok(sc.p0.parts.some(([w, n]) => w === 'Voted for the imposter' && n === 20));
  assert.ok(sc.p0.parts.some(([w, n]) => w === 'Doubted the imposter' && n === 3));
  assert.equal(sc.p2.parts.find(([w]) => w === 'Words in time'), undefined);
  assert.ok(E.titles(g).some((x) => x.icon === '🕵' && (x.id === 'p0' || x.id === 'p1')));
}

{ // Caught, then steals the word: the imposter wins.
  const { g, ctx } = script();
  E.act(g, 'p0', { type: 'skip' }, ctx());
  for (const v of ['p0', 'p1', 'p2']) E.act(g, v, { type: 'vote', target: 'p3' }, ctx());
  E.act(g, 'p3', { type: 'vote', target: 'p0' }, ctx());
  g.phase = 'steal';
  E.act(g, 'p3', { type: 'steal', word: 'biriyani' }, ctx());
  assert.equal(g.result, 'stolen');
  const st = E.standings(g);
  assert.equal(st.winner, 'p3');
  assert.ok(E.scores(g).p3.parts.some(([w, n]) => w === 'Guessed the word' && n === 30));
  assert.ok(E.titles(g).some((x) => x.icon === '🎯' && x.id === 'p3'));
}

{ // Wrong vote: the innocent is flipped, wrong voters lose 5, the imposter wins.
  const { g, ctx } = script();
  E.act(g, 'p0', { type: 'skip' }, ctx());
  E.act(g, 'p0', { type: 'vote', target: 'p2' }, ctx());
  E.act(g, 'p1', { type: 'vote', target: 'p2' }, ctx());
  E.act(g, 'p2', { type: 'vote', target: 'p3' }, ctx());
  E.act(g, 'p3', { type: 'vote', target: 'p2' }, ctx());
  const t = ctx().now;
  E.tick(g, { now: t + E.T.drum });
  E.tick(g, { now: t + E.T.drum + E.T.flip });
  assert.equal(g.phase, 'over');
  assert.equal(g.result, 'fooled');
  const sc = E.scores(g);
  assert.ok(sc.p0.parts.some(([w, n]) => n === -5));
  assert.ok(sc.p3.parts.some(([w, n]) => w === 'Got away' && n === 40));
  assert.equal(E.standings(g).winner, 'p3');
  const tt = E.titles(g);
  assert.ok(tt.some((x) => x.icon === '🤡' && x.id === 'p2'));
  assert.ok(tt.some((x) => x.icon === '😈' && x.id === 'p3'));
}

{ // Tie: extra word from each tied player, revote among them; tied again means the imposter escapes.
  const { g, ctx, getNow } = script();
  E.act(g, 'p0', { type: 'skip' }, ctx());
  E.act(g, 'p0', { type: 'vote', target: 'p1' }, ctx());
  E.act(g, 'p1', { type: 'vote', target: 'p0' }, ctx());
  E.tick(g, { now: getNow() + E.T.vote });
  assert.equal(g.phase, 'tieclue');
  assert.deepEqual(g.tied, ['p0', 'p1']);
  E.act(g, 'p0', { type: 'clue', word: 'layers' }, ctx());
  assert.equal(g.phase, 'tieclue');
  E.act(g, 'p1', { type: 'clue', word: 'pot' }, ctx());
  assert.equal(g.phase, 'revote');
  assert.equal(E.act(g, 'p2', { type: 'vote', target: 'p3' }, ctx()), 'bad target');
  E.act(g, 'p2', { type: 'vote', target: 'p0' }, ctx());
  E.act(g, 'p3', { type: 'vote', target: 'p1' }, ctx());
  E.tick(g, { now: getNow() + E.T.revote + 1 });
  assert.equal(g.result, 'escaped');
  assert.equal(E.standings(g).winner, 'p3');
}

{ // No word mode: the imposter has no word and never goes first.
  for (let i = 0; i < 30; i++) {
    const g = E.newGame(P(5), { cats: ['animals'], mode: 'none', rounds: 2 }, 0);
    assert.equal(g.words[g.imposter], null);
    assert.notEqual(g.order[0], g.imposter);
  }
}

// Full bot games finish, in both modes, with any number of players.
for (const mode of ['similar', 'none']) for (let n = 3; n <= 8; n++) for (let k = 0; k < 6; k++) {
  let now = 0;
  const g = E.newGame(P(n), { cats: Object.keys(CATS), mode, rounds: 2 }, now);
  let steps = 0;
  while (g.phase !== 'over' && steps++ < 5000) {
    for (const p of g.players) { const a = botAction(g, p.id); if (a) E.act(g, p.id, a, { now }); }
    now += 500;
    E.tick(g, { now });
  }
  assert.equal(g.phase, 'over', `bot game ends (${mode}, ${n})`);
  const w = g.clues.filter((c) => c.word).map((c) => E.norm(c.word));
  assert.equal(new Set(w).size, w.length, 'no repeated words');
  const st = E.standings(g);
  assert.equal(st.rows.length, n);
  E.titles(g);
}

console.log('odd one out: all tests passed');
