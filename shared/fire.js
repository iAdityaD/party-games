// Shared party core for Party Games, on the Firebase Realtime Database.
//
// A party is one room for the whole night. Friends join it once (the host
// lets each one in), then the host picks a game and every page follows.
// Every player talks to the database, never directly to each other, so a
// party works across any mix of Wi-Fi and mobile networks.
//
// Layout under rooms/<CODE>/ (see database.rules.json):
//   meta              { host uid, hostCid, epoch, beat, created, game, round }
//   key               passcode check, written once when the party is made (unreadable)
//   members/<uid>     { cid, name, online, joined, seen }   only the host adds members
//   requests/<uid>    { cid, name, at, ok? }                "let me in"
//   inbox/<push>      { u, g, a }          player -> host actions for game g
//   views/<uid>       JSON {g, r, v}       host -> one player's latest view
//   mail/<uid>/<push> JSON {g, m}          host -> one player, in order
//   state/<game>      JSON {r, s}          host's backup, read by a new host
//   results/<push>    { g, n, r }          winners, for the night leaderboard
//
// The database decides who is host. If the host's presence has been offline
// for HOST_GONE_MS (or its heartbeat is stale), the first online player in
// join order claims meta with a transaction; the rules only allow that claim
// once the host really is gone.

import * as FB from './vendor/firebase.js';
import * as NB from './nearby-db.js';
import { available as nearbyAvailable, isApp } from './nearby.js';
import { FIREBASE_CONFIG } from './firebase-config.js';

/**
 * Offline party (the Android and iOS apps): phones next to each other talk
 * over Bluetooth and Wi-Fi instead of through Firebase. nearby-db.js offers the
 * same database calls, so everything below works the same either way.
 */
export const NEARBY = (() => { try { return sessionStorage.getItem('pg_net') === 'nearby' && nearbyAvailable(); } catch { return false; } })();
const F = NEARBY ? NB : FB;

/** The public website: links shared from the app point here, so friends without the app can join. */
export const PUBLIC_SITE = 'https://iadityad.github.io/party-games/';

const PARTY_MS = 6 * 3600 * 1000; // a party ends 6 hours after it starts
const IDLE_MS = 5 * 60 * 1000; // ...or once nobody has been in it for 5 minutes
const WARN_MS = 10 * 60 * 1000; // heads-up before the 6 hours are up
const BEAT_MS = 5000;
const INDEX_MS = 60000;
const HOST_GONE_MS = 15000; // rules allow a claim after 12s
// The party's creator (the member who joined first) gets hosting back once
// they have been here again for this long, if someone took over while they
// were away. Handing it over on purpose with Make host is not undone.
const HANDBACK_MS = 3000;
const BEAT_DEAD_MS = 33000; // rules allow a claim after 30s
const STEP_MS = 4000; // extra wait per place in line
// Every open page says "still here" this often. A player whose page stops
// (phone locked, app switched, network gone without a clean disconnect) is
// treated as away once their last "still here" is older than AWAY_MS, so the
// game plays for them instead of waiting.
const ALIVE_MS = 8000;
const AWAY_MS = 25000;
const ACK_MS = 9000; // a write not confirmed by then means the socket is dead
const KICK_EVERY_MS = 12000; // how often to force a fresh connection while down
const DROP_NOTE_MS = 4000; // show the "you got disconnected" note after this
// The cleanup index is split into hourly buckets; only buckets older than the
// TTL can be read, so live party codes are never listed.
const bucket = (t) => 'h' + Math.floor(t / 3600000);

