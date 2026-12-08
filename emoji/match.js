// Forgiving answer matching for Emoji Movie Guess, plus title blanks.
// Pure functions, so they run in the browser and in node tests.

const NUM_WORDS = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10', ii: '2', iii: '3', iv: '4' };
const FILLER = new Set(['the', 'a', 'an', 'movie', 'film']);

/** Lowercase words without accents or punctuation; number words become digits. */
export function words(s) {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim().split(' ').filter(Boolean)
    .map((w) => NUM_WORDS[w] || w)
    .filter((w) => !FILLER.has(w));
}

/** A sound-alike key so Indian-English spellings line up (Baahubali = Bahubali, Pokkiri = Pokiri). */
export function soundKey(s) {
  let k = words(s).join('');
  k = k.replace(/ph/g, 'f').replace(/([tdbkgcsj])h/g, '$1').replace(/w/g, 'v').replace(/z/g, 's').replace(/q/g, 'k').replace(/ck/g, 'k').replace(/x/g, 'ks').replace(/y/g, 'i')
    .replace(/ee/g, 'i').replace(/oo/g, 'u');
  k = k.replace(/(.)\1+/g, '$1');
  return k;
}

const digits = (s) => words(s).join(' ').match(/\d+/g)?.join(',') || '';

export function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** How many typos we forgive for an answer of this length. */
export function tolerance(len) {
  return len <= 4 ? 0 : len <= 7 ? 1 : len <= 12 ? 2 : 3;
}

/**
 * Check a guess against a puzzle's title and alternates.
 * Returns 'yes', 'close' or 'no'.
 */
export function check(guess, puzzle) {
  const g = words(guess).join('');
  if (!g) return 'no';
  const gk = soundKey(guess);
  const gd = digits(guess);
  let close = false;
  for (const ans of [puzzle.t, ...(puzzle.a || [])]) {
    const a = words(ans).join('');
    if (!a) continue;
    const ak = soundKey(ans);
    const sameNums = digits(ans) === gd;
    if (sameNums && (g === a || gk === ak)) return 'yes';
    const tol = tolerance(a.length);
    const d = Math.min(lev(g, a), lev(gk, ak));
    if (sameNums && d <= tol) return 'yes';
    if (d <= tol + 2 && g.length >= 3) close = true;
    if (g.length >= 4 && (a.includes(g) || g.includes(a))) close = true;
  }
  return close ? 'close' : 'no';
}

/** Positions (indexes into the title) of letters and digits that can be revealed. */
export function letterSlots(title) {
  const out = [];
  [...title].forEach((ch, i) => { if (/[\p{L}\p{N}]/u.test(ch)) out.push(i); });
  return out;
}

/**
 * Title blanks: letters become '_' unless revealed; spaces and punctuation stay.
 * Returns an array of words, each an array of { ch, open } cells.
 */
export function blanks(title, revealed = []) {
  const open = new Set(revealed);
  const chars = [...title];
  const out = [];
  let word = [];
  chars.forEach((ch, i) => {
    if (ch === ' ') { if (word.length) out.push(word); word = []; return; }
    const isSlot = /[\p{L}\p{N}]/u.test(ch);
    word.push({ ch: isSlot && !open.has(i) ? '' : ch, open: !isSlot || open.has(i), punct: !isSlot });
  });
  if (word.length) out.push(word);
  return out;
}

/** A reveal order for the letters: first letters of words come first, then a seeded shuffle. */
export function revealOrder(title, seed = 1) {
  const slots = letterSlots(title);
  const firsts = [];
  const rest = [];
  const chars = [...title];
  for (const i of slots) {
    const prev = chars[i - 1];
    if (i === 0 || prev === ' ' || prev === '-' || prev === ':') firsts.push(i); else rest.push(i);
  }
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  return [...firsts, ...rest];
}
