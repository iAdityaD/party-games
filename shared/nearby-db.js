// A tiny stand-in for the Firebase Realtime Database, for offline parties.
//
// The party code (fire.js) talks to Firebase through a handful of calls: ref,
// get, set, update, push, remove, onValue, onChildAdded, onDisconnect,
// runTransaction and serverTimestamp. This file offers the same calls, so the
// party room and every game work offline without changing.
//
// The phone that starts the party (the hub) keeps the whole party in memory
// (and in localStorage, so it survives moving between pages). Every other
// phone connects to the hub over the radio (nearby.js) and reads and writes
// through it. The hub checks each write the way database.rules.json would:
// only players the admin let in can read the party, only the admin changes
// the game, and nobody reads another player's hand.
//
// The hub is not the same as the party's admin: the admin can hand over with
// Make host as usual, but the party ends if the hub phone leaves.

import * as R from './nearby.js';

const HUB_KEY = 'pg_nb_hub';
const SESSION_KEY = 'pg_nb';
const UID_KEY = 'pg_nuid';
const SV = { '.sv': 'timestamp' };
const WAIT_MS = 15000;

// ---------- who we are, and which party ----------

/** This device's id in offline parties (like Firebase's anonymous uid). */
export function myUid() {
  let u = localStorage.getItem(UID_KEY);
  if (!u) {
    const b = crypto.getRandomValues(new Uint8Array(12));
    u = 'n' + Array.from(b, (x) => x.toString(36).padStart(2, '0')).join('').slice(0, 20);
    localStorage.setItem(UID_KEY, u);
  }
  return u;
}

/** The offline party this tab is in: { code, hub: true } or { code, hub: false, ep, name }. */
export function session() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
export function setSession(s) {
  try { if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s)); else sessionStorage.removeItem(SESSION_KEY); } catch {}
  current = null;
}
/** Forget the hub's saved party (when it ends). */
export function dropHub() { try { localStorage.removeItem(HUB_KEY); } catch {} }
/** The party this phone hosts, if it is saved: its code. */
export function savedHubCode() {
  try { return JSON.parse(localStorage.getItem(HUB_KEY))?.code || null; } catch { return null; }
}

// ---------- tree helpers ----------

const split = (p) => String(p || '').split('/').filter(Boolean);
const clone = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));

function getAt(tree, parts) {
  let n = tree;
  for (const k of parts) {
    if (n === null || typeof n !== 'object') return null;
    n = n[k];
    if (n === undefined) return null;
  }
  return n === undefined ? null : n;
}

/** Firebase drops empty objects and nulls: do the same so reads match. */
function prune(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    const p = prune(x);
    if (p !== null) out[k] = p;
  }
  return Object.keys(out).length ? out : null;
}

function resolveSV(v, now) {
  if (v && typeof v === 'object') {
    if (v['.sv'] === 'timestamp') return now;
    if (Array.isArray(v)) return v.map((x) => resolveSV(x, now));
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = resolveSV(x, now);
    return out;
  }
  return v;
}

/** Set one path in the tree (null deletes it, and empty parents go too). */
function setAt(root, parts, value) {
  if (!parts.length) return prune(value) || {};
  const stack = [];
  let n = root;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!n[k] || typeof n[k] !== 'object') {
      if (value === null) return root;
      n[k] = {};
    }
    stack.push([n, k]);
    n = n[k];
  }
  const last = parts[parts.length - 1];
  const v = prune(value);
  if (v === null) delete n[last]; else n[last] = v;
  for (let i = stack.length - 1; i >= 0; i--) {
    const [p, k] = stack[i];
    if (p[k] && typeof p[k] === 'object' && !Object.keys(p[k]).length) delete p[k];
  }
  return root;
}

/** Turn update(path, {a/b: x, c: y}) into plain [path, value] writes. */
function expand(path, obj) {
  return Object.entries(obj || {}).map(([k, v]) => [[...split(path), ...split(k)].join('/'), v]);
}

