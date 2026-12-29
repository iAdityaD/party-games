// The movie catalog builder: reading articles, and turning them into clues.
// The articles here are short made-up samples, not real catalog data.
import assert from 'node:assert/strict';
import { parseArticle, meaning, lemma } from '../emoji/build/wikitext.mjs';
import { buildCatalog, keepOld, titleEmojis, otherNames } from '../emoji/build/clues.mjs';
import { WORDS } from '../emoji/build/dictionary.mjs';
import { approved, pending, readVerdict } from '../emoji/build/verify.mjs';
import { drawClue, FIRST, EXTRA } from '../emoji/clue.js';

const article = `{{Short description|2016 film}}
{{Infobox film
| name = Sample Wrestler
| director = [[Some Director|S. Director]]
| starring = {{Plainlist|
* [[First Star]]<ref name="a"/>
* [[Second Star]]
}}
| released = {{Film date|df=yes|2016|12|21}}
| language = Hindi<ref>{{cite web|title=English}}</ref>
}}
'''''Sample''''' ({{translation|Wrestling competition}}) is a 2016 Indian film.
== Plot ==
Bear is a wrestler. In the village, he meets Rose. His daughters wrestle in the mud{{efn|a ship}} and win medals.<ref>The shark.</ref> ${'The wrestlers train at night and dream of a [[Gold medal|gold medal]]. '.repeat(4)}
== Cast ==
* A dragon
[[Category:Films about women's sports]]
[[Category:Films set in prisons]]
[[Category:2010s sports drama films]]`;
const f = parseArticle('Sample (2016 film)', article);
assert.equal(f.t, 'Sample');
assert.equal(f.y, 2016);
assert.equal(f.tr, 'Wrestling competition');
assert.deepEqual(f.stars, ['First Star', 'Second Star']);
assert.deepEqual(f.dir, ['S. Director']);
assert.deepEqual(f.langs, ['hindi']);
assert.ok(f.tags.includes('prisons') && f.genres.includes('sports'));
const has = (w) => f.w.some((x) => x[0] === w);
assert.ok(has('wrestler') && has('gold medal') && has('daughter'));
assert.ok(!has('rose'), 'names of people are not plot words');
assert.ok(!has('ship') && !has('shark') && !has('dragon'), 'notes, references and cast are not plot');

assert.equal(parseArticle('Up (2009 film)', '').t, 'Up');
assert.equal(parseArticle('2012 (film)', '').t, '2012');
assert.equal(meaning("'''X''' (''transl.'' foo) is"), '');
assert.equal(meaning('{{langx|hi|x|lit=The Brave One}} is'), 'The Brave One');
for (const [a, b] of [['wolves', 'wolf'], ['witches', 'witch'], ['armies', 'army'], ['bus', 'bus'], ['princess', 'princess'], ['sharks', 'shark'], ['constructor', 'constructor']]) assert.equal(lemma(a), b);

// Titles.
assert.deepEqual(titleEmojis('Kung Fu Panda'), ['🥋', '🐼']);
assert.deepEqual(titleEmojis('3 Idiots'), ['3️⃣', '🤪']);
assert.deepEqual(titleEmojis('The Lion King'), ['🦁', '👑']);
assert.equal(titleEmojis('Harry Potter'), null);
assert.equal(titleEmojis('2012'), null);

// Other names: spellings and initials count, characters from the movie don't.
const alt = otherNames({ t: 'Dilwale Dulhania Le Jayenge', alt: ['DDLJ', 'Raj Malhotra', 'Dilwale Dulhaniya Le Jaayenge (film)'] });
assert.ok(alt.includes('DDLJ') && !alt.includes('Raj Malhotra'));

// Telling words beat common ones, and every clue can be drawn.
const mk = (t, set, plot, o = {}) => ({ id: t, set, t, y: 2000, tr: '', stars: ['Star One'], dir: ['Dee'], genres: [], tags: [], alt: [], fame: 5, w: plot.split(' ').map((w, i) => [w, 1, i * 10]), ...o });
const crowd = Array.from({ length: 30 }, (_, i) => mk('Zzz ' + i, 'hollywood', 'friend family love police money'));
const cat = buildCatalog([mk('Boatname', 'hollywood', 'friend love ship iceberg violin money diamond', { fame: 9 }), mk('Richname', 'hollywood', 'camera whale violin piano rocket penguin robot witch'), mk('Qwe: One', 'hindi', 'gun shark prison train boat', { y: 2001 }), mk('Qwe: Two', 'hindi', 'gun shark prison train boat', { y: 2003 }), ...crowd], 2026);
const boat = cat.hollywood[0];
assert.equal(boat.t, 'Boatname');
assert.deepEqual(new Set(boat.s.slice(0, 4).map((x) => x[0])), new Set(['🚢', '🧊', '🎻', '💎']));
assert.equal(boat.c, '2000 · Star One · directed by Dee');
assert.ok(cat.hindi[0].a.includes('Qwe') && !cat.hindi[1].a.includes('Qwe'), 'only the first of a series gets the short name');
// A refresh adds movies and never drops one, and a name stays with the movie that had it.
const kept = keepOld({ hindi: [{ i: 'a', t: 'A' }, { i: 'c', t: 'C' }, { i: 'b2', t: 'B' }], tamil: [{ i: 'm', t: 'M' }] },
  { hindi: [{ i: 'a', t: 'A' }, { i: 'b', t: 'B' }, { i: 'm', t: 'M' }, { i: 'z', t: 'Z' }], tamil: [] });
assert.deepEqual(kept.hindi.map((m) => m.i), ['a', 'b', 'c', 'z']);
assert.deepEqual(kept.tamil.map((m) => m.i), ['m'], 'a movie that changed set is not listed twice');
const looks = new Set();
const rich = cat.hollywood.find((m) => m.t === 'Richname');
for (let i = 0; i < 200; i++) {
  const c = drawClue(boat, 'mix');
  assert.equal(c.k, 'story');
  assert.equal(c.e.length, FIRST);
  assert.equal(new Set([...c.e, ...c.x]).size, Math.min(boat.s.length, FIRST + EXTRA), 'no emoji twice');
  assert.ok(c.why.length === c.e.length + c.x.length);
  looks.add(drawClue(rich).e.join(''));
}
assert.ok(looks.size > 3, 'clues change between games');
assert.equal(drawClue(boat, 'title'), null);
// Only verified clues reach the game, with only the emojis that passed.
const [id, ok] = readVerdict('Richname 1,2,3,5', rich);
assert.equal(id, 'Richname');
assert.deepEqual(approved(rich, ok).s.map((x) => x[0]), [0, 1, 2, 4].map((i) => rich.s[i][0]));
assert.equal(approved(rich, undefined), null, 'pending');
assert.equal(approved(rich, { no: 'vague' }), null, 'rejected');
assert.equal(approved({ ...rich, s: rich.s.slice(3) }, ok), null, 'back to pending when a refresh drops its checked emojis');
assert.throws(() => readVerdict('Richname 1,2', rich));
assert.throws(() => readVerdict('Richname 1,2,3,99', rich));
assert.throws(() => readVerdict('Richname t', rich));
assert.ok(!pending(cat, { Richname: ok, Boatname: { no: 'x' } }).some((x) => ['Richname', 'Boatname'].includes(x.m.i)));
assert.ok(pending(cat, {}).some((x) => x.m.i === 'Richname'));

assert.ok([...WORDS.values()].every((h) => /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(h.e)), 'the dictionary maps words to emojis');
console.log(`movie catalog tests passed (${WORDS.size} words in the dictionary)`);
