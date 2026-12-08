// Shared room layer for Party Games, built on PeerJS (WebRTC).
//
// The host is the authority. Its PeerJS id is derived from the room code and
// an "epoch": pgx1-<game>-<code>-<epoch>. Clients connect to it by code.
//
// Staying alive on phones:
//  * the host pings every 2.5s; clients reconnect on their own when pings stop
//    or when the page becomes visible again;
//  * the host sends a full-state backup to the next two players in line;
//  * if the host stays gone, the first player in line claims epoch+1 and
//    becomes host with the backup, and everyone else follows it there;
//  * a returning host checks for a newer epoch and rejoins as a player.
//
// The API is deliberately small (create/join/resume, send, broadcast) so a
// different transport (e.g. Firebase) can replace this file later.

const PFX = 'pgx1';
const ALPH = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PING_MS = 2500;
const LOST_MS = 7000;
const PROMOTE_MS = 18000;
const PROMOTE_STEP_MS = 15000;
const DROP_MS = 12000;

export const peerIdFor = (game, code, epoch) => `${PFX}-${game}-${code}-${epoch}`.toLowerCase();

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function newPeer(id) {
  return new Promise((resolve, reject) => {
    const opts = { debug: 1, ...(window.PG_PEER_OPTS || {}) };
    const p = id ? new window.Peer(id, opts) : new window.Peer(opts);
    const to = setTimeout(() => { fail(new Error("Couldn't connect. Check your internet and try again.")); }, 12000);
    const fail = (e) => { clearTimeout(to); try { p.destroy(); } catch {} reject(e); };
    p.once('open', () => { clearTimeout(to); p.off('error', onErr); resolve(p); });
    const onErr = (e) => fail(e);
    p.on('error', onErr);
  });
}

function connectTo(peer, target, ms = 6000) {
  return new Promise((resolve, reject) => {
    let done = false;
    const conn = peer.connect(target, { reliable: true, serialization: 'json' });
    const finish = (err) => {
      if (done) return;
      done = true;
      clearTimeout(to);
      peer.off('error', onPeerErr);
      if (err) { try { conn.close(); } catch {} reject(err); } else resolve(conn);
    };
    const onPeerErr = (e) => {
      if (e && e.type === 'peer-unavailable' && String(e.message || '').toLowerCase().includes(target)) finish(new Error('unavailable'));
    };
    peer.on('error', onPeerErr);
    const to = setTimeout(() => finish(new Error('timeout')), ms);
    conn.once('open', () => finish());
    conn.once('error', (e) => finish(e || new Error('conn error')));
  });
}

/** Try several epochs at once; resolve with the highest that answers. */
async function connectBest(peer, game, code, epochs, ms) {
  const tries = epochs.map((e) => connectTo(peer, peerIdFor(game, code, e), ms).then((conn) => ({ conn, epoch: e })));
  const results = await Promise.allSettled(tries);
  const ok = results.filter((r) => r.status === 'fulfilled').map((r) => r.value).sort((a, b) => b.epoch - a.epoch);
  ok.slice(1).forEach((r) => { try { r.conn.close(); } catch {} });
  return ok[0] || null;
}

async function ensurePeerOpen(peer) {
  if (!peer || peer.destroyed) return newPeer();
  if (peer.open && !peer.disconnected) return peer;
  if (peer.disconnected) {
    try { peer.reconnect(); } catch {}
    for (let i = 0; i < 25 && peer.disconnected; i++) await sleep(200);
  }
  if (peer.disconnected || peer.destroyed) { try { peer.destroy(); } catch {} return newPeer(); }
  return peer;
}

