// Keeps the layout usable when a phone's on-screen keyboard opens.
// Sets on <html>:  --vvh (visible height in px), --kb (keyboard height in px), class "kb-open".
// Works with Android's resizes-content mode (the page shrinks) and iOS Safari (only the
// visual viewport shrinks), so games can size the typing screen to var(--vvh).
(() => {
  const root = document.documentElement;
  const vv = window.visualViewport;
  let base = window.innerHeight;
  const isText = (el) => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|submit|checkbox|radio|range|color|file|reset|image)$/i.test(el.type)) || el.isContentEditable);
  let raf = 0;
  function update() {
    raf = 0;
    const h = vv ? vv.height : window.innerHeight;
    const typing = isText(document.activeElement);
    if (!typing && window.innerHeight > base - 60) base = Math.max(window.innerHeight, h);
    const kb = Math.max(0, base - h);
    const open = typing && kb > 120;
    root.style.setProperty('--vvh', Math.round(h) + 'px');
    root.style.setProperty('--kb', Math.round(open ? kb : 0) + 'px');
    if (open !== root.classList.contains('kb-open')) {
      root.classList.toggle('kb-open', open);
      window.dispatchEvent(new Event('kbchange'));
    }
    // iOS pans the page when the keyboard opens; our typing screens already fit the visible area.
    if (open && vv && vv.offsetTop > 0 && document.body.dataset.kbPin !== 'off') window.scrollTo(0, 0);
    if (open) keepVisible(document.activeElement);
  }
  function keepVisible(el) {
    if (!el || !el.getBoundingClientRect) return;
    const r = el.getBoundingClientRect();
    const h = vv ? vv.height : window.innerHeight;
    if (r.bottom > h - 8 || r.top < 0) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
  vv?.addEventListener('resize', schedule);
  vv?.addEventListener('scroll', schedule);
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', () => { base = 0; setTimeout(() => { base = window.innerHeight; schedule(); }, 400); });
  document.addEventListener('focusin', (e) => { schedule(); if (isText(e.target)) { setTimeout(schedule, 250); setTimeout(() => keepVisible(e.target), 450); } });
  document.addEventListener('focusout', () => setTimeout(schedule, 60));
  update();
})();