const PUSH_CHARS = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
let lastPush = 0;
let pushRand = [];
/** Keys that sort by time, like Firebase push ids. */
function pushId(now) {
  const dup = now === lastPush;
  lastPush = now;
  let t = '';
  for (let i = 0, n = now; i < 8; i++) { t = PUSH_CHARS[n % 64] + t; n = Math.floor(n / 64); }
  if (!dup) pushRand = Array.from(crypto.getRandomValues(new Uint8Array(12)), (x) => x % 64);
  else {
    let i = 11;
    while (i >= 0 && pushRand[i] === 63) { pushRand[i] = 0; i--; }
    if (i >= 0) pushRand[i]++;
  }
  return t + pushRand.map((x) => PUSH_CHARS[x]).join('');
}

// ---------- access rules (the hub checks every other phone's reads and writes) ----------

function rules(tree, code, uid) {
  const room = getAt(tree, ['rooms', code]) || {};
  const members = room.members || {};
  const isMember = !!members[uid];
  const isHost = room.meta?.host === uid;
  const rel = (parts) => (parts[0] === 'rooms' && parts[1] === code ? parts.slice(2) : null);
  return {
    read(parts) {
      const r = rel(parts);
      if (!r) return parts[0] === 'cards'; // shared game data
      const [a, b] = r;
      if (!a) return isHost;
      if (a === 'key') return false;
      if (a === 'meta') return true;
      if (a === 'members' && b === uid) return true;
      if (a === 'requests' && b === uid) return true;
      if (a === 'requests') return isHost;
      if (a === 'views' || a === 'mail') return (b === uid && isMember) || isHost;
      if (a === 'inbox' || a === 'state') return isHost;
      return isMember;
    },
    write(parts, value) {
      if (parts[0] === 'roomIndex') return true; // ignored offline
      const r = rel(parts);
      if (!r) return false;
      const [a, b, c] = r;
      if (!a) return false;
      if (isHost) return a !== 'key';
      if (a === 'requests' && b === uid) return c !== 'ok' && !(value && typeof value === 'object' && 'ok' in value);
      if (a === 'members' && b === uid) return isMember && (value === null || !c || ['online', 'seen', 'name'].includes(c) || typeof value === 'object');
      if (a === 'inbox') return isMember;
      if (a === 'mail' && b === uid) return value === null;
      return false;
    },
    /** A player may take over as admin only when the admin is really gone (as the online rules say). */
    claim(cur, next, now) {
      if (!isMember || !next || next.host !== uid) return false;
      const hm = members[cur?.host];
      const gone = !hm || (hm.online === false && now - (hm.seen || 0) > 12000) || (typeof cur?.beat === 'number' && now - cur.beat > 30000);
      return gone;
    },
  };
}

// ---------- the hub: holds the party ----------

