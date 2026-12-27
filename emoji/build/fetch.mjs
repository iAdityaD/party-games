// Step 1 of the movie catalog: find the movies and read about them.
//
//   node emoji/build/fetch.mjs facts.json
//   node emoji/build/fetch.mjs facts.json anime,tamil   (only these sets; the rest of the file stays)
//
// Wikidata says which movies exist in each language. Wikipedia says how many
// people look each one up (that is how "famous" is measured), who is in it, what the
// title means in English and what happens in the plot. No API keys are needed.
// The output is a scratch file for clues.mjs; it holds plain facts and word counts,
// never sentences from the articles.

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArticle } from './wikitext.mjs';
import { SOURCES } from './sources.mjs';

const UA = 'emoji-movie-catalog/1.0 (weekly catalog build)';
const FILM = ['Q11424', 'Q29168811', 'Q202866', 'Q24869', 'Q20650540', 'Q229390'];
const ANIME = ['Q63952888', 'Q20650540', 'Q21198342']; // the manga too: many shows share one article with their manga
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, body) {
  for (let i = 0; ; i++) {
    let wait = 5000 * 2 ** i;
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'user-agent': UA, accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(body),
        signal: AbortSignal.timeout(120000),
      });
      if (r.ok) {
        const j = await r.json();
        if (!j.error) return j;
        if (!['maxlag', 'ratelimited'].includes(j.error.code)) throw Object.assign(new Error(JSON.stringify(j.error)), { fatal: true });
      } else {
        wait = Math.max(wait, 1000 * (Number(r.headers.get('retry-after')) || 0));
        console.log(`  ${r.status} from ${new URL(url).host}, try ${i + 1}`);
      }
    } catch (e) {
      if (e.fatal) throw e;
      console.log(`  ${e.message}, try ${i + 1}`);
    }
    if (i >= 5) throw new Error('Gave up on ' + url);
    await sleep(wait);
  }
}

async function listMovies(key) {
  const s = SOURCES[key];
  const query = `SELECT ?film ?links ?article (MIN(YEAR(?d)) AS ?y) WHERE {
    VALUES ?type { ${(key === 'anime' ? ANIME : FILM).map((t) => 'wd:' + t).join(' ')} }
    ?film wdt:P31 ?type; ${key === 'anime' ? '' : `wdt:P364 wd:${s.lang};`} wikibase:sitelinks ?links.
    FILTER(?links >= ${s.links})
    ?article schema:about ?film; schema:isPartOf <https://en.wikipedia.org/>.
    OPTIONAL { ?film wdt:P577|wdt:P580 ?d }
  } GROUP BY ?film ?links ?article`;
  const j = await getJson('https://query.wikidata.org/sparql', { query, format: 'json' });
  return j.results.bindings.map((b) => ({
    id: b.film.value.split('/').pop(),
    links: +b.links.value,
    page: decodeURIComponent(b.article.value.split('/wiki/')[1]).replace(/_/g, ' '),
    y: b.y ? +b.y.value : 0,
  }));
}

/** Ask Wikipedia about many pages, following "continue" until every page is complete. */
async function pages(titles, size, params, take, minutes = Infinity) {
  const started = Date.now();
  for (let i = 0; i < titles.length; i += size) {
    if (Date.now() - started > minutes * 60000) { console.log(`  time is up at ${i}/${titles.length}`); return; }
    let cont = {};
    do {
      const j = await getJson('https://en.wikipedia.org/w/api.php', {
        action: 'query', format: 'json', formatversion: '2', maxlag: '5', titles: titles.slice(i, i + size).join('|'), ...params, ...cont,
      });
      for (const p of j.query?.pages || []) take(p);
      cont = j.continue;
      await sleep(150);
    } while (cont);
    if ((i / size) % 20 === 0) console.log(`  ${Math.min(i + size, titles.length)}/${titles.length}`);
  }
}

const out = process.argv[2] || 'facts.json';
const only = process.argv[3]?.split(',') || Object.keys(SOURCES);
const byPage = new Map();
for (const key of only) {
  const list = await listMovies(key);
  console.log(`${key}: ${list.length} candidates`);
  for (const m of list) {
    const had = byPage.get(m.page);
    if (had) had.sets.push(key); else byPage.set(m.page, { ...m, sets: [key], views: 0, redirects: [] });
  }
  await sleep(2000);
}

// Wikipedia answers page-view questions slowly, so ask only about movies with a fair chance of
// being kept, best known first, and stop after a while: the rest rank by languages alone.
const chance = new Set();
for (const key of only) {
  const s = SOURCES[key];
  [...byPage.values()].filter((m) => m.sets.includes(key)).sort((a, b) => b.links - a.links).slice(0, s.keep * 2).forEach((m) => chance.add(m));
}
const ask = [...chance].sort((a, b) => b.links - a.links).map((m) => m.page);
console.log(`Page views for ${ask.length} of ${byPage.size} movies`);
await pages(ask, 50, { prop: 'pageviews', pvipdays: '60' }, (p) => {
  const m = byPage.get(p.title);
  if (m && p.pageviews) m.views = Object.values(p.pageviews).reduce((a, b) => a + (b || 0), 0);
}, 45);
// Readers looking it up now, plus how many languages wrote about it, so an old classic keeps its place.
for (const m of byPage.values()) m.fame = +(Math.log(m.views + 1) + 1.2 * Math.log(m.links + 1)).toFixed(3);

const wanted = new Set();
for (const key of only) {
  const s = SOURCES[key];
  [...byPage.values()].filter((m) => m.sets.includes(key)).sort((a, b) => b.fame - a.fame).slice(0, Math.round(s.keep * 1.4)).forEach((m) => wanted.add(m.page));
}
console.log(`Reading ${wanted.size} articles`);
await pages([...wanted], 20, { prop: 'revisions', rvprop: 'content', rvslots: 'main' }, (p) => {
  const m = byPage.get(p.title);
  const text = p.revisions?.[0]?.slots?.main?.content;
  if (m && text) m.facts = parseArticle(p.title, text);
});
console.log('Other names for them');
await pages([...wanted], 50, { prop: 'redirects', rdlimit: 'max', rdnamespace: '0' }, (p) => {
  byPage.get(p.title)?.redirects.push(...(p.redirects || []).map((r) => r.title));
});

const rows = [...wanted].map((page) => byPage.get(page)).filter((m) => m.facts).map((m) => {
  const { langs, ...f } = m.facts;
  // A movie shot in two languages goes to the one its article lists first.
  const first = langs.map((l) => m.sets.find((k) => SOURCES[k].word === l)).find(Boolean);
  const set = m.sets.includes('anime') ? 'anime' : first || m.sets.find((s) => s !== 'hollywood') || m.sets[0];
  return { id: m.id, set, page: m.page, ...f, y: m.y || f.y, fame: m.fame, alt: m.redirects };
});
if (process.argv[3]) {
  const have = new Set(rows.map((r) => r.id));
  rows.push(...JSON.parse(readFileSync(out, 'utf8')).filter((r) => !have.has(r.id) && !only.includes(r.set)));
}
rows.sort((a, b) => b.fame - a.fame);
writeFileSync(out, '[\n' + rows.map((r) => JSON.stringify(r)).join(',\n') + '\n]\n');
console.log(`Wrote ${rows.length} movies to ${out}`);
