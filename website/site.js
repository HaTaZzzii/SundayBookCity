(() => {
  'use strict';
  const viewer = document.getElementById('viewer');
  const qr = document.getElementById('qr-view');

  function show(dialog) {
    dialog.showModal();
    document.documentElement.classList.add('gallery-open');
  }
  if (typeof viewer.showModal === 'function') {
    for (const button of document.querySelectorAll('.qr')) {
      button.hidden = false;
      button.addEventListener('click', () => show(qr));
    }
    for (const link of document.querySelectorAll('.shot, .dashboard')) {
      link.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        const image = viewer.querySelector('img');
        image.src = link.href;
        image.alt = link.querySelector('img').alt;
        show(viewer);
      });
    }
    for (const dialog of [viewer, qr]) {
      dialog.querySelector('button').addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => document.documentElement.classList.remove('gallery-open'));
      dialog.addEventListener('click', e => {
        if (e.target !== dialog) return;
        const r = dialog.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
      });
    }
  }

  // Keep original gallery URLs usable, including old links to features now grouped together.
  const aliases = new Map([['notes','shelf'], ['calendar','profile'], ['share','profile']]);
  const hasTab = id => document.getElementById('tab-' + (aliases.get(id) || id));
  function sync() {
    const tab = hasTab(location.hash.slice(1));
    if (!tab) return;
    tab.click();
    tab.closest('section').scrollIntoView();
  }
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('.nav__expand')?.setAttribute('aria-label','展开应用功能');
    for (const list of document.querySelectorAll('.tabs')) {
      list.addEventListener('click', e => {
        const tab = e.target.closest('[role=tab]');
        if (tab) history.replaceState(null, '', '#' + tab.id.slice(4));
      });
      list.addEventListener('keydown', e => {
        if (e.key.startsWith('Arrow')) {
          const selected = list.querySelector('[role=tab][aria-selected=true]');
          if (selected) history.replaceState(null, '', '#' + selected.id.slice(4));
          return;
        }
        if (e.key !== 'Home' && e.key !== 'End') return;
        e.preventDefault();
        const tabs = list.querySelectorAll('[role=tab]');
        const t = tabs[e.key === 'Home' ? 0 : tabs.length - 1];
        t.click();
        t.focus();
      });
    }
    for (const link of document.querySelectorAll('a[href^="#"]')) {
      if (!hasTab(link.hash.slice(1))) continue;
      link.addEventListener('click', e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        history.pushState(null, '', link.hash);
        sync();
      });
    }
    sync();
    addEventListener('hashchange', sync);
  });
})();

// Some translations occupy substantially more space. Let long titles flow naturally
// at a smaller display size instead of crowding out the actions on short screens.
if ('ResizeObserver' in window) {
  const title = document.getElementById('hero-h');
  let available, text;
  function sizeHeadline() {
    if (available === title.clientWidth && text === title.textContent) return;
    available = title.clientWidth;
    text = title.textContent;
    title.classList.remove('is-long');
    if (title.clientHeight > 3.1 * parseFloat(getComputedStyle(title).lineHeight)) title.classList.add('is-long');
  }
  new ResizeObserver(sizeHeadline).observe(title);
  document.fonts.ready.then(() => { available = 0; sizeHeadline(); });
}

// Keep the fixed navigation aligned with the section in view.
if ('IntersectionObserver' in window) {
  const menu = new Map(Array.from(document.querySelectorAll('.nav__item > a'), a => [a.hash.slice(1), a]));
  const observer = new IntersectionObserver(changes => {
    for (const {target, intersectionRatio} of changes) {
      if (intersectionRatio>=0.5) menu.get(target.id).setAttribute('aria-current', 'page');
      else menu.get(target.id).removeAttribute('aria-current');
    }
  }, {rootMargin:'-100px 0px -100px 0px',threshold:0.5});
  for (const section of menu.keys()) observer.observe(document.getElementById(section));
}
