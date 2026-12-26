// The checker. Every movie's clue starts as pending, and the game only gets verified ones.
//
//   node emoji/build/verify.mjs stats              how many are verified, pending, rejected
//   node emoji/build/verify.mjs next 100           print the next pending batch to look at
//   node emoji/build/verify.mjs next 50 tamil,anime   the same, from these sets
//   node emoji/build/verify.mjs apply verdicts.txt record the verdicts, then publish
//   node emoji/build/verify.mjs publish            write emoji/data from the verified ones
//
// candidates/*.json   every movie with its automatic clue (written by clues.mjs)
// verified.json       the verdicts: { movie id: { e: emojis that passed, n: title emojis that passed } },
//                     or { no: reason } for a movie whose clue is no good
//
// A verdict line is the movie's id, then what passed:
//   Q44578 1,2,4,5,7 t     story emojis 1, 2, 4, 5 and 7 fit the movie, and so does the title clue
//   Q44578 1,2,4,5,7       the story only
//   Q44578 t               the title only
//   Q44578 no too vague    nothing fits
//   Q44578 wait            the checker doesn't know this movie: it stays pending, at the end of the line
//
// The point of a check is that someone who knows the movie would say "of course" to every emoji.
// If a refresh changes a movie so much that fewer than MIN_OK checked emojis are left,
// it goes back to pending on its own.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { SOURCES } from './sources.mjs';

export const MIN_OK = 4;

/** What the game may use of a movie: only emojis that were checked. Null while it is pending or rejected. */
export function approved(m, verdict) {
  if (!verdict || verdict.no || verdict.wait) return null;
  const { n, s, tr, ...rest } = m;
  const ok = new Set(verdict.e || []);
  const story = (s || []).filter((x) => ok.has(x[0]));
  const title = n && verdict.n === n.join('');
  if (story.length < MIN_OK && !title) return null;
  return { ...rest, ...(title ? { ...(tr ? { tr } : {}), n } : {}), ...(story.length >= MIN_OK ? { s: story } : {}) };
}

/** Pending movies, the most famous of each set first, taking turns between sets by how full they are. */
export function pending(sets, verdicts) {
  const out = [];
  for (const [set, list] of Object.entries(sets)) list.forEach((m, rank) => {
    if (verdicts[m.i]?.no || approved(m, verdicts[m.i])) return;
    out.push({ set, rank, m, turn: rank / list.length + (verdicts[m.i]?.wait ? 1 : 0) });
  });
  return out.sort((a, b) => a.turn - b.turn);
}

export function readVerdict(line, m) {
  const [id, first = '', ...rest] = line.trim().split(/\s+/);
  if (first === 'wait') return [id, { wait: 1 }];
  if (first === 'no') return [id, { no: rest.join(' ') || 'unclear' }];
  const nums = first === 't' ? [] : first.split(',').map(Number);
  const s = m.s || [];
  if (nums.some((n) => !Number.isInteger(n) || n < 1 || n > s.length)) throw new Error(`Bad number in "${line}"`);
  const title = [first, ...rest].includes('t');
  if (title && !m.n) throw new Error(`"${line}" passes a title clue that ${m.t} doesn't have`);
  if (nums.length && nums.length < MIN_OK) throw new Error(`"${line}": a story needs at least ${MIN_OK} emojis`);
  if (!nums.length && !title) throw new Error(`Nothing passed in "${line}"`);
  return [id, { ...(nums.length ? { e: [...new Set(nums)].map((n) => s[n - 1][0]) } : {}), ...(title ? { n: m.n.join('') } : {}) }];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const here = (p) => fileURLToPath(new URL(p, import.meta.url));
  const json = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
  const rows = (list) => '[\n' + list.map((x) => JSON.stringify(x)).join(',\n') + '\n]\n';
  const sets = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, json(here(`candidates/${k}.json`), [])]));
  const verdicts = json(here('verified.json'), {});
  const publish = () => {
    mkdirSync(here('../data'), { recursive: true });
    for (const [k, list] of Object.entries(sets)) writeFileSync(here(`../data/${k}.json`), rows(list.map((m) => approved(m, verdicts[m.i])).filter(Boolean)));
  };
  const [, , cmd = 'stats', arg, only] = process.argv;
  if (cmd === 'next') {
    for (const { set, m } of pending(sets, verdicts).filter((x) => !only || only.split(',').includes(x.set)).slice(0, +arg || 100)) {
      console.log(`${m.i} [${set}] ${m.t} (${m.y})${m.n ? ` T:${m.n.join('')}${m.tr ? `="${m.tr}"` : ''}` : ''}${m.s ? ' S:' + m.s.map((x, i) => `${i + 1}${x[0]}${x[1]}`).join(' ') : ''}`);
    }
  } else if (cmd === 'apply') {
    const byId = new Map(Object.values(sets).flat().map((m) => [m.i, m]));
    const bad = [];
    let n = 0;
    for (const line of readFileSync(arg, 'utf8').split('\n').filter((l) => /^Q\d/.test(l))) {
      const m = byId.get(line.split(/\s/)[0]);
      try {
        if (!m) throw new Error(`No such movie: "${line}"`);
        const [id, v] = readVerdict(line, m);
        verdicts[id] = v; n++;
      } catch (e) { bad.push(e.message); }
    }
    const ids = Object.keys(verdicts).sort((a, b) => a.slice(1) - b.slice(1));
    writeFileSync(here('verified.json'), '{\n' + ids.map((i) => `${JSON.stringify(i)}: ${JSON.stringify(verdicts[i])}`).join(',\n') + '\n}\n');
    publish();
    console.log(`Recorded ${n} verdicts`);
    if (bad.length) { console.error(bad.join('\n')); process.exitCode = 1; }
  } else if (cmd === 'publish') publish();
  if (cmd !== 'next') for (const [k, list] of Object.entries(sets)) {
    const no = list.filter((m) => verdicts[m.i]?.no).length;
    const ok = list.filter((m) => approved(m, verdicts[m.i])).length;
    console.log(`${k.padEnd(10)} ${String(ok).padStart(5)} verified ${String(list.length - ok - no).padStart(5)} pending ${String(no).padStart(5)} rejected`);
  }
}
