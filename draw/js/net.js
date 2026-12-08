// Room networking for Doodlebop.
//
// The host's browser is the authority. Everyone else connects to it over a
// WebRTC data channel (PeerJS), using the room code to find it. This module
// only moves JSON messages around and keeps connections alive; it knows
// nothing about the game. To swap in another backend (Firebase, a WebSocket
// server...), write a class with the same events and methods.
//
// Events:  status(s)          'host' | 'connected' | 'reconnecting' | 'lost'
//          connected()        client: link to host is (re)open, send hello now
//          message(from, msg) host: from = player id; client: from = 'host'
//          leave(pid)         host: a player's last connection went away
//          promoted(seq)      client became the host after a handoff
//          demoted(seq)       stale host found a newer host and joined it
// Methods: host(code, seq), join(code, pid), send(msg), sendTo(pid, msg),
//          broadcast(msg, exceptPid), destroy()

/* global Peer */

const PREFIX = 'pg-draw-';
export const hostPeerId = (code, seq) => `${PREFIX}${code}-${seq}`;

const PING_MS = 2500;          // host -> clients heartbeat
const CLIENT_TIMEOUT_MS = 16000; // host drops a silent client after this
const HOST_TIMEOUT_MS = 11000;   // client treats a silent host as gone
const HANDOFF_MS = 20000;        // wait this long for the host to come back
const HANDOFF_STEP_MS = 8000;    // extra wait per place in the successor line
const GIVE_UP_MS = 5 * 60000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (let i = 0; i < 4; i++) s += A[Math.floor(Math.random() * A.length)];
  return s;
}

export class Room {
  constructor() {
    this._h = {};
    this.role = null;
    this.code = null;
    this.seq = 0;
    this.peer = null;
    this.entries = new Set(); // host: { conn, pid, last }
    this.hadClients = false;
    this.hostConn = null;
    this.lastHostMsg = 0;
    this.reconnecting = false;
    this.destroyed = false;
    this.successorRank = () => -1; // set by the app: my place in line to become host
    this._timers = [];
    this._hiddenAt = 0;
    this._onVis = () => this._visibility();
    document.addEventListener('visibilitychange', this._onVis);
    window.addEventListener('online', this._onVis);
  }

  on(e, f) { (this._h[e] ||= []).push(f); return this; }
  emit(e, ...a) { (this._h[e] || []).forEach((f) => { try { f(...a); } catch (err) { console.error(err); } }); }

  // ---------- peer plumbing ----------
  _openPeer(id) {
    return new Promise((resolve, reject) => {
      // window.DOODLEBOP_PEER_OPTS lets tests point at a local PeerJS server.
      const opts = { debug: 1, ...(window.DOODLEBOP_PEER_OPTS || {}) };
      const p = id ? new Peer(id, opts) : new Peer(opts);
      let opened = false;
      const t = setTimeout(() => { if (!opened) { p.destroy(); reject(Object.assign(new Error("Couldn't connect. Check your internet and try again."), { type: 'timeout' })); } }, 15000);
      p.on('open', () => { opened = true; clearTimeout(t); resolve(p); });
      p.on('error', (err) => {
        if (!opened) { clearTimeout(t); p.destroy(); reject(err); }
      });
      p.on('connection', (c) => this._onIncoming(p, c));
      p.on('disconnected', () => {
        // Lost the signalling server (common when a phone backgrounds the tab).
        // Existing data channels keep working; re-register so new joins work.
        setTimeout(() => { if (!p.destroyed && p.disconnected) { try { p.reconnect(); } catch { /* retried by watchdog */ } } }, 800);
      });
    });
  }

  _every(ms, fn) { const id = setInterval(fn, ms); this._timers.push(id); }

  _watchdog() {
    // One loop for both roles.
    this._every(PING_MS, () => {
      if (this.destroyed) return;
      const p = this.peer;
      if (p && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch { /* next tick */ } }
      if (this.role === 'host') {
        const now = Date.now();
        for (const e of [...this.entries]) {
          if (now - e.last > CLIENT_TIMEOUT_MS) { try { e.conn.close(); } catch { } this._drop(e); }
          else this._safeSend(e.conn, { t: 'ping' });
        }
        if (this.hadClients && this.entries.size === 0 && document.visibilityState === 'visible') this._probeNewer();
      } else if (this.role === 'client') {
        if (this.hostConn && Date.now() - this.lastHostMsg > HOST_TIMEOUT_MS) this._hostLost();
      }
    });
  }

