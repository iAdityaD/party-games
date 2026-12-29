// Step 2 of the movie catalog: turn facts about movies into emoji clues.
//
//   node emoji/build/clues.mjs facts.json
//
// Nobody writes a clue by hand. For each movie, every plot word that has an emoji
// (dictionary.mjs) is scored by how much it sets this movie apart from all the others:
// "iceberg" says Titanic, "friend" says nothing. The best dozen are saved, and the game
// draws a different handful from them each time the movie comes up (../clue.js).
// The result goes to candidates/. A clue is only played once it is verified (verify.mjs).

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { WORDS, WEAK, numberEmoji } from './dictionary.mjs';
import { lemma } from './wikitext.mjs';
import { SOURCES } from './sources.mjs';
import { check, lev, soundKey, tolerance, words } from '../match.js';

const KEEP = 12;      // emojis saved per movie
const MIN_STORY = 5;  // fewer good ones than this and the movie has no story clue
const TITLE_SKIP = new Set('the a an of and in on at to for with from by is my his her its ka ki ke'.split(' '));

/** Emojis that spell a title out, or null when too many of its words have none. */
export function titleEmojis(title) {
  const main = title.split(/: | – | - /)[0];
  const toks = main.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').split(/[^a-z0-9]+/).filter((w) => w && !TITLE_SKIP.has(w));
  if (!toks.length || toks.length > 7 || toks.every((w) => /^\d+$/.test(w))) return null; // "2012" would give itself away
  const out = [];
  let miss = 0;
  for (let i = 0; i < toks.length; i++) {
    const two = i + 1 < toks.length && WORDS.get(`${lemma(toks[i])} ${lemma(toks[i + 1])}`);
    if (two && !two.loose) { out.push(two.e); i++; continue; }
    const hit = WORDS.get(toks[i]) || WORDS.get(lemma(toks[i]));
    const num = numberEmoji(toks[i]);
    if (num) out.push(num); else if (hit && !hit.loose) out.push(hit.e); else miss++;
  }
  if (!out.length || miss > (toks.length >= 4 ? 1 : 0)) return null;
  return out;
}

/** The emojis found in one movie: emoji -> { score so far, best word, place in the plot }. */
function found(m) {
  const by = new Map();
  const own = m.set === 'anime' ? '🇯🇵' : m.set === 'hollywood' ? '' : '🇮🇳'; // an Indian movie set in India says nothing
  const inPhrase = new Map();
  const add = (hit, word, n, at) => {
    const g = by.get(hit.e) || { n: 0, at: 100, word, best: 0 };
    g.n += n;
    if (n > g.best) { g.best = n; g.word = word; }
    g.at = Math.min(g.at, at);
    by.set(hit.e, g);
  };
  for (const [w, c, at] of m.w) {
    const hit = w.includes(' ') && WORDS.get(w);
    if (!hit) continue;
    add(hit, w, 1.4 * Math.log2(1 + c), at);
    for (const p of w.split(' ')) inPhrase.set(p, (inPhrase.get(p) || 0) + c); // "wheel chair" is not a chair
  }
  for (const [w, c, at] of m.w) {
    const hit = !w.includes(' ') && WORDS.get(w);
    const left = c - (inPhrase.get(w) || 0);
    if (hit && left > 0) add(hit, w, (hit.loose || WEAK.has(w) ? 0.5 : 1) * Math.log2(1 + left), at);
  }
  // Wikipedia's own subject labels ("Films about sharks") count for a lot.
  for (const tag of m.tags) {
    if (/hyderabad|andhra|telangana|mumbai|chennai|kerala|karnataka|tamil nadu/.test(tag)) continue;
    const ws = tag.replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean).map(lemma);
    for (let i = 0; i < ws.length; i++) {
      const pair = `${ws[i]} ${ws[i + 1]}`;
      const word = WORDS.has(pair) ? pair : ws[i];
      const hit = WORDS.get(word);
      if (hit) add(hit, word, 1.6, 50);
      if (word === pair) i++;
    }
  }
  by.delete(own);
  return by;
}

const slim = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

/** Other spellings and short names that should count as right, out of Wikipedia's redirects. */
export function otherNames(m) {
  const out = [];
  const t = slim(m.t);
  const initials = words(m.t).map((w) => w[0]).join('');
  const push = (x) => { if (x && slim(x).length > 1 && slim(x) !== t && !out.some((o) => slim(o) === slim(x))) out.push(x); };
  for (const r of m.alt || []) {
    const name = r.replace(/ \([^()]*\)$/, '');
    const n = slim(name);
    if (n.length < 2 || n.length > 45) continue;
    const near = check(name, { t: m.t, a: [] }) === 'yes';
    const sound = lev(soundKey(name), soundKey(m.t)) <= tolerance(t.length) + 1 && t.length > 5;
    const short = n.length >= 3 && n === initials;
    if (!near && (sound || short)) push(name);
  }
  return out.slice(0, 6);
}

