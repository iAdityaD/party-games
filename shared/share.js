// Share a room without leaving the page, show a QR code, and keep the screen awake.
import qrcode from './vendor/qrcode.mjs';

export async function shareLink(url, title = 'Join my game') {
  if (navigator.share) {
    try { await navigator.share({ title, text: `${title}: `, url }); return 'shared'; }
    catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
  }
  return (await copyText(url)) ? 'copied' : 'failed';
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }
}

export function qrSvg(text, cell = 4) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}

let lock = null;
let wanted = false;
async function grab() {
  if (!wanted || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } catch {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && wanted && !lock) grab(); });

/** Keep the screen on while a room is open (stops phones from sleeping mid-game). */
export function keepAwake(on = true) {
  wanted = on;
  if (on) grab();
  else if (lock) { lock.release().catch(() => {}); lock = null; }
}