export class Room {
  /**
   * opts: { game, code, name, handlers }
   * handlers (all optional except where noted):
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
    this.epoch = 0;
    this.role = null;
    this.peer = null;
    this.conn = null;
    this.members = new Map();
    this.line = [];
    this.backup = null;
    this.lastSeen = 0;
    this.closed = false;
    this._busy = false;
    this._hiddenAt = 0;
    this._vis = () => this._onVisibility();
    document.addEventListener('visibilitychange', this._vis);
    window.addEventListener('online', this._vis);
  }

  static async create(opts) {
    for (let i = 0; i < 4; i++) {
      const code = opts.code ? normalizeCode(opts.code) : makeCode();
      try {
        const peer = await newPeer(peerIdFor(opts.game, code, 0));
        const r = new Room({ ...opts, code });
        r._becomeHost(peer, 0);
        return r;
      } catch (e) {
        if (e.type !== 'unavailable-id' || opts.code) throw e;
      }
    }
    throw new Error('Could not create a room. Try again.');
  }

  static async join(opts) {
    const r = new Room(opts);
    r._status('warn', 'Connecting…');
    const peer = await newPeer();
    const best = await connectBest(peer, r.game, r.code, [0, 1, 2, 3, 4], 8000);
    if (!best) { peer.destroy(); r.close(); throw new Error(`Room ${r.code} not found. Check the code, or ask the host to open the game.`); }
    r._becomeClient(peer, best.conn, best.epoch);
    return r;
  }

  /** Re-open a room this device was hosting (after a reload). Ends as host or client. */
  static async resume(opts) {
    const r = new Room(opts);
    const ep = opts.epoch || 0;
    r._status('warn', 'Reopening room…');
    const tmp = await newPeer();
    const newer = await connectBest(tmp, r.game, r.code, [ep + 1, ep + 2], 4000);
    if (newer) { r._becomeClient(tmp, newer.conn, newer.epoch); return r; }
    for (let i = 0; i < 5; i++) {
      try {
        const peer = await newPeer(peerIdFor(r.game, r.code, ep));
        tmp.destroy();
        r._becomeHost(peer, ep);
        return r;
      } catch (e) {
        if (e.type !== 'unavailable-id') break;
        await sleep(2500);
      }
    }
    const any = await connectBest(tmp, r.game, r.code, [ep, ep + 1, ep + 2], 6000);
    if (any) { r._becomeClient(tmp, any.conn, any.epoch); return r; }
    tmp.destroy();
    r.close();
    throw new Error('Could not reopen the room.');
  }

