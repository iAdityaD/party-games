// Draws a fresh emoji clue for a movie from the catalog. Pure functions.
//
// A movie holds n (emojis that spell its title) and s: [emoji, word, weight, place in
// the plot] for its most telling plot words. Every draw is random, so the same movie
// looks different next time.

export const FIRST = 4; // emojis shown at the start of a story clue
export const EXTRA = 3; // emojis that join later in the round

/** @returns {{ k: 'title'|'story', e: string[], x: string[], why: [string, string][] } | null} */
export function drawClue(movie, style = 'mix', rnd = Math.random) {
  const canTitle = !!movie.n, canStory = !!movie.s;
  const title = style === 'title' ? canTitle : style === 'story' ? false : canTitle && (!canStory || rnd() < 0.4);
  if (title) return { k: 'title', e: [...movie.n], x: [], why: [] };
  if (!canStory || style === 'title') return null;
  const left = movie.s.map((x) => [...x]);
  const got = [left.shift()]; // the most telling emoji is always in
  while (left.length && got.length < FIRST + EXTRA) {
    let r = rnd() * left.reduce((n, x) => n + x[2] ** 2, 0);
    let i = 0;
    while (i < left.length - 1 && (r -= left[i][2] ** 2) > 0) i++;
    got.push(left.splice(i, 1)[0]);
  }
  // Telling words are likelier to be drawn early, so the opening emojis are a fair clue.
  const first = got.slice(0, FIRST).sort((a, b) => a[3] - b[3]); // in plot order
  const later = got.slice(FIRST);
  return { k: 'story', e: first.map((x) => x[0]), x: later.map((x) => x[0]), why: [...first, ...later].map((x) => [x[0], x[1]]) };
}
