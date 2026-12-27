import assert from 'node:assert/strict';
import { check, blanks, revealOrder } from '../emoji/match.js';
import { readFileSync } from 'node:fs';
import { SET_ORDER, LEVELS, pickMovies } from '../emoji/catalog.js';
import { MOVIES } from '../draw/js/movies.js';

const P = (t, a = []) => ({ t, a });
const yes = (g, p) => assert.equal(check(g, p), 'yes', `${g} should match ${p.t}`);
const not = (g, p) => assert.notEqual(check(g, p), 'yes', `${g} should NOT match ${p.t}`);

yes('titanic', P('Titanic'));
yes('TITANIC!!', P('Titanic'));
yes('titanik', P('Titanic'));
yes('lion king', P('The Lion King'));
yes('the lion kng', P('The Lion King'));
yes('Bahubali', P('Baahubali: The Beginning', ['baahubali']));
yes('bahubali 2', P('Baahubali 2: The Conclusion', ['baahubali 2']));
not('bahubali', P('Baahubali 2: The Conclusion', ['baahubali 2']));
yes('three idiots', P('3 Idiots'));
yes('3 idiot', P('3 Idiots'));
yes('ddlj', P('Dilwale Dulhania Le Jayenge', ['ddlj']));
yes('dilwale dulhaniya le jayenge', P('Dilwale Dulhania Le Jayenge'));
yes('spiderman', P('Spider-Man'));
yes('e.t.', P('E.T. the Extra-Terrestrial', ['et']));
yes('Pushpa', P('Pushpa: The Rise', ['pushpa']));
yes('kgf 2', P('K.G.F: Chapter 2', ['kgf 2']));
not('kgf', P('K.G.F: Chapter 2', ['kgf 2']));
not('cars', P('Cats'));
not('hero', P('Zero'));
yes('zero', P('Zero'));
not('avatar', P('Titanic'));
assert.equal(check('titani', P('Titanic')), 'yes');
assert.equal(check('lion', P('The Lion King')), 'close');
assert.equal(check('xyz', P('The Lion King')), 'no');
yes('Fast and furious', P('The Fast & the Furious', ['fast and furious']));

// Blanks keep punctuation and spaces.
const b = blanks('3 Idiots', []);
assert.equal(b.length, 2);
assert.equal(b[1].length, 6);
assert.ok(b.every((w) => w.every((c) => !c.open)));
const o = revealOrder('The Lion King', 7);
assert.deepEqual(o.slice(0, 3), [0, 4, 9]);

// The shipped catalog: every movie can be guessed by its own name, and has a checked clue.
const data = Object.fromEntries(SET_ORDER.map((k) => [k, JSON.parse(readFileSync(new URL(`../emoji/data/${k}.json`, import.meta.url), 'utf8'))]));
for (const k of SET_ORDER) {
  assert.ok(data[k].length >= 10, `only ${data[k].length} movies in ${k}`);
  const seen = new Set();
  for (const m of data[k]) {
    assert.equal(check(m.t, m), 'yes', m.t);
    for (const a of m.a) assert.equal(check(a, m), 'yes', `${m.t} / ${a}`);
    assert.ok(!seen.has(m.i), 'duplicate ' + m.t);
    seen.add(m.i);
    assert.ok(m.i && m.y && m.c, 'incomplete ' + m.t);
    assert.ok((m.n && m.n.length) || (m.s && m.s.length >= 4), 'no clue for ' + m.t);
  }
}
// A 50-round game on the default sets never runs out, repeats nothing, and prefers unseen movies.
const main = ['hollywood', 'hindi', 'telugu'];
for (const style of ['mix', 'title', 'story']) for (const level of Object.keys(LEVELS)) {
  const q = pickMovies({ sets: main, level, style, rounds: 20 }, new Set(), Math.random, data);
  assert.equal(q.length, 20);
  assert.equal(new Set(q.map((x) => x.i)).size, 20);
  assert.ok(q.every((x) => x.e.length && (style === 'mix' || x.k === style)));
}
const big = pickMovies({ sets: main, level: 'all', style: 'mix', rounds: 50 }, new Set(), Math.random, data);
assert.equal(big.length, 50);
const again = pickMovies({ sets: main, level: 'all', style: 'mix', rounds: 20 }, new Set(big.map((x) => x.i)), Math.random, data);
assert.ok(again.every((x) => !big.some((y) => y.i === x.i)), 'movies already played come last');
for (const k of main) assert.ok(MOVIES[k].length >= 100, `Doodle Draw has only ${MOVIES[k].length} ${k} movies`);
console.log(`emoji tests passed (${SET_ORDER.map((k) => `${k} ${data[k].length}`).join(', ')})`);
