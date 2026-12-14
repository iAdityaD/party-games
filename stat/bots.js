// Bot players for Stat Attack. A bot looks at its top card and judges each stat against the whole deck
// (a value that beats 90% of the deck is a strong pick, even if the number itself looks small, and on a
// stat like Rank the smallest number is the strong one).
import { percentiles, statOrder } from './engine.js';

/** Which stat a bot picks for this card. level: 'easy' | 'normal' | 'hard'. rnd is injectable for tests. */
export function botStat(deck, idx, level = 'normal', rnd = Math.random) {
  const order = statOrder(deck, idx);
  if (level === 'hard') return order[0];
  if (level === 'normal') return rnd() < 0.85 ? order[0] : order[1];
  // easy: any stat, but stronger stats are more likely
  const p = percentiles(deck)[idx];
  const w = p.map((x) => 0.15 + x * x);
  let r = rnd() * w.reduce((a, b) => a + b, 0);
  for (let s = 0; s < w.length; s++) { r -= w[s]; if (r <= 0) return s; }
  return order[0];
}

/**
 * Should a bot spend its one Ulta on this card? Ulta flips the call, so the card's weakest stat becomes its
 * strongest. A bot only flips when that clearly beats its best normal pick: a weak card with one very weak stat.
 * Returns the stat to flip, or null.
 */
export function botUlta(deck, idx, level = 'normal', rnd = Math.random) {
  const p = percentiles(deck)[idx];
  const order = statOrder(deck, idx);
  const worst = order[order.length - 1];
  const gain = (1 - p[worst]) - p[order[0]];
  const need = { hard: [0.25, 0.8, 1], normal: [0.35, 0.82, 0.8], easy: [0.45, 0.85, 0.5] }[level] || [0.35, 0.82, 0.8];
  if (gain >= need[0] && 1 - p[worst] >= need[1] && rnd() < need[2]) return worst;
  return null;
}

/** The bot's move right now, or null. */
export function botAction(g, id, rnd = Math.random) {
  if (g.phase !== 'pick' || g.chooser !== id || g.top[id] === undefined) return null;
  if (!g.ulta?.[id]) {
    const s = botUlta(g.deck, g.top[id], g.level, rnd);
    if (s !== null) return { type: 'pick', stat: s, ulta: true, round: g.round };
  }
  return { type: 'pick', stat: botStat(g.deck, g.top[id], g.level, rnd), round: g.round };
}

/** How long a bot "thinks" before picking, in ms. */
export const botDelay = () => 1400 + Math.floor(Math.random() * 1600);
