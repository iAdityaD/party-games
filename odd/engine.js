// Odd One Out: the rules, as plain functions over a game object (no DOM, no network).
// The host runs these. Times are passed in (ctx.now) so the rules can be tested.

import { CATS } from './words.js';

export const MIN_PLAYERS = 3;
export const MAX_PLAYERS = 8;
export const T = {
  word: 12000,     // look at your secret word
  clue: 20000,     // write one word
  rate: 5000,      // rate the word 0 to 5 stars
  silence: 2200,   // "…silence" when nobody wrote
  chart: 9000,     // stars chart after a round
  vote: 30000,     // final vote
  tieClue: 15000,  // tied players: one quick extra word each
  revote: 15000,
  drum: 3600,      // drumroll before the card flips
  flip: 4200,      // the flipped card stays up
  steal: 15000,    // caught imposter guesses the real word
  stolen: 4200,    // steal result
  offline: 4000,   // an offline player's turn is skipped after this
};
export const PTS = { clue: 10, speed: 5, perStar: 2, detect: 20, critic: 3, wrongVote: -5, survive: 40, steal: 30 };

export const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');
const stem = (s) => { const n = norm(s); return n.length > 3 && n.endsWith('s') ? n.slice(0, -1) : n; };

export function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** Is this guess the secret word? Small typos and spacing don't matter. */
export function sameWord(guess, word) {
  const g = norm(guess), w = norm(word);
  if (!g || !w) return false;
  if (g === w || stem(g) === stem(w)) return true;
  const strip = (x) => x.replace(/^the/, '');
  if (strip(g) === strip(w)) return true;
  const d = lev(g, w);
  return (w.length >= 5 && d <= 1) || (w.length >= 9 && d <= 2);
}

/** Why a clue can't be sent, or '' if it's fine. */
export function clueProblem(text, secret, used = []) {
  const raw = String(text || '').trim();
  if (!raw) return 'Type a word first';
  if (/\s/.test(raw)) return 'One word only, no spaces';
  const n = norm(raw);
  if (!n) return 'Use letters or numbers';
  if (raw.length > 20) return 'That word is too long';
  if (secret) {
    const parts = String(secret).split(/[\s:.\-]+/).map(norm).filter((p) => p.length >= 3);
    const whole = norm(secret);
    if (n === whole || stem(n) === stem(whole) || parts.some((p) => n === p || stem(n) === stem(p) || (p.length >= 4 && n.includes(p))))
      return "You can't say your secret word";
  }
  if (used.some((u) => stem(u) === stem(n))) return 'Someone already said that';
  return '';
}

function shuffle(a, rnd = Math.random) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * players: [{id, name, bot}], settings: {cats, mode: 'similar'|'none', rounds: 1|2}
 * opts.pick lets tests choose the pair, opts.rnd the randomness.
 */
export function newGame(players, settings, now, opts = {}) {
  const rnd = opts.rnd || Math.random;
  const cats = (settings.cats || []).filter((c) => CATS[c]);
  const catKey = opts.cat || cats[Math.floor(rnd() * cats.length)] || 'food';
  const cat = CATS[catKey];
  const avoid = new Set(opts.avoid || []);
  const pool = cat.pairs.map((p, i) => i).filter((i) => !avoid.has(catKey + ':' + i));
  const pi = opts.pair ?? (pool.length ? pool[Math.floor(rnd() * pool.length)] : Math.floor(rnd() * cat.pairs.length));
  const pair = cat.pairs[pi];
  const flip = opts.flip ?? rnd() < 0.5; // either word can be the odd one
  const real = flip ? pair.b : pair.a, odd = flip ? pair.a : pair.b;
  const ps = players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot }));
  const imposter = opts.imposter || ps[Math.floor(rnd() * ps.length)].id;
  const order = shuffle(ps.map((p) => p.id), rnd);
  if (settings.mode === 'none' && order[0] === imposter && order.length > 1) [order[0], order[1]] = [order[1], order[0]];
  const words = {};
  for (const p of ps) words[p.id] = p.id === imposter ? (settings.mode === 'none' ? null : odd) : real;
  return {
    gid: Math.random().toString(36).slice(2, 8),
    players: ps, cat: catKey, pairKey: catKey + ':' + pi, real, odd, mode: settings.mode === 'none' ? 'none' : 'similar',
    rounds: settings.rounds === 1 ? 1 : 2, imposter, words, order,
    round: 1, turn: 0, phase: 'word', phaseAt: now, ends: now + T.word, dur: T.word,
    ready: {}, clues: [], rating: -1, votes: {}, ballots: [], tied: [], accused: null, result: null, steal: null,
  };
}

