// Room layer for the games, on the shared Firebase party core (fire.js).
//
// Online games always run inside a party (see /party/): the party code is the
// room code, only players the host let in can join, and when the host picks
// another game every page follows. The host's browser runs the game: players
// send actions, the host applies them and writes each player's own view.
//
// Host handoff: the host writes a backup of the game with every update. If
// the host is gone for ~20s, the next player in line takes over with that
// backup; a host that comes back simply rejoins as a player.

import { Link, partyUrl, gameUrl, normalizePartyCode, shareUrl } from './fire.js';
export { readOnce } from './fire.js';

export const normalizeCode = normalizePartyCode;

export function makeCode(n = 6) {
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const b = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(b, (x) => A[x % A.length]).join('');
}

export function getClientId() {
  let id = localStorage.getItem('pg_cid');
  if (!id) {
    id = 'c' + makeCode(10).toLowerCase();
    localStorage.setItem('pg_cid', id);
  }
  return id;
}

/** Who won, for the night leaderboard: "You & Ann" on this player's screen is ['Sunny', 'Ann']. */
export const winnerNames = (shown, me) => String(shown).split(' & ').map((n) => (n === 'You' || n === 'You!' ? me : n));

const never = () => new Promise(() => {});

/** The backup of a game, stamped with this device's clock so another host can line its times up. */
export const stampClock = (hs) => ({ ...hs, clock: Date.now() });

/**
 * A new host picks up a backup: move the game's saved times onto this device's clock,
 * so a turn doesn't end early (or hang) because two phones disagree about the time.
 * paths: the time fields in state.game, such as ['turnStartedAt', 'auction.ends']. Event times move too.
 */
export function rebaseClock(state, paths) {
  const shift = state.clock ? Date.now() - state.clock : 0;
  delete state.clock;
  const g = state.game;
  if (!g || !shift) return;
  for (const path of paths) {
    const keys = path.split('.'), last = keys.pop();
    const o = keys.reduce((x, k) => x?.[k], g);
    if (o?.[last]) o[last] += shift;
  }
  for (const ev of g.events || []) if (ev.at) ev.at += shift;
}

export class Room {
  /**
   * opts: { game, code, name, handlers }
   * handlers (all optional):
   *   host side:  onAction(cid, action), getView(cid), exportState(), onJoin(cid, name), onLeave(cid), canJoin(cid),
   *               onFresh() (host of a brand-new round: set up fresh state)
   *   client side: onState(view), onReject(reason)
   *   both:       onStatus({level, text}), onRole(role), onPromote(state, {resumed}), onDemote()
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
    this.navigating = false;
    this._sent = new Map(); // uid -> last view string written
    this._rejected = new Set();
    this._ready = false;
    this._onWin = (e) => this._win(e.detail?.name);
    window.addEventListener('pg:win', this._onWin);
    this.link = new Link({
      code: this.code, chan: this.game, cid: this.cid, name: this.name,
      h: {
        role: (role, old) => this._onRole(role, old),
        meta: (m) => this._onMeta(m),
        members: (m) => this._onMembers(m),
        inbox: (uid, a) => this._onInbox(uid, a),
        view: (v) => this._onView(v),
        status: (st) => this._onStatus(st),
        gone: () => this.go(partyUrl(this.code)),
        beforeHandoff: () => { this._sent.clear(); this._lastState = null; this.broadcast(); },
      },
    });
  }

  get epoch() { return this.link.epoch; }
  get round() { return this.link.round; }
  get isHost() { return this.role === 'host'; }

  /** Online rooms are parties now: start one on the party page. */
  static async create() {
    location.assign(partyUrl());
    return never();
  }

  static async join(opts) {
    const r = new Room(opts);
    r._status('warn', 'Connecting…');
    let ok;
    try { ok = await r.link.enter(); } catch (e) { r.close(); throw e; }
    if (!ok) {
      // Not let in yet (or no such party): the party page asks the host.
      r.close();
      location.assign(partyUrl(r.code));
      return never();
    }
    const game = r.link.meta?.game;
    if (game !== r.game) { r.go(gameUrl(game || 'lobby', r.code)); return never(); }
    if (r.role === 'host') {
      const state = await r.link.readState();
      if (state) r.h.onPromote?.(state, { resumed: true });
      else r.h.onFresh?.(r.code);
    }
    // Start greeting players once the caller has set up its own state.
    setTimeout(() => { r._ready = true; r._onMembers(r.link.members); }, 0);
    return r;
  }

  static resume(opts) { return Room.join(opts); }

  shareUrl() { return shareUrl(this.code); }

  /** Go to another page of the party, without the "leave this page?" prompt. */
  go(url) {
    this.navigating = true;
    this.close();
    location.assign(url);
  }

  /** Leave this game for the party lobby. The host takes everyone back. */
  exitToParty() {
    if (this.navigating) return true;
    if (this.role === 'host') {
      this.navigating = true;
      this.link.setGame('lobby').finally(() => this.go(partyUrl(this.code)));
    } else {
      this.go(partyUrl(this.code));
    }
    return true;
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
      try { s = JSON.stringify(this.h.getView(cid)); } catch (e) { console.warn('[net] view', e); continue; }
      if (this._sent.get(m.uid) !== s) { views[m.uid] = { v: JSON.parse(s) }; this._sent.set(m.uid, s); }
    }
    let state;
    if (this.h.exportState) {
      let s;
      try { s = JSON.stringify(this.h.exportState()); } catch {}
      if (s && s !== this._lastState) { this._lastState = s; state = JSON.parse(s); }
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
    window.removeEventListener('pg:win', this._onWin);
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

  _onMeta(m) {
    if (this.closed || this.navigating || !this._ready) return;
    if (m.game !== this.game) this.go(gameUrl(m.game, this.code));
  }

  _win(name) {
    if (this.role !== 'host' || this.closed || !name) return;
    if (Date.now() - (this._wonAt || 0) < 8000) return;
    this._wonAt = Date.now();
    this.link.reportWin(winnerNames(name, this.name));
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
      if (state) this.h.onPromote?.(state, { resumed: false });
      else this.h.onFresh?.(this.code);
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
      if (prev && prev.uid !== uid && (prev.connected || !m.online)) continue;
      if (m.online && !prev?.connected) {
        if (!prev && this.h.canJoin && !this.h.canJoin(m.cid)) {
          this._rejected.add(uid);
          this.link.writeViews({ [uid]: { reject: 'A game is already running. You can join the next one.' } });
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
      }
    }
    // Removed from the party by the host.
    for (const [cid, m] of this.members) {
      if (m.connected && !all?.[m.uid]) { m.connected = false; this.h.onLeave?.(cid); changed = true; }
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

  _onView(o) {
    if (this.closed || !o) return;
    if (o.reject) {
      try { sessionStorage.setItem('pg_wait', `${this.code}:${this.round}`); } catch {}
      this.h.onReject?.(o.reject);
      if (!this.navigating) this.go(partyUrl(this.code));
      return;
    }
    if (!('v' in o)) return;
    // A burst of updates (e.g. after reconnecting) becomes one render per frame.
    this._pendingView = o.v;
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