export const GAMES = ['lobby', 'cards', 'draw', 'emoji', 'ludo', 'odd', 'stat', 'snakes', 'tycoon', 'pit'];
const CODE_ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makePartyCode() {
  const b = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(b, (x) => CODE_ALPH[x % CODE_ALPH.length]).join('');
}
export function normalizePartyCode(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

/** Site root (the folder that holds /shared/). */
export const SITE_ROOT = new URL('../', import.meta.url);
export const partyUrl = (code) => new URL(`party/${code ? '?code=' + encodeURIComponent(code) : ''}`, SITE_ROOT).toString();
/** The link friends open to join (from the app too). */
export const shareUrl = (code) => (isApp() ? new URL(`party/?code=${encodeURIComponent(code)}`, PUBLIC_SITE).toString() : partyUrl(code));
export const gameUrl = (game, code) => (game === 'lobby' ? partyUrl(code) : new URL(`${game}/?room=${encodeURIComponent(code)}`, SITE_ROOT).toString());

/** The passcode is never stored as typed: this salted hash is what the rules compare. */
export async function passKey(passcode) {
  const data = new TextEncoder().encode('pg-party-v1:' + String(passcode || '').trim());
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(h, (x) => x.toString(16).padStart(2, '0')).join('');
}

let boot = null;

function withTimeout(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
}

const OFFLINE_MSG = NEARBY ? "Couldn't reach the party. Stay close to the host's phone and try again." : "Couldn't connect. Check your internet and try again.";

/** Sign in anonymously once per page and hand back the database. */
export function firebase() {
  if (boot) return boot;
  if (NEARBY) {
    boot = NB.boot().catch((e) => { boot = null; console.warn('[nearby]', e); throw new Error(e?.message || OFFLINE_MSG); });
    return boot;
  }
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
    const conn = { up: false, since: Date.now(), kicked: 0, subs: new Set() };
    F.onValue(F.ref(db, '.info/connected'), (s) => {
      const up = !!s.val();
      if (up !== conn.up) conn.since = Date.now();
      conn.up = up;
      conn.subs.forEach((f) => f(conn.up));
    });
    // Drop the connection and dial again at once, instead of waiting out the
    // SDK's growing back-off (it can reach minutes after a few failed tries).
    conn.kick = (why) => {
      if (Date.now() - conn.kicked < 3000) return;
      conn.kicked = Date.now();
      console.info('[fire] reconnecting:', why);
      try { F.goOffline(db); } catch {}
      setTimeout(() => { try { F.goOnline(db); } catch {} }, 250);
    };
    // Coming back to the page or the network: if we're not connected, try now.
    const wake = () => { if (!conn.up && Date.now() - conn.kicked > 2000) conn.kick('back'); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', (e) => { if (e.persisted) wake(); });
    // While down, keep forcing a fresh try every few seconds.
    setInterval(() => {
      if (conn.up || document.visibilityState !== 'visible') return;
      const down = Date.now() - conn.since;
      if (down > 5000 && Date.now() - conn.kicked > KICK_EVERY_MS) conn.kick('still down');
    }, 1000);
    return { db, uid, conn, now: () => Date.now() + offset };
  })(), 20000, OFFLINE_MSG).catch((e) => { boot = null; console.warn('[fire]', e); throw new Error(OFFLINE_MSG); });
  return boot;
}

/** Read one path once (for shared game data such as card lists). Resolves to the value, or null. */
export async function readOnce(path, ms = 8000) {
  const { db } = await firebase();
  const snap = await withTimeout(F.get(F.ref(db, path)), ms, 'read timed out');
  return snap.exists() ? snap.val() : null;
}

const denied = (e) => /permission/i.test(String(e?.code || e?.message || e));

/**
 * One page's link to one party.
 * chan: which game this page runs ('lobby' for the party page).
 * h: { role(newRole, oldRole), meta(meta, prev), members(obj), requests(obj),
 *      results(list), inbox(uid, action), view(v), mail(m), status({up, hostAway}), gone(why),
 *      resync() (the page is back after being hidden or offline: say hello again) }
 *
 * members(obj) gets each member with `online` set to what we believe: a
 * member whose page stopped saying "still here" shows as online: false with
 * away: true, even before the database notices the dropped connection.
 */
export class Link {
  constructor({ code, chan, cid, name, h }) {
    this.code = normalizePartyCode(code);
    this.chan = chan;
    this.cid = cid;
    this.name = String(name || 'Player').slice(0, 16);
    this.h = h || {};
    this.rid = this.code;
    this.role = null;
    this.meta = null;
    this.members = {};
    this.raw = {}; // members exactly as stored
    this._awayKey = '';
    this.closed = false;
    this._unsubs = [];
    this._hostUnsubs = [];
    this._lastClaim = 0;
    this._statusKey = '';
  }

  get uid() { return this.fb?.uid; }
  get epoch() { return this.meta?.epoch || 0; }
  get round() { return this.meta?.round || 0; }
  r(p) { return F.ref(this.fb.db, `rooms/${this.rid}${p ? '/' + p : ''}`); }