const ids = (g) => g.players.map((p) => p.id);
export const author = (g) => (g.phase === 'tieclue' ? g.tied[g.turn] : g.order[g.turn]);
export const usedWords = (g) => g.clues.filter((c) => c.word).map((c) => c.word);
const isOn = (ctx, id) => !ctx.online || ctx.online.has(id);

function setPhase(g, phase, dur, now) {
  g.phase = phase;
  g.phaseAt = now;
  g.dur = dur;
  g.ends = now + dur;
}

/** Average stars for one clue, or null if nobody rated it. A silent turn counts as 0. */
export function clueAvg(c) {
  if (!c.word) return 0;
  const r = Object.values(c.ratings || {});
  return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null;
}

/** Average stars per player over the clue rounds so far (ratings that are closed). */
export function chart(g, upto = Infinity) {
  return ids(g).map((id) => {
    const mine = g.clues.filter((c, i) => c.pid === id && c.r !== 'tie' && c.r <= upto && (i !== g.rating || !c.word));
    const avgs = mine.map(clueAvg).filter((x) => x !== null);
    return { id, avg: avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null, n: mine.length };
  });
}
export function mostSus(rows) {
  const vals = rows.filter((r) => r.avg !== null);
  if (!vals.length) return [];
  const min = Math.min(...vals.map((r) => r.avg));
  if (vals.length > 1 && vals.every((r) => Math.abs(r.avg - min) < 1e-9)) return []; // all level: nobody stands out
  return vals.filter((r) => Math.abs(r.avg - min) < 1e-9).map((r) => r.id);
}

function submitClue(g, pid, word, now) {
  const c = { r: g.phase === 'tieclue' ? 'tie' : g.round, pid, word: word || null, ms: Math.min(g.dur, now - g.phaseAt), dur: g.dur, ratings: {} };
  g.clues.push(c);
  if (g.phase === 'tieclue') return afterTieClue(g, now);
  if (c.word) { g.rating = g.clues.length - 1; setPhase(g, 'rate', T.rate, now); }
  else setPhase(g, 'silence', T.silence, now);
}

function nextTurn(g, now) {
  g.rating = -1;
  g.turn++;
  if (g.turn < g.order.length) return setPhase(g, 'clue', T.clue, now);
  setPhase(g, 'chart', T.chart, now);
}

function afterChart(g, now) {
  if (g.round < g.rounds) {
    g.round++;
    g.turn = 0;
    g.order = [...g.order.slice(-1), ...g.order.slice(0, -1)];
    return setPhase(g, 'clue', T.clue, now);
  }
  g.votes = {};
  setPhase(g, 'vote', T.vote, now);
}

function afterTieClue(g, now) {
  g.turn++;
  if (g.turn < g.tied.length) return setPhase(g, 'tieclue', T.tieClue, now);
  g.votes = {};
  setPhase(g, 'revote', T.revote, now);
}

function tally(votes) {
  const n = {};
  for (const t of Object.values(votes)) n[t] = (n[t] || 0) + 1;
  const max = Math.max(0, ...Object.values(n));
  return { counts: n, top: max ? Object.keys(n).filter((k) => n[k] === max) : [] };
}

function closeVote(g, now) {
  const { counts, top } = tally(g.votes);
  g.ballots.push({ kind: g.phase, votes: { ...g.votes }, counts });
  if (top.length === 1) {
    g.accused = top[0];
    return setPhase(g, 'drum', T.drum, now);
  }
  if (g.phase === 'vote' && top.length > 1) {
    g.tied = top.sort((a, b) => g.order.indexOf(a) - g.order.indexOf(b));
    g.turn = 0;
    return setPhase(g, 'tieclue', T.tieClue, now);
  }
  // Nobody voted, or still tied after the revote: the imposter slips away.
  g.accused = null;
  g.result = 'escaped';
  setPhase(g, 'over', 0, now);
}

export function voteOptions(g, pid) {
  const pool = g.phase === 'revote' ? g.tied : ids(g);
  return pool.filter((id) => id !== pid);
}

