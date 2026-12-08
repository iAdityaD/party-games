// Bot players for Odd One Out: plausible words, ratings, votes and guesses.
import { CATS } from './words.js';
import { clueProblem, usedWords, author, chart, voteOptions, norm } from './engine.js';

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const rint = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

/** Every word in the category with its clue list. */
function catWords(g) {
  const out = [];
  for (const p of CATS[g.cat].pairs) { out.push({ w: p.a, clues: p.ca }); out.push({ w: p.b, clues: p.cb }); }
  return out;
}
const cluesFor = (g, word) => catWords(g).find((x) => x.w === word)?.clues || [];
const has = (list, w) => list.some((x) => norm(x) === norm(w));

/** Guess which word the table is talking about, from the words said so far. */
function likelyWord(g, exclude = null) {
  const said = usedWords(g);
  let best = null, bestN = -1;
  for (const x of catWords(g)) {
    if (x.w === exclude) continue;
    const n = said.filter((s) => has(x.clues, s)).length + Math.random() * 0.6;
    if (n > bestN) { bestN = n; best = x; }
  }
  return best;
}

export function botClue(g, id) {
  const mine = g.words[id];
  let pool = mine ? cluesFor(g, mine) : (likelyWord(g)?.clues || []);
  const used = usedWords(g);
  let ok = pool.filter((w) => !clueProblem(w, mine, used));
  if (!ok.length && mine) {
    const other = likelyWord(g, mine);
    ok = (other?.clues || []).filter((w) => !clueProblem(w, mine, used));
  }
  if (!ok.length) return null;
  return pick(ok.slice(0, Math.max(3, Math.ceil(ok.length * 0.8))));
}

export function botRating(g, id) {
  const c = g.clues[g.rating];
  if (!c) return 3;
  const mine = g.words[id];
  if (!mine) return Math.random() < 0.7 ? rint(3, 4) : rint(2, 5); // the spy plays along
  if (has(cluesFor(g, mine), c.word)) return Math.random() < 0.65 ? 5 : 4;
  const pair = CATS[g.cat].pairs.find((p) => p.a === mine || p.b === mine);
  const twin = pair && (pair.a === mine ? pair.cb : pair.ca);
  if (twin && has(twin, c.word)) return rint(2, 3);
  if (catWords(g).some((x) => has(x.clues, c.word))) return rint(1, 3);
  return rint(0, 2);
}

export function botVote(g, id) {
  const opts = voteOptions(g, id);
  if (!opts.length) return null;
  const rows = chart(g).filter((r) => opts.includes(r.id)).sort((a, b) => (a.avg ?? 9) - (b.avg ?? 9));
  if (!rows.length || Math.random() < 0.15) return pick(opts);
  const low = rows.filter((r) => (r.avg ?? 9) - (rows[0].avg ?? 9) < 0.6);
  return pick(Math.random() < 0.75 ? low : rows.slice(0, 2)).id;
}

export function botSteal(g, id) {
  const mine = g.words[id];
  return likelyWord(g, mine)?.w || pick(catWords(g)).w;
}

/** How long a bot takes for this phase (ms). */
export function botDelay(phase) {
  switch (phase) {
    case 'word': return rint(1200, 3000);
    case 'clue': return rint(2500, 9000);
    case 'tieclue': return rint(2000, 6000);
    case 'rate': return rint(900, 3200);
    case 'vote': return rint(4000, 14000);
    case 'revote': return rint(2500, 8000);
    case 'steal': return rint(3000, 8000);
  }
  return 1500;
}

/** The action this bot wants to take now, or null. */
export function botAction(g, id) {
  switch (g.phase) {
    case 'word': return g.ready[id] ? null : { type: 'ready' };
    case 'clue':
    case 'tieclue': {
      if (author(g) !== id) return null;
      const w = botClue(g, id);
      return w ? { type: 'clue', word: w } : null;
    }
    case 'rate': {
      const c = g.clues[g.rating];
      if (!c || c.pid === id || id in c.ratings) return null;
      return { type: 'rate', stars: botRating(g, id) };
    }
    case 'vote':
    case 'revote': {
      if (id in g.votes) return null;
      const t = botVote(g, id);
      return t ? { type: 'vote', target: t } : null;
    }
    case 'steal': return id === g.imposter ? { type: 'steal', word: botSteal(g, id) } : null;
  }
  return null;
}
