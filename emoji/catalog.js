// The movie sets, and the catalog behind them. The movies and clues are in data/*.json,
// built from Wikidata and Wikipedia by emoji/build and refreshed every week.

import { drawClue } from './clue.js';

export const SETS = {
  hollywood: { name: 'Hollywood', icon: '🇺🇸', lang: 'English' },
  hindi: { name: 'Bollywood', icon: '🇮🇳', lang: 'Hindi' },
  telugu: { name: 'Tollywood', icon: '🎬', lang: 'Telugu' },
  tamil: { name: 'Kollywood', icon: '🎞️', lang: 'Tamil' },
  malayalam: { name: 'Mollywood', icon: '🌴', lang: 'Malayalam' },
  kannada: { name: 'Sandalwood', icon: '🌳', lang: 'Kannada' },
  anime: { name: 'Anime', icon: '🍥', lang: 'English titles', noun: 'anime' },
};
export const SET_ORDER = Object.keys(SETS);

/** How deep into each set a game goes. Lists are sorted with the most famous first. */
export const LEVELS = { famous: 150, known: 400, all: Infinity };

const movies = {};
let loading = null;
export const loaded = () => SET_ORDER.every((k) => movies[k]);

export function loadCatalog() {
  loading ||= Promise.all(SET_ORDER.map(async (k) => {
    if (movies[k]) return;
    const url = new URL(`./data/${k}.json`, import.meta.url);
    url.search = new URL(import.meta.url).search; // the deploy's ?v= stamp, so old data is never mixed in
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${k}: ${r.status}`);
    movies[k] = await r.json();
  })).catch((e) => { loading = null; throw e; });
  return loading;
}

const slim = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * Pick the movies for a game and draw a clue for each. Movies seen lately come last.
 * Each round carries everything it needs, so a new host can go on with it even if
 * their copy of the catalog is newer.
 */
export function pickMovies({ sets, level = 'famous', style = 'mix', rounds }, seen = new Set(), rnd = Math.random, from = movies) {
  let pool = sets.flatMap((set) => (from[set] || []).slice(0, LEVELS[level] || LEVELS.famous).map((m) => ({ set, m })));
  if (style !== 'mix') { const fit = pool.filter(({ m }) => (style === 'title' ? m.n : m.s)); if (fit.length) pool = fit; else style = 'mix'; }
  pool = [...shuffle(pool.filter((x) => !seen.has(x.m.i)), rnd), ...shuffle(pool.filter((x) => seen.has(x.m.i)), rnd)];
  const used = new Set();
  const out = [];
  for (const { set, m } of pool) {
    if (out.length >= rounds) break;
    const names = [m.t, ...m.a].map(slim);
    if (names.some((n) => used.has(n))) continue; // one title in two sets plays once
    names.forEach((n) => used.add(n));
    out.push({ set, i: m.i, t: m.t, a: m.a, c: m.c, tr: m.tr || '', ...drawClue(m, style, rnd) });
  }
  return out;
}