/** Apply a player's action. Returns '' when applied, or a reason it was ignored. */
export function act(g, pid, a, ctx) {
  const now = ctx.now;
  if (!g.players.some((p) => p.id === pid)) return 'not in game';
  switch (a.type) {
    case 'ready':
      if (g.phase !== 'word') return 'phase';
      g.ready[pid] = true;
      if (ids(g).filter((id) => isOn(ctx, id)).every((id) => g.ready[id])) afterWord(g, now);
      return '';
    case 'clue': {
      if ((g.phase !== 'clue' && g.phase !== 'tieclue') || author(g) !== pid) return 'not your turn';
      const p = clueProblem(a.word, g.words[pid], usedWords(g));
      if (p) return p;
      submitClue(g, pid, String(a.word).trim().slice(0, 20), now);
      return '';
    }
    case 'rate': {
      if (g.phase !== 'rate') return 'phase';
      const c = g.clues[g.rating];
      if (!c || c.pid === pid) return 'own word';
      const s = Math.round(Number(a.stars));
      if (!(s >= 0 && s <= 5)) return 'bad stars';
      c.ratings[pid] = s;
      const raters = ids(g).filter((id) => id !== c.pid && isOn(ctx, id));
      if (raters.every((id) => id in c.ratings)) nextTurn(g, now);
      return '';
    }
    case 'vote': {
      if (g.phase !== 'vote' && g.phase !== 'revote') return 'phase';
      if (!voteOptions(g, pid).includes(a.target)) return 'bad target';
      g.votes[pid] = a.target;
      if (ids(g).filter((id) => isOn(ctx, id)).every((id) => id in g.votes)) closeVote(g, now);
      return '';
    }
    case 'steal': {
      if (g.phase !== 'steal' || pid !== g.imposter) return 'phase';
      const guess = String(a.word || '').trim().slice(0, 40);
      if (!guess) return 'empty';
      g.steal = { guess, ok: sameWord(guess, g.real) };
      g.result = g.steal.ok ? 'stolen' : 'caught';
      setPhase(g, 'stolen', T.stolen, now);
      return '';
    }
    case 'skip': // host: move past the chart early
      if (g.phase === 'chart') { afterChart(g, now); return ''; }
      return 'phase';
  }
  return 'unknown';
}

function afterWord(g, now) {
  g.turn = 0;
  setPhase(g, 'clue', T.clue, now);
}

/** Advance on timers. Returns true if anything changed. */
export function tick(g, ctx) {
  const now = ctx.now;
  const over = now >= g.ends;
  switch (g.phase) {
    case 'word':
      if (over) { afterWord(g, now); return true; }
      return false;
    case 'clue':
    case 'tieclue': {
      const who = author(g);
      if (over || (!isOn(ctx, who) && now - g.phaseAt >= T.offline)) { submitClue(g, who, null, now); return true; }
      return false;
    }
    case 'rate':
      if (over) { nextTurn(g, now); return true; }
      return false;
    case 'silence':
      if (over) { nextTurn(g, now); return true; }
      return false;
    case 'chart':
      if (over) { afterChart(g, now); return true; }
      return false;
    case 'vote':
    case 'revote':
      if (over) { closeVote(g, now); return true; }
      return false;
    case 'drum':
      if (over) { setPhase(g, 'flip', T.flip, now); return true; }
      return false;
    case 'flip':
      if (!over) return false;
      if (g.accused === g.imposter) setPhase(g, 'steal', T.steal, now);
      else { g.result = 'fooled'; setPhase(g, 'over', 0, now); }
      return true;
    case 'steal':
      if (over) { g.steal = { guess: null, ok: false }; g.result = 'caught'; setPhase(g, 'stolen', T.stolen, now); return true; }
      return false;
    case 'stolen':
      if (over) { setPhase(g, 'over', 0, now); return true; }
      return false;
  }
  return false;
}

export const imposterWon = (g) => g.result === 'fooled' || g.result === 'escaped' || g.result === 'stolen';

/** Final points per player, with the reasons. */
export function scores(g) {
  const out = {};
  for (const id of ids(g)) out[id] = { total: 0, parts: [] };
  const add = (id, pts, why) => {
    if (!pts || !out[id]) return;
    out[id].total += pts;
    const p = out[id].parts.find((x) => x[0] === why);
    if (p) p[1] += pts; else out[id].parts.push([why, pts]);
  };
  const clue = {}, stars = {};
  for (const c of g.clues) {
    if (c.r === 'tie') continue;
    if (c.word) clue[c.pid] = (clue[c.pid] || 0) + PTS.clue + Math.round(PTS.speed * Math.max(0, 1 - c.ms / (c.dur || T.clue)));
    const avg = clueAvg(c);
    if (avg) stars[c.pid] = (stars[c.pid] || 0) + PTS.perStar * avg;
  }
  for (const id of ids(g)) { add(id, clue[id] || 0, 'Words in time'); add(id, Math.round(stars[id] || 0), 'Stars received'); }
  const last = g.ballots.at(-1);
  if (last) for (const [v, t] of Object.entries(last.votes)) {
    if (t === g.imposter) add(v, PTS.detect, 'Voted for the imposter');
    else if (g.result === 'fooled' && t === g.accused) add(v, PTS.wrongVote, 'Voted for an innocent');
  }
  for (const c of g.clues) {
    if (c.pid !== g.imposter || !c.word || c.r === 'tie') continue;
    for (const [rater, s] of Object.entries(c.ratings)) if (s <= 2) add(rater, PTS.critic, 'Doubted the imposter');
  }
  if (g.result === 'fooled' || g.result === 'escaped') add(g.imposter, PTS.survive, 'Got away');
  if (g.result === 'stolen') add(g.imposter, PTS.steal, 'Guessed the word');
  return out;
}

