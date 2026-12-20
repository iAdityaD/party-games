// Shooting Pit rules. Pure functions, no browser imports, so the host page and the tests share them.
//
// The arena is a round pit of radius 1 (arena units), made of `levels` rings around a centre circle.
// Each volley:
//   pick  every player secretly picks a spot (within MOVE of where they stood) and a shooting angle.
//   fire  at the lock the cracked ring (if any) drops and anyone on it falls; then every player still
//         standing fires a straight laser. Lasers never bounce: each stops at the cage wall or at the
//         first player it touches. Anyone hit is out.
// After a volley the outer ring of what is left cracks, and drops at the end of the next pick.
// When only the centre circle is left, it holds for FINAL_VOLLEYS more volleys and then drops too:
// everyone still standing then shares the win. Last player standing wins.

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 8;
export const MIN_LEVELS = 3;
export const MAX_LEVELS = 7;
export const TIMES = [5, 8, 12];
export const BOT_LEVELS = ['easy', 'normal', 'hard'];
export const DEFAULTS = { levels: 5, time: 8, bots: 'normal', total: 4 };

export const PR = 0.075;      // player radius
export const MOVE = 0.5;      // furthest a player can move in one pick
export const CAGE = 1.06;     // radius of the cage wall, where lasers stop
export const FIRE_MS = 3600;  // how long the reveal and the lasers stay on screen
export const FINAL_VOLLEYS = 3;

const r2 = (x, y) => Math.hypot(x, y);
const round = (n) => Math.round(n * 1e4) / 1e4;

export function clampSettings(s = {}) {
  const levels = Math.max(MIN_LEVELS, Math.min(MAX_LEVELS, Math.round(+s.levels || DEFAULTS.levels)));
  const time = TIMES.includes(+s.time) ? +s.time : DEFAULTS.time;
  const bots = BOT_LEVELS.includes(s.bots) ? s.bots : DEFAULTS.bots;
  const total = Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, Math.round(+s.total || DEFAULTS.total)));
  return { levels, time, bots, total };
}

/** Radius of standing floor when `dropped` rings have fallen. */
export const floorR = (levels, dropped) => (levels - dropped) / levels;

/** The floor radius players stand on during this pick, and the one that will be left after the lock. */
export function floors(g) {
  const now = floorR(g.levels, g.dropped);
  const next = g.crack ? floorR(g.levels, g.dropped + 1) : now;
  return { now, next };
}

export function newGame(seats, settings, now = Date.now(), rnd = Math.random) {
  const st = clampSettings(settings);
  const n = seats.length;
  const start = rnd() * Math.PI * 2;
  const players = seats.map((s, i) => {
    const t = start + (i / n) * Math.PI * 2;
    const rad = 0.72;
    const x = round(Math.cos(t) * rad), y = round(Math.sin(t) * rad);
    return { id: s.id, name: s.name, bot: !!s.bot, x, y, a: round(t + Math.PI), alive: true, out: null, hits: 0 };
  });
  return {
    gid: Math.random().toString(36).slice(2, 9),
    levels: st.levels, time: st.time, botLevel: st.bots,
    players, volley: 1, dropped: 0, crack: false, finals: 0,
    phase: 'pick', phaseAt: now, ends: now + st.time * 1000, dur: st.time * 1000,
    picks: {}, locked: {}, last: null, log: [], winners: null,
  };
}

export const alive = (g) => g.players.filter((p) => p.alive);
export const player = (g, id) => g.players.find((p) => p.id === id);

/** Keep a picked spot inside the move range and on the floor that is standing now. */
export function clampSpot(g, p, x, y) {
  let dx = x - p.x, dy = y - p.y;
  const d = r2(dx, dy);
  if (d > MOVE) { dx *= MOVE / d; dy *= MOVE / d; }
  let nx = p.x + dx, ny = p.y + dy;
  const lim = floors(g).now - PR * 0.6;
  const r = r2(nx, ny);
  if (r > lim) { nx *= lim / r; ny *= lim / r; }
  return { x: round(nx), y: round(ny) };
}

const normAngle = (a) => { a = a % (Math.PI * 2); return a < 0 ? a + Math.PI * 2 : a; };

/** A player's action. Returns '' when it worked, or a reason it didn't. */
export function act(g, id, a, { now = Date.now() } = {}) {
  const p = player(g, id);
  if (!p || !p.alive) return 'not playing';
  if (g.phase !== 'pick') return 'not now';
  if (a.type === 'pick') {
    const x = +a.x, y = +a.y, ang = +a.a;
    if (![x, y, ang].every(Number.isFinite)) return 'bad pick';
    const cur = g.picks[id] || { x: p.x, y: p.y, a: p.a };
    const spot = a.move === false ? { x: cur.x, y: cur.y } : clampSpot(g, p, x, y);
    g.picks[id] = { ...spot, a: round(normAngle(ang)) };
    return '';
  }
  if (a.type === 'lock') {
    g.locked[id] = !!(a.on ?? true);
    if (!g.locked[id]) delete g.locked[id];
    if (alive(g).every((q) => g.locked[q.id])) g.ends = Math.min(g.ends, now + 400);
    return '';
  }
  return 'unknown';
}

