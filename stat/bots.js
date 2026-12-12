// Bot players for Stat Attack. A bot looks at its top card and judges each stat against the whole deck
// (a value that beats 90% of the deck is a strong pick, even if the number itself looks small).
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

/** The bot's move right now, or null. */
export function botAction(g, id) {
  if (g.phase !== 'pick' || g.chooser !== id || g.top[id] === undefined) return null;
  return { type: 'pick', stat: botStat(g.deck, g.top[id], g.level), round: g.round };
}

/** How long a bot "thinks" before picking, in ms. */
export const botDelay = () => 1400 + Math.floor(Math.random() * 1600);
