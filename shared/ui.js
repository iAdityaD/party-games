// Small UI pieces every game page shares, so none of them falls back to the
// browser's own alert, confirm or prompt boxes.
//
//   toast(text, ms)        a short note at the top of the screen (#toasts)
//   ask({ ... })           an in-page yes/no pop-up; resolves true or false
//   connectingHtml(code)   the screen shown while a page joins its party

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** A short note at the top of the screen. */
export function toast(text, ms = 2400) {
  const box = document.getElementById('toasts');
  if (!box) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

let open = null;

/**
 * A yes/no pop-up drawn in the game's own style. Resolves true for yes.
 * o: { title, text, yes = 'OK', no = 'Cancel', danger = false, icon = '' }
 * The card uses the page's .modal and .btn styles, so each game's theme applies.
 */
export function ask(o = {}) {
  open?.(false);
  return new Promise((resolve) => {
    const bg = document.createElement('div');
    bg.className = 'dlg-bg';
    bg.innerHTML = `<div class="modal panel col dlg" role="alertdialog" aria-modal="true" aria-labelledby="dlgT">
      ${o.icon ? `<div class="dlg-ic" aria-hidden="true">${esc(o.icon)}</div>` : ''}
      <h3 id="dlgT">${esc(o.title || 'Are you sure?')}</h3>
      ${o.text ? `<p class="dlg-tx">${esc(o.text)}</p>` : ''}
      <div class="dlg-btns">
        <button type="button" class="btn ${o.danger ? 'danger' : 'primary'}" data-dlg="1">${esc(o.yes || 'OK')}</button>
        <button type="button" class="btn ghost" data-dlg="0">${esc(o.no || 'Cancel')}</button>
      </div></div>`;
    const done = (v) => {
      if (open !== done) return;
      open = null;
      document.removeEventListener('keydown', key, true);
      bg.remove();
      resolve(v);
    };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(false); } };
    bg.addEventListener('click', (e) => {
      e.stopPropagation();
      const b = e.target.closest('[data-dlg]');
      if (b) done(b.dataset.dlg === '1');
      else if (e.target === bg) done(false);
    });
    document.addEventListener('keydown', key, true);
    open = done;
    document.body.appendChild(bg);
    bg.querySelector('[data-dlg="1"]').focus({ preventScroll: true });
  });
}

const LEAVE_TEXT = {
  solo: 'This game ends when you leave.',
  host: "You're hosting, so this ends the game and takes everyone back to the party.",
  client: 'The game goes on without you, and a bot can take your turns.',
};
/** Asked before leaving a game that is still going. mode: 'solo' (also pass and play), 'host' or 'client'. */
export const askLeave = (mode = 'client') => ask({ icon: '🚪', title: 'Leave this game?', text: LEAVE_TEXT[mode] || LEAVE_TEXT.client, yes: 'Leave', no: 'Stay', danger: true });

/** The letter on a player's round badge: the first whole character, so names that start with an emoji work. */
export const initial = (name) => ([...String(name || '')][0] || '?').toUpperCase();

let shownScreen = null;
/** Call after drawing a screen: a new screen starts at the top, not where the last one was scrolled to. */
export function screenShown(screen) {
  if (shownScreen !== null && shownScreen !== screen) window.scrollTo(0, 0);
  shownScreen = screen;
}

/**
 * Show a game's own pop-up (rules, invite, results), or remove it when html is empty.
 * Drawing the same pop-up again leaves it alone, so it doesn't blink or lose its scroll.
 */
export function showModal(html) {
  const old = document.querySelector('.modal-bg');
  if (html && old?._html === html) return;
  old?.remove();
  if (!html) return;
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg._html = html;
  bg.innerHTML = html;
  document.body.appendChild(bg);
}

/** The screen a game page shows while it joins its party, instead of flashing its menu. */
export function connectingHtml(code) {
  return `<div class="screen pg-connecting" role="status">
    <div class="pg-spin" aria-hidden="true"></div>
    <p class="pg-conn-t">Joining the party${code ? ` <b>${esc(code)}</b>` : ''}…</p>
  </div>`;
}

/**
 * Put html into el, but only when it changed, so an update that changes nothing
 * (a heartbeat, a status tick) doesn't redraw the screen, lose focus or jump the scroll.
 */
export function paint(el, html) {
  if (el._html === html && el.firstElementChild && el.firstElementChild === el._node) return false;
  el.innerHTML = html;
  el._html = html;
  el._node = el.firstElementChild;
  return true;
}
