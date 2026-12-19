// Offline play in the Android and iOS apps: phones next to each other talk
// over Bluetooth and Wi-Fi (Google Nearby Connections), with no internet.
//
// This file is the radio link. The native plugin (app/plugins/pg-nearby)
// keeps the links up while pages load, and queues everything that arrives.
// A page reads that queue with pull({after}); the plugin forgets an event only
// once a page has said it handled it, so nothing is lost while moving between
// the party room and a game.
//
// On the website there is no plugin, and available() is false.

const SEQ_KEY = 'pg_nb_seq';
const FOUND_KEY = 'pg_nb_found';
const CHUNK = 12000; // characters per radio message (the radio takes up to 32 KB)
export const PROTO = 'PG1';

const cap = () => (typeof window !== 'undefined' ? window.Capacitor : null);

/** True inside the Android or iOS app. */
export function isApp() {
  const c = cap();
  return !!(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform());
}

/** True when this device can play nearby (the app, with the radio plugin). */
export function available() {
  const c = cap();
  return isApp() && !!(c.isPluginAvailable ? c.isPluginAvailable('PgNearby') : true);
}

let plugin = null;
function P() {
  if (!plugin) plugin = cap().registerPlugin('PgNearby');
  return plugin;
}

// ---------- event pump ----------

const handlers = new Set();
let started = false;
let pulling = false;
let again = false;
const store = (() => { try { return window.sessionStorage; } catch { return null; } })();
let lastSeq = Number(store?.getItem(SEQ_KEY) || 0);
const parts = new Map(); // endpoint -> {id, n, got: []}

/** Nearby parties seen lately: endpoint -> { code, host, at }. */
export const found = new Map(Object.entries(safeJson(store?.getItem(FOUND_KEY)) || {}));
function saveFound() {
  try { store.setItem(FOUND_KEY, JSON.stringify(Object.fromEntries(found))); } catch {}
}

function safeJson(s) { try { return JSON.parse(s); } catch { return null; } }

/** Party info as advertised: "PG1|CODE|Host name". */
export function hostInfo(code, name) { return [PROTO, code, String(name || 'Host').replace(/\|/g, ' ').slice(0, 16)].join('|'); }
export function parseHostInfo(info) {
  const [p, code, host] = String(info || '').split('|');
  return p === PROTO && code ? { code, host: host || 'Host' } : null;
}

/** Listen to radio events: fn({type, id, info, data}). type: found|lost|connected|disconnected|failed|msg. */
export function on(fn) {
  handlers.add(fn);
  start();
  return () => handlers.delete(fn);
}

function start() {
  if (started || !available()) return;
  started = true;
  P().addListener('wake', () => pump());
  // A fallback in case a wake-up was missed while the page was busy.
  setInterval(pump, 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pump(); });
  pump();
}

async function pump() {
  if (pulling) { again = true; return; }
  pulling = true;
  try {
    do {
      again = false;
      let r = await P().pull({ after: lastSeq });
      // The app was restarted: the plugin counts from zero again.
      if (typeof r.seq === 'number' && r.seq < lastSeq) { lastSeq = 0; r = await P().pull({ after: 0 }); }
      for (const e of r.events || []) {
        if (e.seq <= lastSeq) continue;
        lastSeq = e.seq;
        handle(e);
      }
      try { store.setItem(SEQ_KEY, String(lastSeq)); } catch {}
    } while (again);
  } catch (e) {
    console.warn('[nearby] pull', e);
  } finally {
    pulling = false;
  }
}

function handle(e) {
  if (e.type === 'found') {
    const p = parseHostInfo(e.info);
    if (p) { found.set(e.id, { ...p, at: Date.now() }); saveFound(); }
  } else if (e.type === 'lost') {
    if (found.delete(e.id)) saveFound();
  } else if (e.type === 'msg') {
    const text = join(e.id, e.data);
    if (text === null) return;
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    e = { ...e, msg };
  } else if (e.type === 'disconnected') {
    parts.delete(e.id);
  }
  for (const fn of handlers) {
    try { fn(e); } catch (err) { console.warn('[nearby] handler', err); }
  }
}

// Big messages travel in parts: "~id|i|n|text". Parts of one message arrive in order.
function join(from, data) {
  if (typeof data !== 'string') return null;
  if (data[0] !== '~') return data;
  const a = data.indexOf('|'), b = data.indexOf('|', a + 1), c = data.indexOf('|', b + 1);
  if (a < 0 || b < 0 || c < 0) return null;
  const id = data.slice(1, a), i = +data.slice(a + 1, b), n = +data.slice(b + 1, c);
  let p = parts.get(from);
  if (!p || p.id !== id || i === 0) { p = { id, n, got: [] }; parts.set(from, p); }
  p.got[i] = data.slice(c + 1);
  if (p.got.filter((x) => x !== undefined).length < n) return null;
  parts.delete(from);
  return p.got.join('');
}

let msgId = 0;
/** Send one message (any JSON value) to one or more endpoints. */
export function send(to, msg) {
  const ids = Array.isArray(to) ? to : [to];
  if (!ids.length) return;
  const text = JSON.stringify(msg);
  if (text.length <= CHUNK) { P().send({ to: ids, data: text }).catch(() => {}); return; }
  const id = (++msgId).toString(36) + Math.random().toString(36).slice(2, 6);
  const n = Math.ceil(text.length / CHUNK);
  for (let i = 0; i < n; i++) P().send({ to: ids, data: `~${id}|${i}|${n}|${text.slice(i * CHUNK, (i + 1) * CHUNK)}` }).catch(() => {});
}

// ---------- radio control ----------

export async function ensurePermissions() {
  try { return !!(await P().ensurePermissions()).granted; } catch { return false; }
}
export const advertise = (code, name) => P().advertise({ info: hostInfo(code, name) });
export const stopAdvertising = () => P().stopAdvertising().catch(() => {});
export const discover = () => P().discover();
export const stopDiscovery = () => P().stopDiscovery().catch(() => {});
export const connect = (id, name) => P().connect({ id, info: [PROTO, String(name || 'Player').slice(0, 16)].join('|') });
export const disconnect = (id) => P().disconnect({ id }).catch(() => {});
export const status = () => P().status();
export async function reset() {
  found.clear(); saveFound();
  try { await P().reset(); } catch {}
}
