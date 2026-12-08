// Shared room core for Party Games, on the Firebase Realtime Database.
//
// Every player talks to the database, never directly to each other, so a room
// works across any mix of Wi-Fi and mobile networks.
//
// Layout under rooms/<game>_<CODE>/ (see database.rules.json):
//   meta            { host uid, hostCid, epoch, beat, game, created }
//   members/<uid>   { cid, name, online, joined, seen }  (online via onDisconnect)
//   inbox/<push>    { u: uid, a: JSON }      player -> host actions
//   views/<uid>     JSON                     host -> one player's latest view
//   mail/<uid>/<push> JSON                   host -> one player, in order
//   state           JSON                     host's backup, read by a new host
//
// The database is the source of truth for who is host. If the host's
// presence has been offline for HOST_GONE_MS (or its heartbeat is stale), the
// first online player in join order claims meta with a transaction; the rules
// only allow that claim once the host really is gone.

import * as F from './vendor/firebase.js';
import { FIREBASE_CONFIG } from './firebase-config.js';

const TTL_MS = 6 * 3600 * 1000;
const BEAT_MS = 5000;
const INDEX_MS = 60000;
const HOST_GONE_MS = 18000; // rules allow a claim after 12s
const BEAT_DEAD_MS = 40000; // rules allow a claim after 30s
const STEP_MS = 5000; // extra wait per place in line

let boot = null;

function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

const OFFLINE_MSG = "Couldn't connect. Check your internet and try again.";

/** Sign in anonymously once per page and hand back the database. */
export function firebase() {
  if (boot) return boot;
  boot = withTimeout((async () => {
    const app = F.initializeApp(FIREBASE_CONFIG);
    const emu = window.PG_FIREBASE_EMULATOR;
    const auth = F.initializeAuth(app, { persistence: [F.indexedDBLocalPersistence, F.browserLocalPersistence, F.inMemoryPersistence] });
    if (emu) F.connectAuthEmulator(auth, `http://${emu.host}:${emu.auth}`, { disableWarnings: true });
    const db = F.getDatabase(app);
    if (emu) F.connectDatabaseEmulator(db, emu.host, emu.db);
    const user = await new Promise((res) => { const off = F.onAuthStateChanged(auth, (u) => { off(); res(u); }); });
    const uid = user ? user.uid : (await F.signInAnonymously(auth)).user.uid;
    let offset = 0;
    F.onValue(F.ref(db, '.info/serverTimeOffset'), (s) => { offset = s.val() || 0; });
    const conn = { up: false, subs: new Set() };
    F.onValue(F.ref(db, '.info/connected'), (s) => { conn.up = !!s.val(); conn.subs.forEach((f) => f(conn.up)); });
    return { db, uid, conn, now: () => Date.now() + offset };
  })(), 20000, OFFLINE_MSG).catch((e) => { boot = null; console.warn('[fire]', e); throw new Error(OFFLINE_MSG); });
  return boot;
}

const denied = (e) => /permission/i.test(String(e?.code || e?.message || e));

/**
 * One player's link to one room.
 * h: { role(newRole, oldRole), meta(meta), members(obj), inbox(uid, action),
 *      view(json), mail(json), status({up, hostAway}), gone() }
 */
export class Link {
  constructor({ game, code, cid, name, h }) {
    this.game = game;
    this.code = code;
    this.cid = cid;
    this.name = String(name || 'Player').slice(0, 16);
    this.h = h || {};
    this.rid = `${game}_${code}`;
    this.role = null;
    this.meta = null;
    this.members = {};
    this.closed = false;
    this._unsubs = [];
    this._hostUnsubs = [];
    this._lastClaim = 0;
    this._statusKey = '';
  }

  get uid() { return this.fb?.uid; }
  get epoch() { return this.meta?.epoch || 0; }
  r(p) { return F.ref(this.fb.db, `rooms/${this.rid}${p ? '/' + p : ''}`); }

  _me(joined) {
    return { cid: this.cid, name: this.name, online: true, joined, seen: F.serverTimestamp() };
  }