class Hub {
  constructor(code) {
    this.code = code;
    this.uid = myUid();
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(HUB_KEY)); } catch {}
    this.tree = saved && saved.code === code ? saved.tree || {} : {};
    // Other phones: endpoint -> { uid, ps, subs: {sid: path}, od: [[path, value]] }
    this.remote = saved && saved.code === code ? saved.remote || {} : {};
    this.sent = new Map(); // `${ep}:${sid}` -> last JSON sent
    this.local = new Map(); // id -> { parts, cb, last }
    this.nextId = 1;
    this.conn = { up: true };
    this._dirty = false;
    this._saveT = 0;
    window.addEventListener('pagehide', () => this._save(true));
    R.on((e) => this._radio(e));
    const name = (() => { try { return localStorage.getItem('pg_name') || 'Host'; } catch { return 'Host'; } })();
    R.advertise(code, name).catch((e) => console.warn('[nearby] advertise', e));
  }

  now() { return Date.now(); }

  _save(now) {
    clearTimeout(this._saveT);
    const run = () => {
      try { localStorage.setItem(HUB_KEY, JSON.stringify({ code: this.code, tree: this.tree, remote: this.remote })); } catch (e) { console.warn('[nearby] save', e); }
    };
    if (now) run(); else this._saveT = setTimeout(run, 250);
  }

  read(parts) { return clone(getAt(this.tree, parts)); }

  /** Apply writes [[path, value]] at once. */
  apply(writes) {
    const now = this.now();
    for (const [path, value] of writes) this.tree = setAt(this.tree, split(path), resolveSV(clone(value), now));
    this._changed();
  }

  _changed() {
    this._save();
    if (this._flushQ) return;
    this._flushQ = true;
    setTimeout(() => { this._flushQ = false; this._flush(); }, 0);
  }

  _flush() {
    for (const l of this.local.values()) {
      const v = getAt(this.tree, l.parts);
      const s = JSON.stringify(v);
      if (s === l.last) continue;
      l.last = s;
      try { l.cb(clone(v)); } catch (e) { console.warn('[nearby] listener', e); }
    }
    for (const [ep, r] of Object.entries(this.remote)) {
      const ru = rules(this.tree, this.code, r.uid);
      for (const [sid, path] of Object.entries(r.subs || {})) {
        const parts = split(path);
        const k = `${ep}:${sid}`;
        if (!ru.read(parts)) {
          delete r.subs[sid];
          this.sent.delete(k);
          R.send(ep, { t: 'everr', sid, ps: r.ps });
          continue;
        }
        const v = getAt(this.tree, parts);
        const s = JSON.stringify(v);
        if (this.sent.get(k) === s) continue;
        this.sent.set(k, s);
        R.send(ep, { t: 'ev', sid, ps: r.ps, v });
      }
    }
  }

  listen(path, cb) {
    const id = this.nextId++;
    const parts = split(path);
    const v = getAt(this.tree, parts);
    this.local.set(id, { parts, cb, last: JSON.stringify(v) });
    setTimeout(() => { if (this.local.has(id)) cb(clone(v)); }, 0);
    return () => this.local.delete(id);
  }

  cas(path, expect, value) {
    const cur = getAt(this.tree, split(path));
    if (JSON.stringify(cur) !== expect) return false;
    this.apply([[path, value]]);
    return true;
  }

  kick() {}

  // ----- other phones -----

  _radio(e) {
    if (e.type === 'disconnected') {
      const r = this.remote[e.id];
      if (!r) return;
      delete this.remote[e.id];
      for (const k of [...this.sent.keys()]) if (k.startsWith(e.id + ':')) this.sent.delete(k);
      if (r.od?.length) this.apply(r.od); else this._save();
      return;
    }
    if (e.type !== 'msg' || !e.msg) return;
    const m = e.msg;
    const ep = e.id;
    if (m.t === 'hello') {
      const old = this.remote[ep];
      // A new page on that phone: what the old page left behind goes, as if it disconnected.
      if (old && old.od?.length && old.ps !== m.ps) this.apply(old.od);
      for (const k of [...this.sent.keys()]) if (k.startsWith(ep + ':')) this.sent.delete(k);
      this.remote[ep] = { uid: String(m.uid || '').slice(0, 40), ps: m.ps, subs: {}, od: [] };
      this._save();
      R.send(ep, { t: 'welcome', ps: m.ps, now: this.now(), code: this.code });
      return;
    }
    const r = this.remote[ep];
    if (!r || m.ps !== r.ps) { R.send(ep, { t: 'who', ps: m.ps }); return; }
    const ru = rules(this.tree, this.code, r.uid);
    const ack = (err, extra) => R.send(ep, { t: 'ack', id: m.id, ps: r.ps, err: err || null, ...extra });
    switch (m.t) {
      case 'get': {
        const parts = split(m.path);
        if (!ru.read(parts)) return ack('PERMISSION_DENIED');
        return ack(null, { v: getAt(this.tree, parts) });
      }
      case 'w': {
        const writes = Array.isArray(m.w) ? m.w : [];
        for (const [path, value] of writes) if (!ru.write(split(path), value)) return ack('PERMISSION_DENIED');
        this.apply(writes.filter(([p]) => split(p)[0] !== 'roomIndex'));
        return ack(null);
      }
      case 'cas': {
        const parts = split(m.path);
        const cur = getAt(this.tree, parts);
        if (JSON.stringify(cur) !== m.expect) return ack(null, { ok: false, v: cur });
        const isMeta = parts.length === 3 && parts[0] === 'rooms' && parts[1] === this.code && parts[2] === 'meta';
        if (!ru.write(parts, m.v) && !(isMeta && ru.claim(cur, m.v, this.now()))) return ack('PERMISSION_DENIED');
        this.apply([[m.path, m.v]]);
        return ack(null, { ok: true });
      }
      case 'sub': {
        const parts = split(m.path);
        if (!ru.read(parts)) { R.send(ep, { t: 'everr', sid: m.sid, ps: r.ps }); return; }
        r.subs[m.sid] = parts.join('/');
        this.sent.delete(`${ep}:${m.sid}`);
        this._changed();
        return;
      }
      case 'unsub':
        delete r.subs[m.sid];
        this.sent.delete(`${ep}:${m.sid}`);
        return;
      case 'od': {
        // Writes to make when this phone drops off (like Firebase's onDisconnect).
        const path = split(m.path).join('/');
        r.od = (r.od || []).filter(([p]) => p !== path && !p.startsWith(path + '/'));
        if (m.op !== 'cancel') {
          const writes = m.op === 'remove' ? [[path, null]] : expand(path, m.v);
          for (const [p, v] of writes) if (!ru.write(split(p), v)) return ack('PERMISSION_DENIED');
          r.od.push(...writes);
        }
        this._save();
        return ack(null);
      }
      default:
    }
  }
}