/** Where a laser from (x, y) at angle a stops, and who it hits first (or null). */
export function trace(x, y, a, others) {
  const dx = Math.cos(a), dy = Math.sin(a);
  // distance to the cage wall along the ray (start is inside the cage)
  const b = x * dx + y * dy, c = x * x + y * y - CAGE * CAGE;
  let tEnd = -b + Math.sqrt(Math.max(0, b * b - c));
  let hit = null;
  for (const o of others) {
    const ox = o.x - x, oy = o.y - y;
    const t = ox * dx + oy * dy;           // along the ray
    if (t <= 0) continue;
    const perp = Math.abs(ox * dy - oy * dx);
    if (perp > PR) continue;
    const tIn = t - Math.sqrt(PR * PR - perp * perp); // where the beam meets the body
    if (tIn < tEnd) { tEnd = Math.max(0, tIn); hit = o.id; }
  }
  return { ex: round(x + dx * tEnd), ey: round(y + dy * tEnd), hit };
}

/**
 * The lock: drop the cracked ring, fire every laser, knock out who was hit.
 * picks: { id: {x, y, a} }. Players with no pick stay where they are and keep their angle.
 * Returns the volley's record: { volley, fell, shots: [{id, x, y, a, ex, ey, hit}], hits: [{by, id}] }.
 */
export function resolve(g, picks = g.picks) {
  const live = alive(g);
  for (const p of live) {
    const k = picks[p.id];
    if (k) { p.x = k.x; p.y = k.y; p.a = k.a; }
  }
  const rec = { volley: g.volley, fell: [], shots: [], hits: [], dropped: false };
  if (g.crack) {
    g.dropped += 1; g.crack = false; rec.dropped = true;
    const fr = floorR(g.levels, g.dropped);
    for (const p of live) if (r2(p.x, p.y) > fr) { p.alive = false; p.out = { volley: g.volley, how: 'fell' }; rec.fell.push(p.id); }
  } else if (g.dropped >= g.levels - 1 && g.finals >= FINAL_VOLLEYS) {
    // the centre circle finally goes: everyone still on it falls together
    g.dropped = g.levels; rec.dropped = true;
    for (const p of live) { p.alive = false; p.out = { volley: g.volley, how: 'fell' }; rec.fell.push(p.id); }
  }
  const shooters = live.filter((p) => p.alive);
  for (const p of shooters) {
    const t = trace(p.x, p.y, p.a, shooters.filter((o) => o.id !== p.id));
    rec.shots.push({ id: p.id, x: p.x, y: p.y, a: p.a, ex: t.ex, ey: t.ey, hit: t.hit });
  }
  for (const s of rec.shots) {
    if (!s.hit) continue;
    const by = player(g, s.id), q = player(g, s.hit);
    by.hits += 1;
    rec.hits.push({ by: s.id, id: s.hit });
    if (q.alive) { q.alive = false; q.out = { volley: g.volley, how: 'hit', by: s.id }; }
  }
  return rec;
}

/** Host clock: ends the pick at its deadline, moves on after the lasers. Returns true when something changed. */
export function tick(g, { now = Date.now(), autoPick } = {}) {
  if (g.phase === 'pick' && now >= g.ends) {
    if (autoPick) for (const p of alive(g)) if (!g.picks[p.id]) { const k = autoPick(p); if (k) act(g, p.id, { type: 'pick', ...k }, { now }); }
    const rec = resolve(g);
    g.last = rec; g.log.push(rec);
    g.picks = {}; g.locked = {};
    g.phase = 'fire'; g.phaseAt = now; g.ends = now + FIRE_MS; g.dur = FIRE_MS;
    return true;
  }
  if (g.phase === 'fire' && now >= g.ends) {
    const left = alive(g);
    if (left.length <= 1) return finish(g, now);
    g.volley += 1;
    if (g.dropped >= g.levels - 1) g.finals += 1;
    else g.crack = true;
    g.phase = 'pick'; g.phaseAt = now; g.ends = now + g.time * 1000; g.dur = g.time * 1000;
    return true;
  }
  return false;
}

function finish(g, now) {
  const left = alive(g);
  // Last one standing wins. If the last players all went out together, they share the win.
  g.winners = left.length ? left.map((p) => p.id) : g.players.filter((p) => p.out?.volley === g.last.volley).map((p) => p.id);
  g.phase = 'over'; g.phaseAt = now; g.ends = now; g.dur = 1;
  return true;
}

/** Final order: winners first, then whoever lasted longest. */
export function standings(g) {
  const rows = g.players.map((p) => ({
    id: p.id, name: p.name, bot: p.bot, hits: p.hits,
    win: (g.winners || []).includes(p.id),
    out: p.out, lasted: p.alive ? Infinity : p.out?.volley || 0,
  }));
  rows.sort((a, b) => (b.win - a.win) || (b.lasted - a.lasted) || (b.hits - a.hits));
  let place = 0, prev = null;
  rows.forEach((r, i) => { const key = r.win ? 'w' : r.lasted; if (key !== prev) place = i + 1; prev = key; r.place = place; });
  return rows;
}
