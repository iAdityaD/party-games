// Shooting Pit bots. A bot only knows what any player knows: where everyone stood at the last reveal.
import { alive, floors, clampSpot, PR, MOVE } from './engine.js';

const NOISE = { easy: 0.45, normal: 0.16, hard: 0.07 };

/** Where a rival is likely to stand next: pulled inward when the ring under them is about to drop. */
function guessSpot(g, q, level, rnd) {
  const { next } = floors(g);
  let x = q.x, y = q.y;
  const r = Math.hypot(x, y);
  const safe = next - PR * 2;
  if (level !== 'easy' && r > safe && r > 0) { const k = Math.max(0, safe - 0.05) / r; x *= k; y *= k; }
  if (level === 'hard') { x += (rnd() - 0.5) * 0.12; y += (rnd() - 0.5) * 0.12; }
  return { x, y };
}

/** A bot's pick for this volley: { x, y, a }. */
export function botPick(g, id, rnd = Math.random, level = g.botLevel || 'normal') {
  const me = g.players.find((p) => p.id === id);
  if (!me || !me.alive) return null;
  const { next } = floors(g);
  // Spot: somewhere safe inside the floor that will be left, within reach.
  const safe = Math.max(0.02, next - PR * 1.6);
  let best = null;
  const rivals = alive(g).filter((p) => p.id !== id);
  for (let i = 0; i < (level === 'hard' ? 14 : 6); i++) {
    const t = rnd() * Math.PI * 2, d = rnd() * MOVE;
    let x = me.x + Math.cos(t) * d, y = me.y + Math.sin(t) * d;
    const r = Math.hypot(x, y);
    if (r > safe) { x *= safe / r; y *= safe / r; }
    const s = clampSpot(g, me, x, y);
    if (Math.hypot(s.x, s.y) > next) continue; // out of reach of the safe floor
    // Hard bots prefer spots away from where rivals stood (fewer lines through them).
    const score = level === 'easy' ? rnd() : Math.min(9, ...rivals.map((q) => Math.hypot(q.x - s.x, q.y - s.y))) + rnd() * 0.15;
    if (!best || score > best.score) best = { ...s, score };
  }
  if (!best) { const s = clampSpot(g, me, 0, 0); best = { ...s }; }
  // Angle: at where a rival will probably be.
  let a = rnd() * Math.PI * 2;
  if (rivals.length) {
    const q = rivals[Math.floor(rnd() * rivals.length)];
    const t = guessSpot(g, q, level, rnd);
    a = Math.atan2(t.y - best.y, t.x - best.x) + (rnd() - 0.5) * 2 * NOISE[level];
  }
  return { x: best.x, y: best.y, a };
}

/** How long a bot "thinks" before it picks, in ms. */
export const botDelay = (g, rnd = Math.random) => 600 + rnd() * Math.min(4000, g.time * 1000 * 0.6);