// ---------- a player's phone: talks to the hub ----------

class Client {
  constructor(sess) {
    this.code = sess.code;
    this.ep = sess.ep || null;
    this.name = sess.name || '';
    this.uid = myUid();
    this.ps = Math.random().toString(36).slice(2, 10); // this page
    this.conn = { up: false };
    this.offset = 0;
    this.pending = new Map(); // id -> { msg, resolve, reject }
    this.subs = new Map(); // sid -> { path, cb, err, last }
    this.nextId = 1;
    this.upWaiters = [];
    this.onUp = null; // set by the router: tells fire.js the link changed
    R.on((e) => this._radio(e));
    this._dial();
  }

  now() { return Date.now() + this.offset; }

  async _dial() {
    if (this._dialing) return;
    this._dialing = true;
    try {
      const st = await R.status().catch(() => ({ connected: [] }));
      if (this.ep && (st.connected || []).includes(this.ep)) { this._hello(); return; }
      // Look for the hub again (its id can change after a drop) and connect.
      await R.discover().catch(() => {});
      this._findHub();
    } finally { this._dialing = false; }
  }

  _findHub() {
    for (const [id, p] of R.found) {
      if (p.code !== this.code) continue;
      this.ep = id;
      this._connecting = true;
      setSession({ code: this.code, hub: false, ep: id, name: this.name });
      current = this; // setSession clears the cache; this client stays
      R.connect(id, this.name).catch((e) => { this._connecting = false; console.warn('[nearby] connect', e); });
      return true;
    }
    return false;
  }

  _hello() {
    R.send(this.ep, { t: 'hello', uid: this.uid, ps: this.ps });
  }

  _setUp(up) {
    if (this.conn.up === up) return;
    this.conn.up = up;
    if (up) { this.upWaiters.forEach((f) => f()); this.upWaiters = []; }
    this.onUp?.(up);
  }