/** "Pushpa: The Rise" is also "Pushpa": the earliest movie of a series gets the short name. */
function shortNames(list) {
  const taken = new Set(list.map((m) => slim(m.t)));
  for (const m of [...list].sort((a, b) => a.y - b.y)) {
    const head = m.t.split(/: | – /)[0];
    if (head === m.t || slim(head).length < 3 || taken.has(slim(head))) continue;
    taken.add(slim(head));
    m.a.push(head);
  }
}

export function buildCatalog(facts, now = new Date().getFullYear()) {
  const rows = facts.filter((m) => SOURCES[m.set] && m.y >= 1930 && m.y <= now && /[a-z0-9]/i.test(m.t)).map((m) => ({ m, by: found(m) }));
  const df = new Map();
  for (const { by } of rows) for (const e of by.keys()) df.set(e, (df.get(e) || 0) + 1);
  // "Spider-Man: Homecoming" can't use the emojis for "Spider-Man": several movies fit them.
  const heads = new Map();
  const head = (t) => slim(t.split(/: | – | - /)[0]);
  for (const { m } of rows) heads.set(head(m.t), (heads.get(head(m.t)) || 0) + 1);
  const spelled = (m) => (heads.get(head(m.t)) > 1 && head(m.t) !== slim(m.t) ? null : titleEmojis(m.t) || (m.tr && titleEmojis(m.tr)) || null);
  const sets = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, []]));
  const used = new Set();
  for (const { m, by } of rows.sort((a, b) => b.m.fame - a.m.fame)) {
    const list = sets[m.set];
    const dup = m.set + slim(m.t);
    if (list.length >= SOURCES[m.set].keep || used.has(dup)) continue;
    const s = [...by].map(([e, g]) => [e, g.word, +(g.n * Math.log((rows.length + 1) / df.get(e))).toFixed(2), g.at])
      .sort((a, b) => b[2] - a[2]).slice(0, KEEP);
    const title = spelled(m);
    if (s.length < MIN_STORY && !title) continue;
    used.add(dup);
    const people = m.stars.slice(0, 2).join(', ');
    list.push({
      i: m.id, t: m.t, y: m.y, a: otherNames(m),
      c: [m.y, people, m.dir[0] && !m.stars.includes(m.dir[0]) ? `directed by ${m.dir[0]}` : ''].filter(Boolean).join(' · '),
      ...(m.tr && !titleEmojis(m.t) ? { tr: m.tr } : {}),
      ...(title ? { n: title } : {}),
      ...(s.length >= MIN_STORY ? { s } : {}),
    });
  }
  for (const list of Object.values(sets)) shortNames(list);
  return sets;
}

/**
 * A movie that was in the catalog stays in it, at the rank it had, even when this week's top list
 * is full without it. Wikipedia's page views jump around, and a checked movie must not vanish for that.
 */
export function keepOld(fresh, old) {
  const ids = new Set(Object.values(fresh).flat().map((m) => m.i));
  return Object.fromEntries(Object.entries(fresh).map(([k, list]) => {
    const left = (old[k] || []).map((m, rank) => ({ m, rank })).filter(({ m }) => !ids.has(m.i));
    const names = new Set(left.map(({ m }) => slim(m.t)));
    const out = list.filter((m) => !names.has(slim(m.t))); // the movie that had the name first keeps it
    for (const { m, rank } of left) out.splice(rank, 0, m);
    return [k, out];
  }));
}

/** Write the candidates, and the names for Doodle Draw. */
export function save(sets, to, draw) {
  mkdirSync(to, { recursive: true });
  for (const [k, list] of Object.entries(sets)) {
    writeFileSync(`${to}/${k}.json`, '[\n' + list.map((m) => JSON.stringify(m)).join(',\n') + '\n]\n');
    console.log(`${k}: ${list.length} movies, ${list.filter((m) => m.n).length} with title clues, ${list.filter((m) => m.s).length} with story clues`);
  }
  // Doodle Draw takes the most famous names that are short enough to guess in a chat.
  const names = (k) => sets[k].filter((m) => m.t.length <= 26 && /^[\x20-\x7e]+$/.test(m.t)).slice(0, 250).map((m) => m.t);
  const lines = ['hollywood', 'hindi', 'telugu'].map((k) => `  ${k}: ${JSON.stringify(names(k))},`);
  writeFileSync(draw, `// Movie names for Doodle Draw, most famous first. Written by emoji/build/clues.mjs; don't edit by hand.\nexport const MOVIES = {\n${lines.join('\n')}\n};\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , from = 'facts.json', to = 'emoji/build/candidates', draw = 'draw/js/movies.js'] = process.argv;
  const fresh = buildCatalog(JSON.parse(readFileSync(from, 'utf8')));
  const old = Object.fromEntries(Object.keys(fresh).map((k) => [k, existsSync(`${to}/${k}.json`) ? JSON.parse(readFileSync(`${to}/${k}.json`, 'utf8')) : []]));
  // If a source had a bad day, keep last week's catalog.
  for (const [k, list] of Object.entries(fresh)) {
    const least = Math.min(old[k].length || 25, SOURCES[k].keep) * 0.8;
    if (list.length < least) throw new Error(`Only ${list.length} movies in ${k}, there were ${old[k].length}: not replacing the catalog`);
  }
  save(keepOld(fresh, old), to, draw);
}
