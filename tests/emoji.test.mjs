import assert from 'node:assert/strict';
import { check, blanks, revealOrder } from '../emoji/match.js';
import { SETS, SET_ORDER } from '../emoji/puzzles.js';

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

// Every puzzle matches its own title and alternates, and nothing is duplicated.
// A dub may share its original's title in another set, so titles are unique per set.
for (const k of SET_ORDER) { const seen = new Set(); for (const p of SETS[k].list) {
  assert.equal(check(p.t, p), 'yes', p.t);
  for (const a of p.a) assert.equal(check(a, p), 'yes', `${p.t} / ${a}`);
  assert.ok(!seen.has(p.t), 'duplicate ' + p.t);
  seen.add(p.t);
  assert.ok(p.e && p.c && p.y, 'incomplete ' + p.t);
  assert.ok(p.v.length >= 1 && p.v.every((x) => x.e && (x.k === 'title' || x.k === 'story')), 'bad clue sets ' + p.t);
} }
// Extra clue sets must name real titles.
import { EXTRA } from '../emoji/clues.js';
for (const [k, m] of Object.entries(EXTRA)) for (const t of Object.keys(m)) assert.ok(SETS[k].list.some((p) => p.t === t), `clues.js: unknown ${k} title ${t}`);
// A 50-round game on the default sets never runs out of movies.
{ const used = new Set(); let n = 0;
  for (const k of ['hollywood', 'hindi', 'telugu']) for (const p of SETS[k].list) {
    const names = [p.t, ...p.a].map((x) => x.toLowerCase().replace(/[^a-z0-9]/g, ''));
    if (names.some((x) => used.has(x))) continue;
    names.forEach((x) => used.add(x)); n++;
  }
  assert.ok(n >= 50, `only ${n} distinct movies in the default sets`); }
console.log('emoji tests passed');