/** Ranking and the crown. If the imposter wins, they take the crown; the rest are ranked below. */
export function standings(g) {
  const sc = scores(g);
  const rows = g.players.map((p) => ({ id: p.id, name: p.name, total: sc[p.id].total, parts: sc[p.id].parts, imposter: p.id === g.imposter }));
  const regs = rows.filter((r) => !r.imposter).sort((a, b) => b.total - a.total);
  const imp = rows.find((r) => r.imposter);
  const won = imposterWon(g);
  const list = won ? [imp, ...regs] : [...regs, imp];
  return { winner: list[0].id, imposterWon: won, rows: list };
}

/** Fun title cards from the stats. Each title goes to at most one player. */
export function titles(g) {
  const main = g.clues.filter((c) => c.r !== 'tie');
  const per = Object.fromEntries(ids(g).map((id) => [id, { words: [], misses: 0, given: [], fives: 0 }]));
  for (const c of g.clues) if (!c.word) per[c.pid].misses++;
  for (const c of main) {
    if (c.word) per[c.pid].words.push(c);
    for (const [r, s] of Object.entries(c.ratings)) { per[r].given.push({ s, imp: c.pid === g.imposter }); if (s === 5) per[r].fives++; }
  }
  const avgOf = (id) => { const a = main.filter((c) => c.pid === id).map(clueAvg).filter((x) => x !== null); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };
  const speed = (id) => { const w = per[id].words; return w.length ? w.reduce((a, c) => a + c.ms, 0) / w.length : null; };
  const out = [];
  const taken = new Set();
  const give = (id, icon, name, why) => { if (id == null || taken.has(icon)) return; taken.add(icon); out.push({ id, icon, name, why }); };
  const best = (fn, pick = 'max', filter = () => true) => {
    let bestId = null, bestV = null;
    for (const id of ids(g)) {
      const v = fn(id);
      if (v === null || v === undefined || !filter(id, v)) continue;
      if (bestV === null || (pick === 'max' ? v > bestV : v < bestV)) { bestV = v; bestId = id; }
    }
    return bestId;
  };
  const won = imposterWon(g);
  if (g.result === 'stolen') give(g.imposter, '🎯', 'Word Thief', 'Got caught, then guessed the secret word');
  else if (won) give(g.imposter, '😈', 'Master Liar', 'Fooled the whole table');
  if (g.result === 'fooled') give(g.accused, '🤡', 'Easy Target', 'Got voted out for nothing');
  const last = g.ballots.at(-1);
  const sleuths = last ? Object.entries(last.votes).filter(([, t]) => t === g.imposter).map(([v]) => v) : [];
  const harsh = (id) => { const x = per[id].given.filter((r) => r.imp); return x.length ? -x.reduce((a, r) => a + r.s, 0) / x.length : 0; };
  if (sleuths.length) give(best(harsh, 'max', (id) => sleuths.includes(id)), '🕵', 'Detective', 'Pointed at the imposter');
  give(best(avgOf, 'max', (id, v) => v >= 3 && id !== g.imposter), '🧠', 'Mastermind', 'Highest stars for their words');
  give(best(speed, 'min', (id, v) => v <= 9000), '⚡', 'Flash', 'Fastest to write a word');
  give(best((id) => per[id].misses, 'max', (id, v) => v >= 2), '😶', 'Ghost', 'Went quiet twice');
  give(best(speed, 'max', (id, v) => v >= 12000), '🦥', 'Sleepyhead', 'Took their sweet time');
  give(best((id) => per[id].fives, 'max', (id, v) => v >= 2), '💖', 'Cheerleader', 'Handed out the most 5 stars');
  give(best((id) => { const s = per[id].given; return s.length >= 3 ? s.reduce((a, r) => a + r.s, 0) / s.length : null; }, 'min', (id, v) => v <= 2), '🧊', 'Tough Critic', 'Hardest to impress');
  if (!won && g.result === 'caught') {
    const a = avgOf(g.imposter);
    if (a !== null && a >= 3) give(g.imposter, '🎭', 'Smooth Talker', 'Almost blended in');
  }
  return out;
}
