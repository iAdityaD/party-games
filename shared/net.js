// Shared room layer for Party Games, on the Firebase Realtime Database
// (see fire.js). The host's browser still runs the game: players send actions,
// the host applies them and writes each player's own view. Because everything
// goes through the database, players can be on any network.
//
// Host handoff: the host writes a backup of the game state with every update.
// If the host is gone for ~20s, the next player in line takes over hosting
// with that backup; a host that comes back simply rejoins as a player.

import { Link } from './fire.js';

const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeCode(n = 5) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => ALPH[x % ALPH.length]).join('');
}

export function normalizeCode(c) {
  return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
}

export function getClientId() {
  let id = localStorage.getItem('pg_cid');
  if (!id) {
    id = 'c' + makeCode(10).toLowerCase();
    localStorage.setItem('pg_cid', id);
  }
  return id;
}

export class Room {
  /**
   * opts: { game, code, name, handlers }
   * handlers (all optional):
   *   host side:  onAction(cid, action), getView(cid), exportState(), onJoin(cid, name), onLeave(cid), canJoin(cid)
   *   client side: onState(view), onReject(reason)
   *   both:       onStatus({level, text}), onRole(role), onPromote(state), onDemote()
   */
  constructor(opts) {
    this.game = opts.game;
    this.code = normalizeCode(opts.code);
    this.name = opts.name;
    this.h = opts.handlers || {};
    this.cid = getClientId();
    this.role = null;
    this.members = new Map(); // host: cid -> { uid, name, connected, joinedAt }
    this.closed = false;
    this._sent = new Map(); // uid -> last view string written
    this._rejected = new Set();
    this._ready = false;
    this.link = new Link({
      game: this.game, code: this.code, cid: this.cid, name: this.name,
      h: {
        role: (role, old) => this._onRole(role, old),
        members: (m) => this._onMembers(m),
        inbox: (uid, a) => this._onInbox(uid, a),
        view: (v) => this._onView(v),
        status: (st) => this._onStatus(st),
        gone: () => { this.h.onReject?.('This room has closed.'); this.close(); },
      },
    });
  }

  get epoch() { return this.link.epoch; }
  get isHost() { return this.role === 'host'; }

  static async create(opts) {
    for (let i = 0; i < 5; i++) {
      const code = opts.code ? normalizeCode(opts.code) : makeCode();
      const r = new Room({ ...opts, code });
      r._status('warn', 'Connecting…');
      if (await r._open(() => r.link.create())) return r;
      r.close();
      if (opts.code) break;
    }
    throw new Error('Could not create a room. Try again.');
  }

  static async join(opts) {
    const r = new Room(opts);
    r._status('warn', 'Connecting…');
    if (await r._open(() => r.link.enter())) {
      // This device is still the room's host (e.g. its save was cleared): pick up the backup.
      if (r.role === 'host') {
        const state = await r.link.readState();
        if (state) r.h.onPromote?.(state);
      }
      return r;
    }
    r.close();
    throw new Error(`Room ${r.code} not found. Check the code, or ask the host to open the game.`);
  }

  /** Re-open a room this device was hosting (after a reload). Ends as host or client. */
  static async resume(opts) {
    const r = new Room(opts);
    r._status('warn', 'Reopening room…');
    if (await r._open(() => r.link.enter())) return r;
    r.close();
    // The room expired or was removed: open it again with the same code.
    return Room.create({ ...opts, code: opts.code });
  }

  async _open(fn) {
    try {
      const ok = await fn();
      // Start greeting players once the caller has set up its own state.
      if (ok) setTimeout(() => { this._ready = true; this._onMembers(this.link.members); }, 0);
      return ok;
    } catch (e) {
      this.close();
      throw e;
    }
  }

  shareUrl() {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', this.code);
    return u.toString();
  }

  /** Send a game action. On the host it is applied locally. */
  send(action) {
    if (this.role === 'host') this.h.onAction?.(this.cid, action);
    else this.link.send(action);
  }

  /** Host: write fresh views for every connected player, plus the backup. */
  broadcast() {
    if (this.role !== 'host' || this.closed) return;
    const views = {};
    for (const [cid, m] of this.members) {
      if (!m.connected) continue;
      let s;
      try { s = JSON.stringify({ v: this.h.getView(cid) }); } catch (e) { console.warn('[net] view', e); continue; }
      if (this._sent.get(m.uid) !== s) { views[m.uid] = s; this._sent.set(m.uid, s); }
    }
    let state = null;
    if (this.h.exportState) {
      try { state = JSON.stringify(this.h.exportState()); } catch {}
      if (state === this._lastState) state = null; else this._lastState = state;
    }
    this.link.writeViews(views, state);
  }