  _radio(e) {
    if (e.type === 'found') {
      const p = R.found.get(e.id);
      if (!this.conn.up && !this._connecting && p && p.code === this.code) this._findHub();
      return;
    }
    if (e.type === 'connected' && e.id === this.ep) { this._connecting = false; R.stopDiscovery(); this._hello(); return; }
    if ((e.type === 'disconnected' || e.type === 'failed') && e.id === this.ep) {
      this._setUp(false);
      this._connecting = false;
      setTimeout(() => this._dial(), 1500);
      return;
    }
    if (e.type !== 'msg' || e.id !== this.ep || !e.msg) return;
    const m = e.msg;
    if (m.ps && m.ps !== this.ps) return; // meant for an older page
    switch (m.t) {
      case 'welcome':
        this.offset = (m.now || Date.now()) - Date.now();
        this._setUp(true);
        // Say again what we listen to, and send what waited for the link.
        for (const [sid, s] of this.subs) R.send(this.ep, { t: 'sub', sid, path: s.path, ps: this.ps });
        for (const p of this.pending.values()) R.send(this.ep, { ...p.msg, ps: this.ps });
        return;
      case 'who': this._hello(); return;
      case 'ack': {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.err) p.reject(denied()); else p.resolve(m);
        return;
      }
      case 'ev': {
        const s = this.subs.get(m.sid);
        if (!s) return;
        const str = JSON.stringify(m.v ?? null);
        if (str === s.last) return;
        s.last = str;
        try { s.cb(m.v ?? null); } catch (err) { console.warn('[nearby] listener', err); }
        return;
      }
      case 'everr': {
        const s = this.subs.get(m.sid);
        if (!s) return;
        this.subs.delete(m.sid);
        s.err?.(denied());
        return;
      }
      default:
    }
  }

  _req(msg) {
    const id = this.nextId++;
    const full = { ...msg, id };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { msg: full, resolve, reject });
      if (this.conn.up) R.send(this.ep, { ...full, ps: this.ps });
    });
  }

  waitUp(ms = WAIT_MS) {
    if (this.conn.up) return Promise.resolve();
    return new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("Couldn't reach the party. Stay close to the host's phone and try again.")), ms);
      this.upWaiters.push(() => { clearTimeout(t); res(); });
    });
  }

  async read(parts) { return (await this._req({ t: 'get', path: parts.join('/') })).v ?? null; }
  async apply(writes) { await this._req({ t: 'w', w: writes }); }
  async cas(path, expect, value) { return !!(await this._req({ t: 'cas', path, expect, v: value })).ok; }

  listen(path, cb, err) {
    const sid = 's' + this.nextId++;
    this.subs.set(sid, { path: split(path).join('/'), cb, err, last: undefined });
    if (this.conn.up) R.send(this.ep, { t: 'sub', sid, path: split(path).join('/'), ps: this.ps });
    return () => {
      this.subs.delete(sid);
      if (this.conn.up) R.send(this.ep, { t: 'unsub', sid, ps: this.ps });
    };
  }

  onDisconnect(path, op, v) { return this._req({ t: 'od', path, op, v }).then(() => {}); }

  kick() { if (!this.conn.up) this._dial(); }
}

function denied() {
  const e = new Error('permission_denied');
  e.code = 'PERMISSION_DENIED';
  return e;
}

// ---------- the database the party code sees ----------

let current = null;
const upSubs = new Set();
function backend() {
  const s = session();
  if (!s || !s.code) throw new Error('Start or join an offline party first.');
  if (current && current.code === s.code && (current instanceof Hub) === !!s.hub) return current;
  current = s.hub ? new Hub(s.code) : new Client(s);
  if (current instanceof Client) current.onUp = (up) => upSubs.forEach((f) => f(up));
  return current;
}

const DB = { nearby: true };

/** Like firebase() in fire.js: resolves { db, uid, conn, now } once the hub answers. */
export async function boot() {
  const b = backend();
  if (b instanceof Client) await b.waitUp();
  const conn = {
    get up() { try { return backend().conn.up; } catch { return false; } },
    since: Date.now(),
    subs: new Set(),
    kick: () => { try { backend().kick(); } catch {} },
  };
  upSubs.add((up) => { conn.since = Date.now(); conn.subs.forEach((f) => f(up)); });
  return { db: DB, uid: myUid(), conn, now: () => { try { return backend().now(); } catch { return Date.now(); } } };
}