  get isHost() { return this.role === 'host'; }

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
    else if (this.conn && this.conn.open) this.conn.send({ t: 'act', a: action });
  }

  /** Host: push fresh views to every connected player, and a backup to the line. */
  broadcast() {
    if (this.role !== 'host') return;
    for (const [cid, m] of this.members) {
      if (!m.connected || !m.conn?.open) continue;
      try { m.conn.send({ t: 'state', view: this.h.getView(cid) }); } catch {}
    }
    this._sendBackups();
  }

  /** Host: list of {cid, name, connected} in join order. */
  memberList() {
    return [...this.members.entries()].map(([cid, m]) => ({ cid, name: m.name, connected: m.connected }));
  }

  close() {
    this.closed = true;
    clearInterval(this._timer);
    document.removeEventListener('visibilitychange', this._vis);
    window.removeEventListener('online', this._vis);
    try { this.conn?.close(); } catch {}
    for (const m of this.members.values()) try { m.conn?.close(); } catch {}
    try { this.peer?.destroy(); } catch {}
  }

  // ---------- internals ----------

  _status(level, text) { this.statusInfo = { level, text }; this.h.onStatus?.({ level, text }); }

  _setRole(role) { this.role = role; this.h.onRole?.(role); }

  _becomeHost(peer, epoch) {
    clearInterval(this._timer);
    this.peer = peer;
    this.epoch = epoch;
    this.conn = null;
    this._setRole('host');
    peer.on('connection', (c) => this._hostConn(c));
    peer.on('disconnected', () => {
      if (this.closed || this.peer !== peer) return;
      this._status('warn', 'Reconnecting…');
      setTimeout(() => { if (!peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch {} }, 800);
    });
    peer.on('open', () => { if (this.peer === peer) this._status('ok', 'Hosting'); });
    peer.on('error', (e) => { if (e.type !== 'peer-unavailable') console.warn('[net host]', e.type, e.message); });
    this._timer = setInterval(() => this._hostTick(), PING_MS);
    this._status('ok', 'Hosting');
  }

  _hostConn(c) {
    c.on('data', (m) => {
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        if (m.game !== this.game || !m.cid) { c.close(); return; }
        const old = this.members.get(m.cid);
        if (!old && this.h.canJoin && !this.h.canJoin(m.cid)) {
          c.send({ t: 'reject', reason: 'This room is full.' });
          setTimeout(() => c.close(), 500);
          return;
        }
        if (old?.conn && old.conn !== c) try { old.conn.close(); } catch {}
        c._cid = m.cid;
        this.members.set(m.cid, { conn: c, name: String(m.name || 'Player').slice(0, 16), connected: true, lastPong: Date.now(), joinedAt: old?.joinedAt ?? Date.now() });
        this._ping(m.cid);
        this.h.onJoin?.(m.cid, this.members.get(m.cid).name);
        this.broadcast();
      } else if (c._cid && this.members.get(c._cid)?.conn === c) {
        const mem = this.members.get(c._cid);
        mem.lastPong = Date.now();
        if (m.t === 'act') this.h.onAction?.(c._cid, m.a);
      }
    });
    const drop = () => this._hostDrop(c);
    c.on('close', drop);
    c.on('error', drop);
  }

  _hostDrop(c) {
    const m = c._cid && this.members.get(c._cid);
    if (!m || m.conn !== c) return;
    m.connected = false;
    m.conn = null;
    this.h.onLeave?.(c._cid);
    this.broadcast();
  }

  _computeLine() {
    return [...this.members.entries()]
      .filter(([, m]) => m.connected)
      .sort((a, b) => a[1].joinedAt - b[1].joinedAt)
      .map(([cid]) => cid);
  }

  _ping(only) {
    const msg = { t: 'ping', epoch: this.epoch, host: this.cid, line: this.line };
    for (const [cid, m] of this.members) {
      if (only && cid !== only) continue;
      if (m.connected && m.conn?.open) try { m.conn.send(msg); } catch {}
    }
  }

  _sendBackups() {
    if (!this.h.exportState) return;
    const state = this.h.exportState();
    const msg = { t: 'backup', epoch: this.epoch, state };
    for (const cid of this.line.slice(0, 2)) {
      const m = this.members.get(cid);
      if (m?.connected && m.conn?.open) try { m.conn.send(msg); } catch {}
    }
  }

  _hostTick() {
    const now = Date.now();
    for (const [, m] of this.members) {
      if (m.connected && now - m.lastPong > DROP_MS) { const c = m.conn; try { c?.close(); } catch {} if (c) this._hostDrop(c); }
    }
    const line = this._computeLine();
    const changed = line.join() !== this.line.join();
    this.line = line;
    this._ping();
    if (changed) this._sendBackups();
    if (this.peer && !this.peer.disconnected) this._status('ok', 'Hosting');
  }

  _becomeClient(peer, conn, epoch) {
    clearInterval(this._timer);
    if (this.peer && this.peer !== peer) try { this.peer.destroy(); } catch {}
    this.peer = peer;
    this.members.clear();
    this.epoch = epoch;
    this._setRole('client');
    if (!peer._pgWired) {
      peer._pgWired = true;
      peer.on('disconnected', () => { if (!peer.destroyed && !this.closed) setTimeout(() => { try { if (peer.disconnected) peer.reconnect(); } catch {} }, 800); });
      peer.on('error', (e) => { if (e.type !== 'peer-unavailable') console.warn('[net client]', e.type, e.message); });
    }
    this._wireClientConn(conn);
    this._timer = setInterval(() => this._clientTick(), 1000);
  }

  _wireClientConn(conn) {
    if (this.conn && this.conn !== conn) try { this.conn.close(); } catch {}
    this.conn = conn;
    this.lastSeen = Date.now();
    conn.on('data', (m) => {
      if (this.conn !== conn || !m) return;
      this.lastSeen = Date.now();
      if (m.t === 'state') { this.h.onState?.(m.view); this._status('ok', 'Connected'); }
      else if (m.t === 'ping') { this.line = m.line || []; this.hostCid = m.host; try { conn.send({ t: 'pong' }); } catch {} this._status('ok', 'Connected'); }
      else if (m.t === 'backup') { this.backup = m.state; }
      else if (m.t === 'reject') { this.h.onReject?.(m.reason); this.close(); }
    });
    conn.on('close', () => { if (this.conn === conn) this.lastSeen = Math.min(this.lastSeen, Date.now() - LOST_MS); });
    conn.send({ t: 'hello', game: this.game, cid: this.cid, name: this.name });
  }

  _clientTick() {
    if (this.closed || this.role !== 'client' || this._busy) return;
    const gap = Date.now() - this.lastSeen;
    if (gap < LOST_MS) return;
    const pos = this.line.indexOf(this.cid);
    if (pos >= 0 && this.backup && gap > PROMOTE_MS + pos * PROMOTE_STEP_MS) { this._promote(); return; }
    this._status('warn', gap > PROMOTE_MS ? 'Host is away. Waiting…' : 'Reconnecting…');
    this._reconnect();
  }

  async _reconnect() {
    if (this._busy) return;
    this._busy = true;
    try {
      const peer = await ensurePeerOpen(this.peer);
      if (peer !== this.peer) { peer._pgWired = false; this.peer = peer; this._becomeClientPeerOnly(peer); }
      const best = await connectBest(peer, this.game, this.code, [this.epoch, this.epoch + 1, this.epoch + 2], 5000);
      if (best && this.role === 'client' && !this.closed) { this.epoch = best.epoch; this._wireClientConn(best.conn); }
    } catch (e) {
      console.warn('[net] reconnect failed', e);
    } finally {
      this._busy = false;
    }
  }

  _becomeClientPeerOnly(peer) {
    peer._pgWired = true;
    peer.on('disconnected', () => { if (!peer.destroyed && !this.closed) setTimeout(() => { try { if (peer.disconnected) peer.reconnect(); } catch {} }, 800); });
    peer.on('error', (e) => { if (e.type !== 'peer-unavailable') console.warn('[net client]', e.type, e.message); });
  }

  async _promote() {
    this._busy = true;
    const next = this.epoch + 1;
    this._status('warn', 'Host left. Taking over as host…');
    try {
      const peer = await ensurePeerOpen(this.peer);
      this.peer = peer;
      const existing = await connectBest(peer, this.game, this.code, [next, next + 1], 4000);
      if (existing) { this.epoch = existing.epoch; this._wireClientConn(existing.conn); return; }
      const hostPeer = await newPeer(peerIdFor(this.game, this.code, next));
      try { this.conn?.close(); } catch {}
      try { peer.destroy(); } catch {}
      const state = this.backup;
      this.backup = null;
      this.members.clear();
      this.line = [];
      this._becomeHost(hostPeer, next);
      this.h.onPromote?.(state);
      this.broadcast();
    } catch (e) {
      console.warn('[net] promote failed', e);
    } finally {
      this._busy = false;
    }
  }

  async _demoteTo(epoch) {
    this._status('warn', 'Rejoining as a player…');
    clearInterval(this._timer);
    for (const m of this.members.values()) try { m.conn?.close(); } catch {}
    this.members.clear();
    try { this.peer?.destroy(); } catch {}
    this.peer = null;
    this.h.onDemote?.();
    const peer = await newPeer();
    const best = await connectBest(peer, this.game, this.code, [epoch, epoch + 1], 6000);
    if (best) this._becomeClient(peer, best.conn, best.epoch);
    else { this._becomeClient(peer, { on() {}, send() {}, close() {}, open: false }, epoch); }
  }

  async _onVisibility() {
    if (this.closed) return;
    if (document.visibilityState === 'hidden') { this._hiddenAt = Date.now(); return; }
    const away = this._hiddenAt ? Date.now() - this._hiddenAt : 0;
    this._hiddenAt = 0;
    if (this.role === 'client') {
      if (Date.now() - this.lastSeen > 3000) this._reconnect();
      return;
    }
    if (this.role === 'host' && !this._busy) {
      this._busy = true;
      try {
        const peer = await ensurePeerOpen(this.peer);
        if (peer !== this.peer) {
          // Lost our id; someone else may have it. Rejoin as a player.
          try { peer.destroy(); } catch {}
          this._busy = false;
          await this._demoteTo(this.epoch + 1);
          return;
        }
        if (away > 8000) {
          const newer = await connectBest(peer, this.game, this.code, [this.epoch + 1], 3500);
          if (newer) { try { newer.conn.close(); } catch {} this._busy = false; await this._demoteTo(newer.epoch); return; }
        }
        this._hostTick();
      } finally {
        this._busy = false;
      }
    }
  }
}