  /** Host: list of {cid, name, connected} in join order. */
  memberList() {
    return [...this.members.entries()].map(([cid, m]) => ({ cid, name: m.name, connected: m.connected }));
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.link.close();
  }

  // ---------- internals ----------

  _status(level, text) {
    if (this.statusInfo?.level === level && this.statusInfo?.text === text) return;
    this.statusInfo = { level, text };
    this.h.onStatus?.({ level, text });
  }

  _onStatus({ up, hostAway }) {
    if (this.closed) return;
    if (!up) this._status('warn', 'Reconnecting…');
    else if (this.role === 'host') this._status('ok', 'Hosting');
    else if (hostAway) this._status('warn', 'Host is away. Waiting…');
    else this._status('ok', 'Connected');
  }

  async _onRole(role, old) {
    if (this.closed) return;
    this.role = role;
    if (role === 'host' && old === 'client') {
      // We took over: restore the game from the old host's backup, then greet everyone.
      this.members.clear();
      this._sent.clear();
      this._lastState = null;
      this._queue = [];
      const state = await this.link.readState();
      const queued = this._queue;
      this._queue = null;
      if (this.closed || this.role !== 'host') return;
      if (state) this.h.onPromote?.(state);
      this._onMembers(this.link.members);
      for (const [uid, a] of queued) this._onInbox(uid, a);
      this.broadcast();
    } else if (role === 'client' && old === 'host') {
      this.members.clear();
      this._sent.clear();
      this.h.onDemote?.();
    }
    this.h.onRole?.(role);
  }

  _onMembers(all) {
    if (!this._ready || this.role !== 'host' || this.closed) return;
    let changed = false;
    const me = this.link.uid;
    for (const [uid, m] of Object.entries(all || {})) {
      if (uid === me || !m || !m.cid || m.cid === this.cid || this._rejected.has(uid)) continue;
      const prev = this.members.get(m.cid);
      const name = String(m.name || 'Player').slice(0, 16);
      if (prev && prev.uid !== uid) {
        // Same player id from a different sign-in: only allowed once the old one is gone.
        if (prev.connected || !m.online) continue;
      }
      if (m.online && !prev?.connected) {
        if (!prev && this.h.canJoin && !this.h.canJoin(m.cid)) {
          this._rejected.add(uid);
          this.link.writeViews({ [uid]: JSON.stringify({ reject: 'This room is full.' }) });
          continue;
        }
        this.members.set(m.cid, { uid, name, connected: true, joinedAt: prev?.joinedAt ?? m.joined ?? Date.now() });
        this._sent.delete(uid);
        this.h.onJoin?.(m.cid, name);
        changed = true;
      } else if (!m.online && prev?.connected && prev.uid === uid) {
        prev.connected = false;
        this.h.onLeave?.(m.cid);
        changed = true;
      } else if (prev && prev.name !== name && m.online) {
        prev.name = name;
      }
    }
    if (changed) this.broadcast();
  }

  _onInbox(uid, a) {
    if (this._queue) { this._queue.push([uid, a]); return; } // still restoring the backup
    const m = this.link.members[uid];
    if (!m || !m.cid) return;
    if (!this.members.get(m.cid)?.connected) this._onMembers(this.link.members);
    const mem = this.members.get(m.cid);
    if (!mem || mem.uid !== uid) return;
    this.h.onAction?.(m.cid, a);
  }

  _onView(v) {
    if (this.closed || !v) return;
    if (v.reject) { this.h.onReject?.(v.reject); this.close(); return; }
    if (!('v' in v)) return;
    // A burst of updates (e.g. after reconnecting) becomes one render per frame.
    this._pendingView = v.v;
    if (this._raf) return;
    const flush = () => {
      this._raf = 0;
      const view = this._pendingView;
      this._pendingView = undefined;
      if (!this.closed && view !== undefined && this.role !== 'host') this.h.onState?.(view);
    };
    this._raf = document.visibilityState === 'visible' ? requestAnimationFrame(flush) : setTimeout(flush, 0);
  }
}