class Ref {
  constructor(path) {
    this.path = split(path).join('/');
    const p = split(path);
    this.key = p.length ? p[p.length - 1] : null;
  }
}

class Snap {
  constructor(ref, v) { this.ref = ref; this._v = v === undefined ? null : v; }
  get key() { return this.ref.key; }
  val() { return clone(this._v); }
  exists() { return this._v !== null; }
  forEach(fn) {
    if (!this._v || typeof this._v !== 'object') return false;
    for (const k of Object.keys(this._v).sort()) if (fn(new Snap(new Ref(`${this.ref.path}/${k}`), this._v[k])) === true) return true;
    return false;
  }
}

// ---------- the Firebase-shaped calls fire.js uses ----------

export const serverTimestamp = () => SV;
export function ref(_db, path) { return new Ref(path || ''); }

export async function get(r) {
  const b = backend();
  return new Snap(r, b instanceof Hub ? b.read(split(r.path)) : await b.read(split(r.path)));
}
export async function set(r, value) { await backend().apply([[r.path, value]]); }
export async function update(r, obj) { await backend().apply(expand(r.path, obj)); }
export async function remove(r) { await backend().apply([[r.path, null]]); }
export function push(r, value) {
  const b = backend();
  const child = new Ref(`${r.path}/${pushId(b.now())}`);
  const p = b.apply([[child.path, value]]).then(() => child);
  p.key = child.key;
  p.ref = child;
  return p;
}

export function onValue(r, cb, err) {
  if (r.path === '.info/connected') {
    let stop = false;
    const f = (up) => { if (!stop) cb(new Snap(r, up)); };
    upSubs.add(f);
    setTimeout(() => { try { f(backend().conn.up); } catch { f(false); } }, 0);
    return () => { stop = true; upSubs.delete(f); };
  }
  if (r.path === '.info/serverTimeOffset') {
    setTimeout(() => { try { cb(new Snap(r, backend().now() - Date.now())); } catch {} }, 0);
    return () => {};
  }
  return backend().listen(r.path, (v) => cb(new Snap(r, v)), err);
}

/** Children appearing under a path, oldest key first (built on onValue). */
export function onChildAdded(r, cb, err) {
  const seen = new Set();
  return backend().listen(r.path, (v) => {
    const keys = v && typeof v === 'object' ? Object.keys(v).sort() : [];
    const now = new Set(keys);
    for (const k of [...seen]) if (!now.has(k)) seen.delete(k);
    for (const k of keys) {
      if (seen.has(k)) continue;
      seen.add(k);
      cb(new Snap(new Ref(`${r.path}/${k}`), v[k]));
    }
  }, err);
}

export function onDisconnect(r) {
  const b = backend();
  if (b instanceof Hub) return { update: () => Promise.resolve(), remove: () => Promise.resolve(), set: () => Promise.resolve(), cancel: () => Promise.resolve() };
  return {
    update: (obj) => b.onDisconnect(r.path, 'update', obj),
    set: (v) => b.onDisconnect(r.path, 'update', { '': v }),
    remove: () => b.onDisconnect(r.path, 'remove'),
    cancel: () => b.onDisconnect(r.path, 'cancel'),
  };
}

export async function runTransaction(r, fn) {
  const b = backend();
  for (let i = 0; i < 5; i++) {
    const cur = b instanceof Hub ? b.read(split(r.path)) : await b.read(split(r.path));
    const next = fn(clone(cur));
    if (next === undefined) return { committed: false, snapshot: new Snap(r, cur) };
    const ok = b instanceof Hub ? b.cas(r.path, JSON.stringify(cur), next) : await b.cas(r.path, JSON.stringify(cur), next);
    if (ok) return { committed: true, snapshot: new Snap(r, next) };
  }
  return { committed: false, snapshot: new Snap(r, null) };
}

export function goOffline() {}
export function goOnline() { try { backend().kick(); } catch {} }
