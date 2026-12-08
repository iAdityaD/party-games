// Drawing surface. Every change is an "op" so it can be sent over the network
// and replayed in the same order on every screen.
//   { k:'l', s, c, w, p:[x0,y0,x1,y1,...] }  line chunk of stroke s
//   { k:'f', s, c, x, y }                     bucket fill
//   { k:'u' }                                 undo last stroke
//   { k:'x' }                                 clear
export const W = 800;
export const H = 600;
export const PAPER = '#ffffff';

export function reduceOps(ops, op) {
  if (op.k === 'x') return [];
  if (op.k === 'u') {
    if (!ops.length) return ops;
    const last = ops[ops.length - 1].s;
    return ops.filter((o) => o.s !== last);
  }
  ops.push(op);
  return ops;
}

export function validOp(op) {
  if (!op || typeof op !== 'object') return false;
  if (op.k === 'u' || op.k === 'x') return true;
  if (typeof op.c !== 'string' || !/^#[0-9a-f]{6}$/i.test(op.c)) return false;
  if (op.k === 'f') return Number.isFinite(op.x) && Number.isFinite(op.y);
  if (op.k === 'l') return Array.isArray(op.p) && op.p.length >= 2 && op.p.length <= 2000 && op.p.every(Number.isFinite) && op.w > 0 && op.w <= 80;
  return false;
}

const hexToRgb = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

export class Board {
  constructor(canvas, onOp) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.onOp = onOp || (() => {});
    this.ops = [];
    this.enabled = false;
    this.tool = 'pen';
    this.color = '#22223b';
    this.size = 8;
    this.stroke = null;
    this.sidBase = Math.random().toString(36).slice(2, 6);
    this.sidN = 0;
    this.clear();
    this._bind();
  }

  clear() { const c = this.ctx; c.fillStyle = PAPER; c.fillRect(0, 0, W, H); }

  load(ops) { this.ops = ops.slice(); this.redraw(); }
  redraw() { this.clear(); for (const op of this.ops) this._draw(op); }

  apply(op) {
    if (op.k === 'x') { this.ops = []; this.clear(); return; }
    if (op.k === 'u') { this.ops = reduceOps(this.ops, op); this.redraw(); return; }
    this.ops.push(op);
    this._draw(op);
  }

  // Local actions (drawer only). Each is applied here and then sent.
  emitLocal(op) { this.apply(op); this.onOp(op); }
  undo() { this._endStroke(); this.emitLocal({ k: 'u' }); }
  wipe() { this._endStroke(); this.emitLocal({ k: 'x' }); }

  _draw(op) {
    const c = this.ctx;
    if (op.k === 'l') {
      const p = op.p;
      c.strokeStyle = op.c; c.fillStyle = op.c; c.lineWidth = op.w; c.lineCap = 'round'; c.lineJoin = 'round';
      if (p.length === 2) { c.beginPath(); c.arc(p[0], p[1], op.w / 2, 0, Math.PI * 2); c.fill(); return; }
      c.beginPath(); c.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) c.lineTo(p[i], p[i + 1]);
      c.stroke();
    } else if (op.k === 'f') this._fill(op.x | 0, op.y | 0, op.c);
  }

  _fill(x, y, hex) {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const img = this.ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const [r, g, b] = hexToRgb(hex);
    const i0 = (y * W + x) * 4;
    const tr = d[i0], tg = d[i0 + 1], tb = d[i0 + 2];
    if (Math.abs(tr - r) + Math.abs(tg - g) + Math.abs(tb - b) < 10) return;
    const TOL = 60;
    const seen = new Uint8Array(W * H);
    const match = (i) => Math.abs(d[i] - tr) + Math.abs(d[i + 1] - tg) + Math.abs(d[i + 2] - tb) <= TOL;
    const stack = [x, y];
    while (stack.length) {
      const sy = stack.pop(); let sx = stack.pop();
      let pi = sy * W + sx;
      while (sx > 0 && !seen[pi - 1] && match((pi - 1) * 4)) { sx--; pi--; }
      let up = false, down = false;
      for (; sx < W; sx++, pi++) {
        if (seen[pi] || !match(pi * 4)) break;
        seen[pi] = 1;
        const i = pi * 4; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
        if (sy > 0) { const u = pi - W; const m = !seen[u] && match(u * 4); if (m && !up) { stack.push(sx, sy - 1); } up = m; }
        if (sy < H - 1) { const v = pi + W; const m = !seen[v] && match(v * 4); if (m && !down) { stack.push(sx, sy + 1); } down = m; }
      }
    }
    // Grow the fill one pixel into anti-aliased edges so no halo is left.
    for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
      const pi = yy * W + xx; if (seen[pi]) continue;
      if ((xx > 0 && seen[pi - 1] === 1) || (xx < W - 1 && seen[pi + 1] === 1) || (yy > 0 && seen[pi - W] === 1) || (yy < H - 1 && seen[pi + W] === 1)) {
        const i = pi * 4;
        if (Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) > 0) { seen[pi] = 2; d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255; }
      }
    }
    this.ctx.putImageData(img, 0, 0);
  }

  _pos(e) {
    const r = this.cv.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / r.width) * W * 10) / 10, Math.round(((e.clientY - r.top) / r.height) * H * 10) / 10];
  }

  _bind() {
    const cv = this.cv;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.enabled || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      const [x, y] = this._pos(e);
      const s = `${this.sidBase}${++this.sidN}`;
      if (this.tool === 'fill') { this.emitLocal({ k: 'f', s, c: this.color, x: Math.round(x), y: Math.round(y) }); return; }
      const c = this.tool === 'eraser' ? PAPER : this.color;
      this.stroke = { s, c, w: this.size, pend: [x, y], moved: false, last: [x, y] };
      const ctx = this.ctx; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, this.size / 2, 0, Math.PI * 2); ctx.fill();
      this._flushT = setInterval(() => this._flush(), 50);
    });
    const move = (e) => {
      const st = this.stroke; if (!st) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      const ctx = this.ctx;
      ctx.strokeStyle = st.c; ctx.lineWidth = st.w; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const ev of (evs.length ? evs : [e])) {
        const [x, y] = this._pos(ev);
        if (Math.abs(x - st.last[0]) + Math.abs(y - st.last[1]) < 1.2) continue;
        ctx.beginPath(); ctx.moveTo(st.last[0], st.last[1]); ctx.lineTo(x, y); ctx.stroke();
        st.pend.push(x, y); st.last = [x, y]; st.moved = true;
      }
    };
    cv.addEventListener('pointermove', move);
    const up = () => this._endStroke();
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('lostpointercapture', up);
  }

  _flush(final) {
    const st = this.stroke; if (!st) return;
    if (st.pend.length >= 4 || (final && !st.sent)) {
      const op = { k: 'l', s: st.s, c: st.c, w: st.w, p: st.pend };
      this.ops.push(op); // already painted locally
      this.onOp(op);
      st.sent = true;
      st.pend = [st.last[0], st.last[1]];
    }
  }

  _endStroke() {
    if (!this.stroke) return;
    clearInterval(this._flushT);
    this._flush(true);
    this.stroke = null;
  }
}