  _me(joined) {
    return { cid: this.cid, name: this.name, online: true, joined, seen: F.serverTimestamp() };
  }

  /** Start a new party. Resolves true, or false when the passcode is wrong. */
  async create(key) {
    this.fb = await firebase();
    const TS = F.serverTimestamp();
    const room = {
      meta: { host: this.uid, hostCid: this.cid, epoch: 0, beat: TS, created: TS, game: 'lobby', round: 0 },
      key,
      members: { [this.uid]: this._me(TS) },
    };
    try {
      this._bucket = bucket(Date.now());
      await withTimeout(F.update(F.ref(this.fb.db), { [`rooms/${this.rid}`]: room, [`roomIndex/${this._bucket}/${this.rid}`]: true }), 15000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return false;
      throw e;
    }
    await this._start();
    return true;
  }

  /** Look at a party we belong to without joining it. Resolves its meta, or null. */
  async peek() {
    this.fb = await firebase();
    try {
      const s = await withTimeout(F.get(this.r('meta')), 10000, OFFLINE_MSG);
      const m = s.val();
      const now = this.fb.now();
      return m && now - m.beat < IDLE_MS && now - m.created < PARTY_MS ? m : null;
    } catch { return null; }
  }

  /** Re-enter a party we are a member of. Resolves false if we are not (yet) a member. */
  async enter() {
    this.fb = await firebase();
    let s;
    try {
      s = await withTimeout(F.get(this.r(`members/${this.uid}`)), 10000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return false;
      throw e;
    }
    if (!s.exists()) return false;
    // A party that already closed can't be reopened.
    try {
      const m = (await F.get(this.r('meta'))).val();
      const now = this.fb.now();
      if (!m || now - m.beat > IDLE_MS || now - m.created > PARTY_MS + WARN_MS) return false;
    } catch { return false; }
    const joined = typeof s.val().joined === 'number' ? s.val().joined : F.serverTimestamp();
    try {
      await withTimeout(F.set(this.r(`members/${this.uid}`), this._me(joined)), 15000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return false;
      throw e;
    }
    await this._start();
    return true;
  }

  /**
   * Ask the host to let us in. onWait() is called once the request is sent.
   * Resolves true (let in), false (said no) or 'none' (no such party).
   */
  async request(onWait) {
    this.fb = await firebase();
    const me = this.r(`requests/${this.uid}`);
    try {
      await withTimeout(F.set(me, { cid: this.cid, name: this.name, at: F.serverTimestamp() }), 15000, OFFLINE_MSG);
    } catch (e) {
      if (denied(e)) return 'none';
      throw e;
    }
    onWait?.();
    F.onDisconnect(me).remove().catch(() => {});
    return new Promise((resolve) => {
      const off = F.onValue(me, (s) => {
        const v = s.val();
        if (v && v.ok === true) { off(); F.onDisconnect(me).cancel().catch(() => {}); resolve(true); }
        else if (!v || v.ok === false) { off(); resolve(false); }
      }, () => resolve(false));
      this._cancelRequest = () => { off(); F.remove(me).catch(() => {}); resolve(false); };
    });
  }

  async _start() {
    const me = this.r(`members/${this.uid}`);
    const goneMark = () => F.onDisconnect(me).update({ online: false, seen: F.serverTimestamp() });
    await goneMark();
    this._conn = (up) => {
      if (this.closed) return;
      if (up) goneMark().then(() => F.update(me, { online: true, seen: F.serverTimestamp() })).catch(() => {});
      this._emitStatus();
      this._dropBanner();
    };
    this.fb.conn.subs.add(this._conn);
    // Back on the page after a while: say "still here" now and let the page resync.
    this._vis = () => {
      if (this.closed) return;
      if (document.visibilityState === 'hidden') { this._hiddenAt = Date.now(); return; }
      const wasAway = this._hiddenAt && Date.now() - this._hiddenAt > 3000;
      this._hiddenAt = 0;
      this._alive(true);
      if (wasAway) this.h.resync?.();
    };
    document.addEventListener('visibilitychange', this._vis);
    // When moving between pages, the old page's "gone" mark can land late: say "here" again.
    setTimeout(() => { if (!this.closed) F.update(me, { online: true, seen: F.serverTimestamp() }).catch(() => {}); }, 2500);

    const lost = (what) => (e) => {
      console.warn('[fire]', what, e?.message || e);
      if (!this.closed && denied(e)) this.h.gone?.('removed');
    };
    let ready;
    const first = new Promise((res) => { ready = res; });
    this._unsubs.push(F.onValue(this.r('members'), (s) => {
      this.raw = s.val() || {};
      this._applyMembers();
    }, lost('members')));
    this._unsubs.push(F.onValue(this.r('meta'), (s) => { this._onMeta(s.val()); ready(); }, (e) => { lost('meta')(e); ready(); }));
    this._unsubs.push(F.onValue(this.r(`views/${this.uid}`), (s) => {
      const v = s.val();
      if (typeof v !== 'string' || this.role === 'host') return;
      let o;
      try { o = JSON.parse(v); } catch { return; }
      if (o.g !== this.chan || o.r !== this.round) return;
      this.h.view?.(o);
    }, () => {}));
    this._unsubs.push(F.onChildAdded(this.r(`mail/${this.uid}`), (s) => {
      F.remove(s.ref).catch(() => {});
      const v = s.val();
      if (typeof v !== 'string') return;
      let o;
      try { o = JSON.parse(v); } catch { return; }
      if (o.g === this.chan) this.h.mail?.(o.m);
    }, () => {}));
    if (this.h.results) {
      this._unsubs.push(F.onValue(this.r('results'), (s) => {
        const list = [];
        s.forEach((c) => { list.push(c.val()); });
        this.h.results(list);
      }, () => {}));
    }
    await withTimeout(first, 15000, OFFLINE_MSG);
    this._timer = setInterval(() => this._tick(), 1000);
  }

  /** Members as we believe they are: a stalled page counts as away. */
  _applyMembers() {
    const now = this.fb.now();
    const eff = {};
    const away = [];
    for (const [u, m] of Object.entries(this.raw)) {
      if (u !== this.uid && m && m.online && typeof m.seen === 'number' && now - m.seen > AWAY_MS) {
        eff[u] = { ...m, online: false, away: true };
        away.push(u);
      } else eff[u] = m;
    }
    this._awayKey = away.sort().join(',');
    this.members = eff;
    this.h.members?.(eff);
    this._emitStatus();
  }

  _awayNow() {
    const now = this.fb.now();
    return Object.entries(this.raw)
      .filter(([u, m]) => u !== this.uid && m && m.online && typeof m.seen === 'number' && now - m.seen > AWAY_MS)
      .map(([u]) => u).sort().join(',');
  }

  /**
   * Say "still here". A player's hidden page stays quiet, so others see them
   * as away after a while; the host keeps going because it runs the game.
   * If the database doesn't confirm the write, the socket is dead: redial.
   */
  _alive(force) {
    if (this.closed || !this.fb.conn.up) return;
    if (!force && this.role !== 'host' && document.visibilityState === 'hidden') return;
    this._aliveAt = Date.now();
    let acked = false;
    F.update(this.r(`members/${this.uid}`), { online: true, seen: F.serverTimestamp() })
      .then(() => { acked = true; }, (e) => { acked = true; if (denied(e) && !this.closed) this.h.gone?.('removed'); });
    setTimeout(() => {
      if (!acked && !this.closed && this.fb.conn.up && document.visibilityState === 'visible') this.fb.conn.kick('no reply');
    }, ACK_MS);
  }

  _onMeta(meta) {
    if (this.closed) return;
    if (!meta) { if (this.meta) this.h.gone?.('closed'); return; }
    const prev = this.meta;
    this.meta = meta;
    const want = meta.host === this.uid ? 'host' : 'client';
    if (want !== this.role) {
      const old = this.role;
      this.role = want;
      this.h.role?.(want, old);
      // After the role callback: _hostOn writes meta, which re-enters _onMeta.
      if (want === 'host') this._hostOn(); else { this._hostOff(); if (old === 'host') this._lent(null); }
    } else if (prev && prev.host !== meta.host) {
      this.h.role?.(want, want); // a different player took over hosting
    }
    this.h.meta?.(meta, prev);
    this._emitStatus();
  }

  _hostOn() {
    this._hostOff();
    this._hostUnsubs.push(F.onChildAdded(this.r('inbox'), (s) => {
      const v = s.val();
      if (!v || typeof v.a !== 'string' || this.role !== 'host') return;
      // An action for the game that is on now belongs to that game's page.
      if (v.g !== this.chan && v.g === this.meta?.game) return;
      F.remove(s.ref).catch(() => {});
      if (v.g !== this.chan) return;
      let a;
      try { a = JSON.parse(v.a); } catch { return; }
      this.h.inbox?.(v.u, a);
    }, (e) => console.warn('[fire] inbox', e?.message)));
    if (this.h.requests) {
      this._hostUnsubs.push(F.onValue(this.r('requests'), (s) => this.h.requests(s.val() || {}), () => {}));
    }
    const beat = () => F.update(this.r('meta'), { beat: F.serverTimestamp() }).catch(() => {});
    const index = () => {
      const b = bucket(this.fb.now());
      if (b === this._bucket) return;
      const upd = { [`roomIndex/${b}/${this.rid}`]: true };
      if (this._bucket) upd[`roomIndex/${this._bucket}/${this.rid}`] = null;
      this._bucket = b;
      F.update(F.ref(this.fb.db), upd).catch(() => {});
    };
    beat(); index();
    const b = setInterval(beat, BEAT_MS);
    const i = setInterval(index, INDEX_MS);
    this._hostUnsubs.push(() => { clearInterval(b); clearInterval(i); });
    this._sweep();
  }

  _hostOff() { this._hostUnsubs.forEach((f) => { try { f(); } catch {} }); this._hostUnsubs = []; }

  /**
   * Delete parties that ended (empty for IDLE_MS, or older than PARTY_MS).
   * Live parties re-file themselves every minute in the current hour's bucket,
   * so only buckets from before the last hour are readable and swept.
   */
  async _sweep() {
    if (NEARBY) return; // offline parties live on one phone and end with it
    const h = Math.floor(this.fb.now() / 3600000) - 2;
    for (let b = h; b > h - 30 && !this.closed; b--) {
      try {
        const s = await F.get(F.ref(this.fb.db, `roomIndex/h${b}`));
        const jobs = [];
        s.forEach((c) => {
          if (c.key === this.rid) return;
          // Fails (and is skipped) if that party is still going.
          jobs.push(F.update(F.ref(this.fb.db), { [`rooms/${c.key}`]: null, [`roomIndex/h${b}/${c.key}`]: null }).catch(() => {}));
        });
        await Promise.all(jobs);
      } catch (e) { /* bucket not readable */ }
    }
  }

  /** ms until the party's 6 hours are up. */
  timeLeft() {
    const m = this.meta;
    return m && typeof m.created === 'number' ? m.created + PARTY_MS - this.fb.now() : Infinity;
  }

  _expiryTick() {
    const left = this.timeLeft();
    if (left > WARN_MS) return;
    // Heads-up banner on every page of the party.
    let el = document.getElementById('pg-expiry');
    if (!el) {
      el = document.createElement('div');
      el.id = 'pg-expiry';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:9999;background:#1b1530;color:#fff;border:1px solid #ffffff22;font-family:inherit;font-weight:800;font-size:14px;line-height:1.2;padding:8px 14px;border-radius:999px;box-shadow:0 4px 14px #0006;pointer-events:none;white-space:nowrap';
      document.body.appendChild(el);
    }
    const mins = Math.max(0, Math.ceil(left / 60000));
    const text = left > 0 ? `⏰ The party ends in ${mins} min` : '⏰ The party is over';
    if (el.textContent !== text) el.textContent = text;
    if (left <= 0) {
      this.expired = true;
      this.h.expired?.();
      if (this.role === 'host') {
        // Everyone back to the party page for the final scores, then close it.
        if (this.meta.game !== 'lobby') this.setGame('lobby');
        else if (left < -90000 && !this._ending) { this._ending = true; this.end(); }
      }
    }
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

  /** Tell a player whose connection dropped what is going on, with a Refresh button. */
  _dropBanner() {
    const down = !this.closed && this.fb && !this.fb.conn.up && Date.now() - this.fb.conn.since > DROP_NOTE_MS;
    let el = document.getElementById('pg-drop');
    if (!down) { if (el) el.style.display = 'none'; return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'pg-drop';
      el.setAttribute('role', 'alert');
      el.style.cssText = 'position:fixed;left:50%;top:calc(10px + env(safe-area-inset-top));transform:translateX(-50%);z-index:10000;width:min(92vw,440px);box-sizing:border-box;background:#1b1530;color:#fff;font-family:inherit;font-weight:700;font-size:15px;line-height:1.35;padding:12px 14px;border-radius:16px;box-shadow:0 6px 20px #0008;display:flex;gap:12px;align-items:center';
      el.innerHTML = '<span style="font-size:24px">📡</span><span style="flex:1"><b style="display:block;font-size:16px">You got disconnected</b>Trying to reconnect… If you\'re stuck, tap Refresh to get back into the game.</span><button type="button" style="font-family:inherit;font-weight:900;font-size:15px;border:0;border-radius:999px;padding:10px 16px;background:#ff5a36;color:#fff;cursor:pointer">Refresh</button>';
      el.querySelector('button').onclick = () => location.reload();
      document.body.appendChild(el);
    }
    el.style.display = 'flex';
  }

  _tick() {
    this._dropBanner();
    if (this.closed || !this.meta) return;
    if (Date.now() - (this._aliveAt || 0) >= ALIVE_MS) this._alive();
    if (this._awayNow() !== this._awayKey) this._applyMembers();
    this._emitStatus();
    this._expiryTick();
    if (this.role === 'host') { this._handBack(); return; }
    if (this.role !== 'client' || !this.fb.conn.up) return;
    const pos = this.line().indexOf(this.uid);
    if (pos < 0) return;
    const m = this.meta;
    // The rules look at what is stored, so judge the host the same way.
    const hm = this.raw[m.host];
    const now = this.fb.now();
    const extra = pos * STEP_MS;
    const gone = !hm
      || (hm.online === false && now - hm.seen > HOST_GONE_MS + extra)
      || (typeof m.beat === 'number' && now - m.beat > BEAT_DEAD_MS + extra);
    if (gone && Date.now() - this._lastClaim > 4000) this._claim(m.host);
  }

  async _claim(oldHost) {
    this._lastClaim = Date.now();
    const owner = this.owner();
    try {
      const r = await F.runTransaction(this.r('meta'), (cur) => {
        if (!cur || cur.host !== oldHost) return undefined;
        return { ...cur, host: this.uid, hostCid: this.cid, epoch: (cur.epoch || 0) + 1, beat: F.serverTimestamp() };
      }, { applyLocally: false });
      // We only stand in for the creator: remember to give it back.
      if (r?.committed && owner && owner !== this.uid) this._lent(owner);
    } catch (e) { if (!denied(e)) console.warn('[fire] claim', e); }
  }

  /** The party's creator: the member who joined first. */
  owner() {
    let best = null;
    for (const [u, m] of Object.entries(this.raw)) {
      if (!m || typeof m.joined !== 'number') continue;
      if (!best || m.joined < best[1] || (m.joined === best[1] && u < best[0])) best = [u, m.joined];
    }
    return best ? best[0] : null;
  }

  /** Who we hold hosting for (kept across the pages of this tab). */
  _lent(owner) {
    const k = 'pg_lent:' + this.rid;
    try {
      if (owner === undefined) return sessionStorage.getItem(k);
      if (owner) sessionStorage.setItem(k, owner); else sessionStorage.removeItem(k);
    } catch { return null; }
    return owner;
  }

  /** Host standing in for the creator: hand hosting back once they're here again. */
  _handBack() {
    const owner = this._lent();
    if (!owner || owner === this.uid || this._giving) return;
    const m = this.members[owner];
    if (!m) { this._lent(null); return; } // the creator left the party for good
    if (!m.online || !this.fb.conn.up) { this._ownerSince = 0; return; }
    if (!this._ownerSince) this._ownerSince = Date.now();
    if (Date.now() - this._ownerSince < HANDBACK_MS) return;
    this._giving = true;
    // Let the page write its latest game backup first; writes reach the database in order.
    try { this.h.beforeHandoff?.(); } catch (e) { console.warn('[fire] beforeHandoff', e); }
    this.giveHost(owner).then((ok) => {
      this._giving = false;
      this._ownerSince = 0;
      if (ok) this._lent(null);
    });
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
    F.push(this.r('inbox'), { u: this.uid, g: this.chan, a: JSON.stringify(action) }).catch((e) => console.warn('[fire] send', e?.message));
  }

  /** Host: write several views (uid -> object) and the backup in one go. */
  writeViews(views, state) {
    if (this.role !== 'host' || this.closed) return;
    const upd = {};
    for (const [u, v] of Object.entries(views)) upd[`views/${u}`] = JSON.stringify({ g: this.chan, r: this.round, ...v });
    if (state !== undefined) upd[`state/${this.chan}`] = JSON.stringify({ r: this.round, s: state });
    if (Object.keys(upd).length) F.update(this.r(), upd).catch((e) => console.warn('[fire] views', e?.message));
  }

  /** Host: queue one message for one player. */
  mail(uid, msg) {
    if (this.role !== 'host' || this.closed) return;
    F.push(this.r(`mail/${uid}`), JSON.stringify({ g: this.chan, m: msg })).catch((e) => console.warn('[fire] mail', e?.message));
  }

  /** Host: the backup for this game, if it belongs to the current round. */
  async readState() {
    try {
      const s = await F.get(this.r(`state/${this.chan}`));
      const o = typeof s.val() === 'string' ? JSON.parse(s.val()) : null;
      return o && o.r === this.round ? o.s : null;
    } catch { return null; }
  }

  /** Host: send everyone to a game (or back to the party lobby). */
  setGame(game) {
    if (this.role !== 'host' || !GAMES.includes(game)) return Promise.resolve();
    const round = game === 'lobby' ? this.round : this.round + 1;
    return F.update(this.r('meta'), { game, round }).catch((e) => console.warn('[fire] setGame', e?.message));
  }

  /** Host: let someone in, or not. */
  answer(uid, req, yes) {
    if (this.role !== 'host') return Promise.resolve();
    const upd = { [`requests/${uid}/ok`]: !!yes };
    if (yes) upd[`members/${uid}`] = { cid: String(req.cid || uid).slice(0, 40), name: String(req.name || 'Player').slice(0, 16), online: false, joined: F.serverTimestamp(), seen: F.serverTimestamp() };
    return F.update(this.r(), upd).catch((e) => console.warn('[fire] answer', e?.message));
  }

  /** Host: hand hosting to another player who is here. Resolves true on success. */
  async giveHost(uid) {
    if (this.role !== 'host' || uid === this.uid) return false;
    const m = this.members[uid];
    if (!m || !m.online || !m.cid) return false;
    try {
      await F.update(this.r('meta'), { host: uid, hostCid: String(m.cid).slice(0, 40), epoch: this.epoch + 1, beat: F.serverTimestamp() });
      return true;
    } catch (e) { console.warn('[fire] giveHost', e?.message); return false; }
  }

  /** Host: remove a player from the party. */
  kick(uid) {
    if (this.role !== 'host' || uid === this.uid) return Promise.resolve();
    return F.update(this.r(), { [`members/${uid}`]: null, [`requests/${uid}`]: null, [`views/${uid}`]: null, [`mail/${uid}`]: null }).catch((e) => console.warn('[fire] kick', e?.message));
  }

  /** Host: close the party for everyone and delete it. */
  async end() {
    if (this.role !== 'host') return;
    const upd = { [`rooms/${this.rid}`]: null };
    if (this._bucket) upd[`roomIndex/${this._bucket}/${this.rid}`] = null;
    this._hostOff();
    await F.update(F.ref(this.fb.db), upd).catch((e) => console.warn('[fire] end', e?.message));
  }

  /** Host: record a win for the night leaderboard. */
  reportWin(names) {
    if (this.role !== 'host' || this.closed) return;
    const n = (Array.isArray(names) ? names : [names]).map((x) => String(x || '').slice(0, 16)).filter(Boolean).join(', ').slice(0, 120);
    if (!n) return;
    F.push(this.r('results'), { g: this.chan, n, r: this.round }).catch((e) => console.warn('[fire] result', e?.message));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._timer);
    this._dropBanner();
    this._cancelRequest?.();
    this._hostOff();
    if (this._vis) document.removeEventListener('visibilitychange', this._vis);
    this._unsubs.forEach((f) => { try { f(); } catch {} });
    this._unsubs = [];
    if (this.fb && this._conn) {
      this.fb.conn.subs.delete(this._conn);
      const me = this.r(`members/${this.uid}`);
      F.onDisconnect(me).cancel().catch(() => {});
      F.update(me, { online: false, seen: F.serverTimestamp() }).catch(() => {});
    }
  }
}
