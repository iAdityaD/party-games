// Board drawing for Snakes and Ladders: a static SVG (1000 x 1000 units).
// Tokens and effects live in HTML layers above it (see app.js).

import { cellXY, snakePath } from './engine.js';

const PALETTE = ['#ffe08a', '#ffb4a2', '#a7e3c4', '#a9d6ff'];
const SNAKE_COLORS = ['#2e9e4f', '#7b3fc4', '#d1495b', '#1f7bb8'];
const f = (n) => n.toFixed(1);
const line = (pts) => 'M' + pts.map((p) => f(p[0]) + ' ' + f(p[1])).join(' L');

export const snakeColor = (i) => SNAKE_COLORS[i % SNAKE_COLORS.length];

/** Two rails a little apart, and rungs between them, from foot A to top B. */
function ladderSvg(board, a, b) {
  const A = cellXY(board, a), B = cellXY(board, b);
  const dx = B.x - A.x, dy = B.y - A.y, l = Math.hypot(dx, dy), nx = (-dy / l) * 16, ny = (dx / l) * 16;
  let s = `<g class="ladder">`;
  s += `<line x1="${f(A.x + nx)}" y1="${f(A.y + ny)}" x2="${f(B.x + nx)}" y2="${f(B.y + ny)}" stroke="#000" stroke-opacity=".22" stroke-width="10" stroke-linecap="round" transform="translate(3 4)"/>`;
  s += `<line x1="${f(A.x - nx)}" y1="${f(A.y - ny)}" x2="${f(B.x - nx)}" y2="${f(B.y - ny)}" stroke="#000" stroke-opacity=".22" stroke-width="10" stroke-linecap="round" transform="translate(3 4)"/>`;
  for (let t = 24; t < l - 10; t += 34) {
    const x = A.x + (dx * t) / l, y = A.y + (dy * t) / l;
    s += `<line x1="${f(x + nx)}" y1="${f(y + ny)}" x2="${f(x - nx)}" y2="${f(y - ny)}" stroke="#a8692c" stroke-width="6" stroke-linecap="round"/>`;
  }
  s += `<line x1="${f(A.x + nx)}" y1="${f(A.y + ny)}" x2="${f(B.x + nx)}" y2="${f(B.y + ny)}" stroke="#7a4a1f" stroke-width="8" stroke-linecap="round"/>`;
  s += `<line x1="${f(A.x - nx)}" y1="${f(A.y - ny)}" x2="${f(B.x - nx)}" y2="${f(B.y - ny)}" stroke="#7a4a1f" stroke-width="8" stroke-linecap="round"/>`;
  return s + '</g>';
}

function snakeSvg(board, h, t, i) {
  const pts = snakePath(board, h, t);
  const H = cellXY(board, h);
  const col = snakeColor(i);
  const d = line(pts);
  // a little forked tongue pointing away from the body
  const [x1, y1] = pts[0], [x2, y2] = pts[3];
  const ang = Math.atan2(y1 - y2, x1 - x2);
  const tx = H.x + Math.cos(ang) * 30, ty = H.y + Math.sin(ang) * 30;
  return `<g class="snake">
    <path d="${d}" fill="none" stroke="#000" stroke-opacity=".25" stroke-width="24" stroke-linecap="round" transform="translate(3 4)"/>
    <path d="${d}" fill="none" stroke="${col}" stroke-width="20" stroke-linecap="round"/>
    <path d="${d}" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="4" stroke-dasharray="6 12"/>
    <path d="M${f(H.x)} ${f(H.y)} L${f(tx)} ${f(ty)}" stroke="#e0263f" stroke-width="4" stroke-linecap="round" transform="rotate(${f(-12)} ${f(tx)} ${f(ty)})"/>
    <circle cx="${f(H.x)}" cy="${f(H.y)}" r="21" fill="${col}" stroke="#0003" stroke-width="2"/>
    <circle cx="${f(H.x - 7)}" cy="${f(H.y - 5)}" r="5" fill="#fff"/><circle cx="${f(H.x + 7)}" cy="${f(H.y - 5)}" r="5" fill="#fff"/>
    <circle cx="${f(H.x - 7)}" cy="${f(H.y - 5)}" r="2.4" fill="#000"/><circle cx="${f(H.x + 7)}" cy="${f(H.y - 5)}" r="2.4" fill="#000"/>
  </g>`;
}

const label = (x, y, t, size = 22) => `<text x="${f(x)}" y="${f(y)}" text-anchor="middle" dominant-baseline="middle" class="blabel" font-size="${size}" fill="#fff" stroke="rgba(0,0,0,.65)" stroke-width="5" paint-order="stroke">${t}</text>`;

export function boardSvg(board) {
  let s = `<svg class="board" viewBox="0 0 1000 1000" role="img" aria-label="${board.name} board, squares 1 to ${board.size}, with ${board.ladders.length} ladders and ${board.snakes.length} snakes">`;
  s += `<rect width="1000" height="1000" rx="18" fill="#fff"/>`;
  for (let n = 1; n <= board.size; n++) {
    const c = cellXY(board, n);
    const fill = n === board.size ? '#ffd23f' : PALETTE[(c.row + c.col) % PALETTE.length];
    s += `<rect x="${f(c.x - c.w / 2)}" y="${f(c.y - c.h / 2)}" width="${f(c.w)}" height="${f(c.h)}" fill="${fill}" stroke="#fff" stroke-width="3"/>`;
    s += `<text class="num" x="${f(c.x - c.w / 2 + 9)}" y="${f(c.y - c.h / 2 + 26)}" font-size="22" fill="#3a2a20">${n}</text>`;
  }
  for (const [a, b] of board.ladders) s += ladderSvg(board, a, b);
  board.snakes.forEach(([h, t], i) => { s += snakeSvg(board, h, t, i); });
  const W = cellXY(board, board.size), O = cellXY(board, 1);
  s += label(W.x, W.y + 22, '🏆 Finish') + label(O.x, O.y + 26, 'Start');
  return s + '</svg>';
}

/** A classic game pawn in a player's color. */
export function pawnSvg(color) {
  return `<ellipse cx="20" cy="44" rx="13" ry="3.6" fill="#000" opacity=".32"/>
    <path d="M9 43 Q8 36 13 34 L15 26 Q10 23 12 18 Q14 14 20 14 Q26 14 28 18 Q30 23 25 26 L27 34 Q32 36 31 43 Z" fill="${color}" stroke="#0007" stroke-width="1.6"/>
    <circle cx="20" cy="9.5" r="7.5" fill="${color}" stroke="#0007" stroke-width="1.6"/>
    <ellipse cx="17" cy="7" rx="2.6" ry="2" fill="#fff" opacity=".6"/>
    <path d="M14 30 Q20 32 26 30" stroke="#fff" stroke-opacity=".45" stroke-width="1.6" fill="none"/>`;
}