  _safeSend(conn, msg) { try { if (conn && conn.open) conn.send(msg); } catch (e) { console.warn('send failed', e); } }

  // ---------- host ----------
  async host(code, seq = 0) {
    this.code = code;
    this.seq = seq;
    const p = await this._openPeer(hostPeerId(code, seq));
    this._setPeer(p);
    this.role = 'host';
    if (!this._timers.length) this._watchdog();
    this.emit('status', 'host');
  }

  _setPeer(p) {
    const old = this.peer;
    this.peer = p;
    if (old && old !== p) setTimeout(() => { try { old.destroy(); } catch { } }, 3000);
  }

  _onIncoming(p, conn) {
    if (p !== this.peer || this.role !== 'host') {
      // A stale host id: point the caller at the current host.
      conn.on('open', () => { this._safeSend(conn, { t: 'moved', seq: this.seq }); setTimeout(() => conn.close(), 500); });
      return;
    }
    const e = { conn, pid: null, last: Date.now() };
    conn.on('open', () => { e.last = Date.now(); this.entries.add(e); this.hadClients = true; });
    conn.on('data', (msg) => {
      e.last = Date.now();
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'pong') return;
      if (msg.t === 'hello') {
        if (typeof msg.pid !== 'string') return;
        e.pid = msg.pid;
        for (const o of [...this.entries]) if (o !== e && o.pid === e.pid) { this.entries.delete(o); try { o.conn.close(); } catch { } }
      }
      if (!e.pid) return;
      this.emit('message', e.pid, msg);
    });
    const gone = () => this._drop(e);
    conn.on('close', gone);
    conn.on('error', gone);
  }

  _drop(e) {
    if (!this.entries.has(e)) return;
    this.entries.delete(e);
    if (e.pid && ![...this.entries].some((o) => o.pid === e.pid)) this.emit('leave', e.pid);
  }

  sendTo(pid, msg) { for (const e of this.entries) if (e.pid === pid) this._safeSend(e.conn, msg); }
  broadcast(msg, exceptPid) { for (const e of this.entries) if (e.pid && e.pid !== exceptPid) this._safeSend(e.conn, msg); }
  isOnline(pid) { return [...this.entries].some((e) => e.pid === pid); }

  async _probeNewer() {
    // A host that was away may have been replaced. If a newer host exists, join it.
    if (this._probing || this.role !== 'host') return;
    this._probing = true;
    try {
      const conn = await this._dial(this.peer, this.seq + 1, 4000);
      if (this.role !== 'host') { conn.close(); return; }
      for (const e of [...this.entries]) { try { e.conn.close(); } catch { } }
      this.entries.clear();
      this.role = 'client';
      this.seq += 1;
      this.emit('demoted', this.seq);
      this._attachHost(conn);
    } catch { /* no newer host: we are still it */ } finally { this._probing = false; }
  }

  // ---------- client ----------
  async join(code, pid) {
    this.code = code;
    this.pid = pid;
    this.role = 'client';
    this._setPeer(await this._openPeer(null));
    if (!this._timers.length) this._watchdog();
    // The room may have changed hosts already, so try the first few host slots at once.
    try { this._attachHost(await this._dialAny([0, 1, 2, 3], 8000)); } catch (e) {
      this.role = null;
      throw Object.assign(new Error('Room not found'), { type: 'peer-unavailable' });
    }
  }

  // Dial several host slots in parallel; resolve with the first that opens.
  _dialAny(seqs, timeout) {
    let won = false;
    return Promise.any(seqs.map((s) => this._dial(this.peer, s, timeout).then((c) => {
      if (won) { try { c.close(); } catch { } throw new Error('late'); }
      won = true; return c;
    })));
  }

  // Connect to host slot `seq`; resolves with an open connection.
  _dial(peer, seq, timeout) {
    return new Promise((resolve, reject) => {
      const id = hostPeerId(this.code, seq);
      let done = false;
      let conn;
      const finish = (err) => {
        if (done) return;
        done = true;
        clearTimeout(t);
        peer.off('error', onErr);
        if (err) { try { conn && conn.close(); } catch { } reject(err); } else resolve(conn);
      };
      const onErr = (err) => { if (err && err.type === 'peer-unavailable' && String(err.message || '').includes(id)) finish(err); };
      peer.on('error', onErr);
      const t = setTimeout(() => finish(Object.assign(new Error('timeout'), { type: 'timeout' })), timeout);
      try { conn = peer.connect(id, { reliable: true, serialization: 'json' }); } catch (e) { finish(e); return; }
      if (!conn) { finish(new Error('no connection')); return; }
      conn._seq = seq;
      conn.on('open', () => finish());
      conn.on('error', (e) => finish(e));
    });
  }

  _attachHost(conn) {
    this.hostConn = conn;
    this.seq = conn._seq ?? this.seq;
    this.lastHostMsg = Date.now();
    this.reconnecting = false;
    conn.on('data', (msg) => {
      if (conn !== this.hostConn) return;
      this.lastHostMsg = Date.now();
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'ping') { this._safeSend(conn, { t: 'pong' }); return; }
      if (msg.t === 'moved') { this.seq = msg.seq; this._hostLost(true); return; }
      this.emit('message', 'host', msg);
    });
    conn.on('close', () => { if (conn === this.hostConn) this._hostLost(); });
    this.emit('status', 'connected');
    this.emit('connected');
  }

  send(msg) { this._safeSend(this.hostConn, msg); }

  _hostLost(fast) {
    if (this.role !== 'client' || this.reconnecting || this.destroyed) return;
    const c = this.hostConn;
    this.hostConn = null;
    try { c && c.close(); } catch { }
    this.reconnecting = true;
    this.emit('status', 'reconnecting');
    this._reconnectLoop(fast);
  }

  async _reconnectLoop() {
    const lostAt = Date.now();
    while (this.role === 'client' && !this.destroyed && !this.hostConn) {
      if (!this.peer || this.peer.destroyed) {
        try { this._setPeer(await this._openPeer(null)); } catch { await sleep(2000); continue; }
      } else if (this.peer.disconnected) {
        try { this.peer.reconnect(); } catch { }
        await sleep(1500);
        if (this.peer.disconnected) {
          try { this._setPeer(await this._openPeer(null)); } catch { await sleep(2000); continue; }
        }
      }
      // Try the current host and the next slot, so we follow a handoff if one happened.
      try { const c = await this._dialAny([this.seq, this.seq + 1], 6000); if (this.role === 'client' && !this.hostConn) { this._attachHost(c); return; } c.close(); return; } catch { }
      const waited = Date.now() - lostAt;
      const rank = this.successorRank();
      if (rank >= 0 && waited > HANDOFF_MS + rank * HANDOFF_STEP_MS) {
        if (await this._promote()) return;
      }
      if (waited > GIVE_UP_MS) { this.reconnecting = false; this.emit('status', 'lost'); return; }
      await sleep(1200);
    }
  }

  async _promote() {
    const seq = this.seq + 1;
    try {
      const p = await this._openPeer(hostPeerId(this.code, seq));
      this._setPeer(p);
      this.seq = seq;
      this.role = 'host';
      this.reconnecting = false;
      this.entries.clear();
      this.hadClients = true;
      this.emit('status', 'host');
      this.emit('promoted', seq);
      return true;
    } catch (e) {
      // Someone else got there first; follow them.
      if (e && e.type === 'unavailable-id') this.seq = seq;
      return false;
    }
  }

  _visibility() {
    if (document.visibilityState === 'hidden') { this._hiddenAt = Date.now(); return; }
    const p = this.peer;
    if (p && !p.destroyed && p.disconnected) { try { p.reconnect(); } catch { } }
    if (this.role === 'client' && this.hostConn && Date.now() - this.lastHostMsg > 4000) this._hostLost(true);
    if (this.role === 'host' && this._hiddenAt && Date.now() - this._hiddenAt > 8000) this._probeNewer();
  }

  destroy() {
    this.destroyed = true;
    this.role = null;
    this._timers.forEach(clearInterval);
    document.removeEventListener('visibilitychange', this._onVis);
    window.removeEventListener('online', this._onVis);
    try { this.hostConn && this.hostConn.close(); } catch { }
    for (const e of this.entries) { try { e.conn.close(); } catch { } }
    try { this.peer && this.peer.destroy(); } catch { }
  }
}