  /** Make a new room. Resolves false if the code is taken. */
  async create() {
    this.fb = await firebase();
    const TS = F.serverTimestamp();
    const room = {
      meta: { host: this.uid, hostCid: this.cid, epoch: 0, beat: TS, game: this.game, created: TS },
      members: { [this.uid]: this._me(TS) },
    };
    try {
      await withTimeout(F.update(F.ref(this.fb.db), { [`rooms/${this.rid}`]: room, [`roomIndex/${this.rid}`]: TS }), 15000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return false;
      throw e;
    }
    await this._start();
    return true;
  }

  /** Join (or rejoin) a room. Resolves false if there is no such room. */
  async enter() {
    this.fb = await firebase();
    let joined = F.serverTimestamp();
    try {
      const s = await withTimeout(F.get(this.r(`members/${this.uid}`)), 10000, OFFLINE_MSG);
      if (s.exists() && typeof s.val().joined === 'number') joined = s.val().joined;
    } catch (e) { if (!denied(e)) throw e; }
    try {
      await withTimeout(F.set(this.r(`members/${this.uid}`), this._me(joined)), 15000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return false;
      throw e;
    }
    await this._start();
    return true;
  }

  async _start() {
    const me = this.r(`members/${this.uid}`);
    const goneMark = () => F.onDisconnect(me).update({ online: false, seen: F.serverTimestamp() });
    await goneMark();
    this._conn = (up) => {
      if (this.closed) return;
      if (up) goneMark().then(() => F.update(me, { online: true, seen: F.serverTimestamp() })).catch(() => {});
      this._emitStatus();
    };
    this.fb.conn.subs.add(this._conn);

    let ready;
    const first = new Promise((res) => { ready = res; });
    this._unsubs.push(F.onValue(this.r('members'), (s) => {
      this.members = s.val() || {};
      this.h.members?.(this.members);
      this._emitStatus();
    }, (e) => console.warn('[fire] members', e)));
    this._unsubs.push(F.onValue(this.r('meta'), (s) => { this._onMeta(s.val()); ready(); }, (e) => { console.warn('[fire] meta', e); ready(); }));
    this._unsubs.push(F.onValue(this.r(`views/${this.uid}`), (s) => {
      const v = s.val();
      if (typeof v !== 'string' || this.role === 'host') return;
      try { this.h.view?.(JSON.parse(v)); } catch (e) { console.warn('[fire] view', e); }
    }));
    this._unsubs.push(F.onChildAdded(this.r(`mail/${this.uid}`), (s) => {
      F.remove(s.ref).catch(() => {});
      const v = s.val();
      if (typeof v !== 'string') return;
      try { this.h.mail?.(JSON.parse(v)); } catch (e) { console.warn('[fire] mail', e); }
    }));
    await withTimeout(first, 15000, OFFLINE_MSG);
    this._timer = setInterval(() => this._tick(), 1000);
  }

  _onMeta(meta) {
    if (this.closed) return;
    if (!meta) { if (this.meta) this.h.gone?.(); return; }
    const prev = this.meta;
    this.meta = meta;
    const want = meta.host === this.uid ? 'host' : 'client';
    if (want !== this.role) {
      const old = this.role;
      this.role = want;
      this.h.role?.(want, old);
      // After the role callback: _hostOn writes meta, which re-enters _onMeta.
      if (want === 'host') this._hostOn(); else this._hostOff();
    } else if (prev && prev.host !== meta.host) {
      this.h.role?.(want, want); // a different player took over hosting
    }
    this.h.meta?.(meta);
    this._emitStatus();
  }

  _hostOn() {
    this._hostOff();
    this._hostUnsubs.push(F.onChildAdded(this.r('inbox'), (s) => {
      F.remove(s.ref).catch(() => {});
      const v = s.val();
      if (!v || typeof v.a !== 'string' || this.role !== 'host') return;
      let a;
      try { a = JSON.parse(v.a); } catch { return; }
      this.h.inbox?.(v.u, a);
    }, (e) => console.warn('[fire] inbox', e)));
    const beat = () => F.update(this.r('meta'), { beat: F.serverTimestamp() }).catch(() => {});
    const index = () => F.set(F.ref(this.fb.db, `roomIndex/${this.rid}`), F.serverTimestamp()).catch(() => {});
    beat(); index();
    const b = setInterval(beat, BEAT_MS);
    const i = setInterval(index, INDEX_MS);
    this._hostUnsubs.push(() => { clearInterval(b); clearInterval(i); });
    this._sweep();
  }

  _hostOff() { this._hostUnsubs.forEach((f) => { try { f(); } catch {} }); this._hostUnsubs = []; }

  /** Remove a few rooms nobody has used for TTL_MS. */
  async _sweep() {
    try {
      const old = this.fb.now() - TTL_MS - 60000;
      const q = F.query(F.ref(this.fb.db, 'roomIndex'), F.orderByValue(), F.endAt(old), F.limitToFirst(20));
      const s = await F.get(q);
      const upd = {};
      s.forEach((c) => { if (c.key !== this.rid) { upd[`rooms/${c.key}`] = null; upd[`roomIndex/${c.key}`] = null; } });
      if (Object.keys(upd).length) await F.update(F.ref(this.fb.db), upd);
    } catch (e) { console.warn('[fire] sweep', e?.message || e); }
  }

  hostAway() {
    const m = this.meta;
    if (!m || this.role === 'host') return false;
    const hm = this.members[m.host];
    const now = this.fb.now();
    if (!hm) return true;
    if (hm.online === false && now - hm.seen > HOST_GONE_MS) return true;
    return typeof m.beat === 'number' && now - m.beat > BEAT_DEAD_MS;
  }

  /** Online players other than the host, in join order. */
  line() {
    const host = this.meta?.host;
    return Object.entries(this.members)
      .filter(([u, m]) => u !== host && m.online)
      .sort((a, b) => a[1].joined - b[1].joined || (a[0] < b[0] ? -1 : 1))
      .map(([u]) => u);
  }

  _tick() {
    if (this.closed || !this.meta) return;
    this._emitStatus();
    if (this.role !== 'client' || !this.fb.conn.up) return;
    const pos = this.line().indexOf(this.uid);
    if (pos < 0) return;
    const m = this.meta;
    const hm = this.members[m.host];
    const now = this.fb.now();
    const extra = pos * STEP_MS;
    const gone = !hm
      || (hm.online === false && now - hm.seen > HOST_GONE_MS + extra)
      || (typeof m.beat === 'number' && now - m.beat > BEAT_DEAD_MS + extra);
    if (gone && Date.now() - this._lastClaim > 4000) this._claim(m.host);
  }

  async _claim(oldHost) {
    this._lastClaim = Date.now();
    try {
      await F.runTransaction(this.r('meta'), (cur) => {
        if (!cur || cur.host !== oldHost) return undefined;
        return { ...cur, host: this.uid, hostCid: this.cid, epoch: (cur.epoch || 0) + 1, beat: F.serverTimestamp() };
      }, { applyLocally: false });
    } catch (e) { if (!denied(e)) console.warn('[fire] claim', e); }
  }

  _emitStatus() {
    if (!this.fb) return;
    const st = { up: this.fb.conn.up, hostAway: this.hostAway() };
    const key = `${this.role}|${st.up}|${st.hostAway}`;
    if (key === this._statusKey) return;
    this._statusKey = key;
    this.h.status?.(st);
  }

  // ---------- writes ----------

  /** Player -> host. */
  send(action) {
    if (this.closed || !this.fb) return;
    F.push(this.r('inbox'), { u: this.uid, a: JSON.stringify(action) }).catch((e) => console.warn('[fire] send', e?.message));
  }

  /** Host: write several views (uid -> JSON string) and the backup in one go. */
  writeViews(views, state) {
    if (this.role !== 'host' || this.closed) return;
    const upd = {};
    for (const [u, v] of Object.entries(views)) upd[`views/${u}`] = v;
    if (state != null) upd.state = state;
    if (Object.keys(upd).length) F.update(this.r(), upd).catch((e) => console.warn('[fire] views', e?.message));
  }

  /** Host: queue one message for one player. */
  mail(uid, msg) {
    if (this.role !== 'host' || this.closed) return;
    F.push(this.r(`mail/${uid}`), JSON.stringify(msg)).catch((e) => console.warn('[fire] mail', e?.message));
  }

  async readState() {
    try {
      const s = await F.get(this.r('state'));
      return typeof s.val() === 'string' ? JSON.parse(s.val()) : null;
    } catch { return null; }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._timer);
    this._hostOff();
    this._unsubs.forEach((f) => { try { f(); } catch {} });
    this._unsubs = [];
    if (this.fb) {
      this.fb.conn.subs.delete(this._conn);
      const me = this.r(`members/${this.uid}`);
      F.onDisconnect(me).cancel().catch(() => {});
      F.update(me, { online: false, seen: F.serverTimestamp() }).catch(() => {});
    }
  }
}
