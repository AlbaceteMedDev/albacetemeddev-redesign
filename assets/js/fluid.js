/* Fluid v11: the continuity layer (see fluid.css). Things that stay the same keep their identity when the page
   changes state. Progressive only: without this file, or under prefers-reduced-motion, every control still does
   exactly what it did before. Nothing here hides content, moves layout at rest, or runs on a timer.

   1. Product photo travels between a listing and its product page (cross-page view transition).
   2. The image viewer grows out of the photo it enlarges, and returns to it (same-page view transition).
   3. Filtered cards glide to their new places (FLIP: measure, change, animate the difference).
   4. Controls answer a press with a short spring.
   5. Pages are fetched ahead on hover or touch, so a page change starts at once (speculation rules). */
(() => {
  'use strict';
  if (window.__fluid) return;
  window.__fluid = {version: 'f2'};

  const doc = document, root = doc.documentElement;
  const mq = matchMedia('(prefers-reduced-motion: reduce)');
  let calm = mq.matches;
  const hasVT = typeof doc.startViewTransition === 'function';
  const flags = () => {
    root.classList.toggle('fl-on', !calm);
    root.classList.toggle('fl-vt', !calm && hasVT);
  };
  flags();

  const EASE = 'cubic-bezier(.22,.61,.36,1)';   // the house easing (house-motion.css: --hm-ease)
  const QUICK = 'cubic-bezier(.3,.7,.4,1)';
  const inView = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  };
  /* At least half of it is on screen, below the header. A photo that is mostly out of sight is not a place a
     visitor is looking at, so nothing travels to or from it. */
  const shown = el => {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const nav = doc.querySelector('.nav'), nr = nav ? nav.getBoundingClientRect() : null;
    const top = nr ? Math.max(0, Math.min(nr.bottom, innerHeight * .4)) : 0;
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, top);
    return w > 0 && h > 0 && w * h >= r.width * r.height * .5;
  };
  /* A view transition that is cut short (a second click, a resize) rejects its promises; that is expected. */
  const quiet = vt => {
    if (!vt) return;
    ['ready', 'finished', 'updateCallbackDone'].forEach(k => { const p = vt[k]; if (p && p.catch) p.catch(() => {}); });
  };

  /* ── 4. Press. A control dips while it is held and springs back on release: a damped spring sampled into a
     linear() easing, so it is one compositor animation and no script runs per frame. Uses the separate scale
     property, so transforms and colour transitions the control already has are left alone. Scaling makes the
     control its own layer, so controls whose look depends on something painted behind them (the home rail tabs
     and their sliding pill) are deliberately not in this list. ── */
  const SPRING = (() => {
    const zeta = .5, omega = 16, wd = omega * Math.sqrt(1 - zeta * zeta), T = .6, n = 30, pts = [];
    for (let i = 0; i <= n; i++) {
      const t = T * i / n;
      pts.push(i === n ? 1 : +(1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + zeta * omega / wd * Math.sin(wd * t))).toFixed(4));
    }
    const s = `linear(${pts.join(',')})`;
    return window.CSS && CSS.supports && CSS.supports('transition-timing-function', s) ? s : 'cubic-bezier(.3,1.3,.5,1)';
  })();
  const PRESS = ['a.hm-btn', 'button.hm-btn', '.sx-btn', '.btn', '.clinical-button', '.cx-btn', '.nav-cta', '.mobile-cta',
    '.m8-arrow', '.sx-play', '.save-product', 'button[data-compare]', '.sx-vid-btn', '.sx-marquee-toggle',
    '.image-dialog-close', '.consultation-action'].join(',');
  const presses = new WeakMap();
  let held = null;
  const depth = el => { const r = el.getBoundingClientRect(); return Math.max(r.width, r.height) <= 64 ? .9 : .965; };
  const scaleNow = el => { const v = parseFloat(getComputedStyle(el).scale); return isNaN(v) ? 1 : v; };
  const replace = (el, anim) => { const old = presses.get(el); presses.set(el, anim); if (old) old.cancel(); };
  const pressDown = el => {
    if (calm || !el.animate) return;
    replace(el, el.animate({scale: [String(scaleNow(el)), String(depth(el))]}, {duration: 110, easing: QUICK, fill: 'forwards'}));
  };
  /* Released after a hold, it springs back at once. Released mid-dip (a quick tap), it finishes the dip first so
     the tap is still felt. */
  const pressUp = el => {
    if (calm || !el.animate) return;
    const from = scaleNow(el), low = depth(el), down = from <= low + .004;
    const anim = el.animate(down
      ? [{scale: String(from), easing: SPRING}, {scale: '1'}]
      : [{scale: String(from), easing: QUICK}, {scale: String(low), offset: .14, easing: SPRING}, {scale: '1'}],
    {duration: down ? 600 : 700});
    replace(el, anim);
    anim.finished.then(() => { if (presses.get(el) === anim) presses.delete(el); }, () => {});
  };
  const pressable = t => {
    const el = t && t.closest ? t.closest(PRESS) : null;
    return el && !el.disabled && el.getAttribute('aria-disabled') !== 'true' ? el : null;
  };
  const lift = () => { if (held) { const el = held; held = null; pressUp(el); } };
  addEventListener('pointerdown', e => {
    if (calm || e.button !== 0 || !e.isPrimary) return;
    const el = pressable(e.target);
    if (el) { held = el; pressDown(el); }
  }, {capture: true, passive: true});
  ['pointerup', 'pointercancel', 'dragstart'].forEach(t => addEventListener(t, lift, {capture: true, passive: true}));
  addEventListener('blur', lift);
  addEventListener('keydown', e => {
    if (calm || e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return;
    const el = pressable(doc.activeElement);
    if (el && el === doc.activeElement) pressUp(el);
  }, {capture: true, passive: true});

  /* ── 3. Filtered cards glide. The filters on the catalog, the evidence library and the scientific portfolio show
     and hide their cards with the hidden attribute (the home rail swaps its whole set and fades it in itself).
     Each card's place is noted on the visitor's input (before any filter runs); when hidden attributes change,
     cards that are still shown move from where they were to where they are, and cards that have just appeared
     ease in. Hidden cards leave at once, as before. Only ever follows a visitor's own input, never a script acting
     by itself. Places are measured on screen, not on the page: when rows above collapse, the browser keeps what
     the visitor is looking at in place (scroll anchoring), and it is the on-screen move that should be shown. A
     card the house layer has not yet revealed is left to that reveal, so it never gets two entrances. ── */
  const ITEMS = '.catalog-item,.ev-card,.product-card,.science-product-list li';
  const places = new WeakMap(), flips = new WeakMap();
  let lastInput = -1e9, noted = false, watching = false;
  const place = el => {
    if (!el.getClientRects().length) return null;
    const r = el.getBoundingClientRect();
    return {x: r.left, y: r.top, w: r.width, h: r.height};
  };
  const stopFlip = el => { const list = flips.get(el); if (list) { flips.delete(el); list.forEach(a => a.cancel()); } };
  const revealed = el => parseFloat(getComputedStyle(el).opacity) > .99;
  const glide = () => {
    if (calm || performance.now() - lastInput > 1500) return;
    const els = [...doc.querySelectorAll(ITEMS)];
    if (!els.length) return;
    els.forEach(stopFlip);
    const vw = innerWidth, vh = innerHeight, jobs = [];
    els.forEach(el => {
      const first = places.get(el), last = place(el);
      if (!last) { places.delete(el); return; }
      places.set(el, last);
      if (last.y > vh * 1.25 || last.y + last.h < -vh * .25 || last.x > vw * 1.25 || last.x + last.w < -vw * .25) return;
      const dx = first ? first.x - last.x : 0, dy = first ? first.y - last.y : 0;
      if (first && Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      if (first && Math.abs(dx) <= vw && Math.abs(dy) <= vh) jobs.push([el, [dx, dy]]);
      else if (revealed(el)) jobs.push([el, null]);
    });
    let k = 0;
    jobs.forEach(([el, d]) => {
      let list;
      if (d) {
        list = [el.animate([{transform: `translate(${d[0]}px,${d[1]}px)`}, {transform: 'none'}], {duration: 420, easing: EASE, composite: 'add'})];
      } else {
        const delay = Math.min(k++, 8) * 26;
        list = [
          el.animate([{opacity: 0}, {}], {duration: 320, delay, easing: EASE, fill: 'backwards'}),
          el.animate([{transform: 'scale(.97)'}, {transform: 'none'}], {duration: 320, delay, easing: EASE, fill: 'backwards', composite: 'add'}),
        ];
      }
      flips.set(el, list);
      list[0].finished.then(() => { if (flips.get(el) === list) flips.delete(el); }, () => {});
    });
  };
  const watcher = new MutationObserver(list => {
    for (const m of list) {
      const t = m.target;
      if (t.nodeType === 1 && (t.matches(ITEMS) || t.querySelector(ITEMS))) { glide(); return; }
    }
  });
  const note = () => {
    lastInput = performance.now();
    if (calm || noted) return;
    if (!watching) {
      if (!doc.querySelector(ITEMS)) return;
      watching = true;
      watcher.observe(doc.body, {attributes: true, attributeFilter: ['hidden'], subtree: true});
    }
    noted = true;
    requestAnimationFrame(() => { noted = false; });
    doc.querySelectorAll(ITEMS).forEach(el => { const p = place(el); if (p) places.set(el, p); else places.delete(el); });
  };
  ['pointerdown', 'keydown', 'input', 'change', 'click'].forEach(t => addEventListener(t, note, {capture: true, passive: true}));

  /* ── 1. Product photo travels between pages. The product page's own photo frame is named in fluid.css. Here, as
     this page is about to be replaced by a product page, the photo the visitor is leaving from takes the same name,
     so the browser carries it across; coming back, the card the visitor returns to takes it. Names are only ever
     held for one page change, and only when the move would make sense to the eye: both frames on screen, the same
     photograph in both (checked against the product data, not guessed from file names), and frames of a similar
     shape. Anything else changes page with the plain fade. ── */
  const PHOTO = 'fl-photo';
  const HERO = '.product-editorial-hero .product-image-open';
  const CARD = '.catalog-item,.sx-tile,.product-card';
  const named = new Set();
  const clearNames = () => { named.forEach(el => { el.style.viewTransitionName = ''; }); named.clear(); };
  const hold = el => { el.style.viewTransitionName = 'none'; named.add(el); };
  const slugOf = href => {
    try {
      const u = new URL(href, location.href);
      if (u.origin !== location.origin) return null;
      const m = u.pathname.match(/^\/products\/([a-z0-9-]+)\/?(?:index\.html)?$/);
      return m ? m[1] : null;
    } catch (_) { return null; }
  };
  /* Which photograph each product page opens with (the same data file the image viewer reads). Kept for the
     session, so a listing that is loaded afresh on Back already knows it when the page is first drawn. */
  const PHOTOS_KEY = 'fl-photos-f2';
  let photos = null;
  try {
    const kept = sessionStorage.getItem(PHOTOS_KEY);
    if (kept) photos = new Map(JSON.parse(kept));
  } catch (_) { photos = null; }
  const learnPhotos = () => {
    if (photos || calm || !doc.querySelector('main a[href*="/products/"] img')) return;
    photos = new Map();
    fetch('/assets/data/portfolio.json?v=v10').then(r => (r.ok ? r.json() : [])).then(list => {
      list.forEach(p => { const s = p && (slugOf(p.url || '') || p.slug); if (s && p.photo) photos.set(s, p.photo); });
      try { if (photos.size) sessionStorage.setItem(PHOTOS_KEY, JSON.stringify([...photos])); } catch (_) { /* private mode: in memory only */ }
    }).catch(() => { /* no data, no travelling photo */ });
  };
  const pictureOf = img => {
    const m = (img.currentSrc || img.src || '').split(/[?#]/)[0].match(/([^/]+)\.(?:webp|avif|jpe?g|png)$/i);
    return m ? m[1].replace(/-\d{3,4}$/, '') : '';
  };
  const clips = el => { const o = getComputedStyle(el).overflowX; return o === 'hidden' || o === 'clip'; };
  const radiusOf = el => {
    for (let n = el, i = 0; n && n !== doc.body && i < 4; n = n.parentElement, i++) {
      const r = parseFloat(getComputedStyle(n).borderTopLeftRadius) || 0;
      if (r > 0 && (n === el || clips(n))) return r;
    }
    return 0;
  };
  /* The photo a link stands for: the picture inside the link, or the picture of the card the link sits in. The
     frame is the picture's own clipping box when it has one, so the hover zoom inside it is not part of the move. */
  const frameFor = (a, slug) => {
    const want = photos ? photos.get(slug) : null;
    if (!want) return null;
    let img = a.querySelector('img');
    if (!img) { const card = a.closest(CARD); img = card ? card.querySelector('img') : null; }
    if (!img || pictureOf(img) !== want) return null;
    const p = img.parentElement;
    const frame = p && p !== doc.body && clips(p) ? p : img;
    const r = frame.getBoundingClientRect(), shape = r.height ? r.width / r.height : 0;
    return r.width >= 120 && r.height >= 80 && shape > 1.15 && shape < 1.95 && shown(frame) ? frame : null;
  };
  const frameForSlug = slug => {
    for (const a of doc.querySelectorAll('main a[href]')) {
      if (slugOf(a.href) !== slug) continue;
      const frame = frameFor(a, slug);
      if (frame) return frame;
    }
    return null;
  };
  const carry = frame => {
    root.style.setProperty('--fl-photo-r', radiusOf(frame) + 'px');
    frame.style.viewTransitionName = PHOTO;
    named.add(frame);
  };
  let lastLink = null, lastLinkAt = 0;
  addEventListener('click', e => {
    const a = e.target.closest ? e.target.closest('a[href]') : null;
    if (a) { lastLink = a; lastLinkAt = performance.now(); }
  }, {capture: true, passive: true});
  addEventListener('pageswap', e => {
    const vt = e.viewTransition;
    quiet(vt);
    clearNames();
    if (calm || !vt) return;
    const hero = doc.querySelector(HERO);
    if (hero) { if (!shown(hero)) hold(hero); return; }   // product to product: the two frames hand over in place
    const act = e.activation, to = act && act.entry ? act.entry.url : null;
    const slug = to ? slugOf(to) : null;
    /* Forward through history can land on a product page that was left scrolled down; only a fresh visit is
       known to open on its photo. */
    if (!slug || (act && act.navigationType === 'traverse')) return;
    let frame = null;
    if (lastLink && lastLink.isConnected && performance.now() - lastLinkAt < 5000 && slugOf(lastLink.href) === slug) frame = frameFor(lastLink, slug);
    if (!frame) frame = frameForSlug(slug);
    if (frame) carry(frame);
  });
  addEventListener('pagereveal', e => {
    const vt = e.viewTransition;
    quiet(vt);
    clearNames();
    if (calm || !vt) return;
    const hero = doc.querySelector(HERO);
    if (hero) {
      if (shown(hero)) root.style.setProperty('--fl-photo-r', radiusOf(hero) + 'px'); else hold(hero);
    } else {
      const act = window.navigation && navigation.activation;
      const slug = act && act.from ? slugOf(act.from.url) : null;
      const frame = slug ? frameForSlug(slug) : null;
      if (frame) carry(frame);
    }
    if (vt.finished) vt.finished.then(clearNames, clearNames);
  });
  addEventListener('pageshow', e => { if (e.persisted) setTimeout(clearNames, 900); });
  const heroNow = doc.querySelector(HERO);
  if (heroNow) root.style.setProperty('--fl-photo-r', radiusOf(heroNow) + 'px');
  if ('requestIdleCallback' in window) requestIdleCallback(learnPhotos, {timeout: 1500}); else setTimeout(learnPhotos, 400);

  /* ── 2. Image viewer grows out of the photo. product-imagery.js opens and closes the viewer; this only wraps
     those two moments in a view transition. The click is held, the page is captured, and the same click is then
     let through inside the transition, so the viewer's own code runs unchanged. Nothing waits on the network
     inside the transition: the photograph travels only if the full-size file is already loaded (it is fetched on
     hover, focus or touch of the photo); otherwise the viewer simply fades in. While the photograph is in flight
     its box in the viewer is sized to the picture itself (not the letterboxed stage), then handed back. ── */
  const ZOOM = 'fl-zoom';
  const VIEWER = 'dialog.image-dialog';
  const warm = new Map();
  let busy = false, passing = false, opener = null, pending = null;
  const sameFile = (a, b) => { try { return new URL(a, location.href).pathname === new URL(b, location.href).pathname; } catch (_) { return false; } };
  const warmUp = trigger => {
    const href = trigger.href;
    if (!href || warm.has(href)) return;
    const im = new Image();
    im.decoding = 'async';
    im.src = href;
    warm.set(href, im);
    if (im.decode) im.decode().catch(() => {});
  };
  const loaded = trigger => {
    const im = warm.get(trigger.href), own = trigger.querySelector('img');
    return !!((im && im.complete && im.naturalWidth) || (own && own.complete && own.naturalWidth && sameFile(own.currentSrc || own.src, trigger.href)));
  };
  const photoTrigger = t => {
    const trigger = t && t.closest ? t.closest('[data-product-image]') : null;
    return trigger && !trigger.closest(VIEWER) && trigger.href && trigger.querySelector('img') ? trigger : null;
  };
  ['pointerover', 'focusin', 'touchstart'].forEach(t => addEventListener(t, e => {
    const trigger = calm ? null : photoTrigger(e.target);
    if (trigger) warmUp(trigger);
  }, {capture: true, passive: true}));
  /* The stage holds its height and centres the picture as a grid for the flight, so nothing around it shifts. */
  const hug = img => {
    const stage = img.parentElement;
    if (!stage || !img.naturalWidth || !img.naturalHeight) return false;
    const r = img.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const s = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
    img.dataset.flHug = '1';
    Object.assign(stage.style, {display: 'grid', placeItems: 'center', height: sr.height + 'px'});
    Object.assign(img.style, {width: img.naturalWidth * s + 'px', height: img.naturalHeight * s + 'px', margin: '0', maxWidth: 'none', maxHeight: 'none', minHeight: '0', aspectRatio: 'auto'});
    return true;
  };
  const unhug = img => {
    if (!img || !img.dataset.flHug) return;
    delete img.dataset.flHug;
    const stage = img.parentElement;
    if (stage) ['display', 'placeItems', 'height'].forEach(p => { stage.style[p] = ''; });
    ['width', 'height', 'margin', 'maxWidth', 'maxHeight', 'minHeight', 'aspectRatio'].forEach(p => { img.style[p] = ''; });
  };
  const run = (kind, update, done) => {
    busy = true;
    root.classList.add('fl-local', kind);
    const end = () => { done(); root.classList.remove('fl-local', kind); busy = false; };
    let vt;
    try { vt = doc.startViewTransition(update); } catch (_) { try { update(); } finally { end(); } return; }
    quiet(vt);
    vt.finished.then(end, end);
  };
  const photoOf = trigger => {
    if (trigger.querySelector('img')) return trigger;
    const fig = trigger.closest('figure');
    return fig ? fig.querySelector('.product-image-open') : null;
  };
  const openViewer = (e, trigger) => {
    const dlg = doc.querySelector(VIEWER);
    if (!dlg || dlg.open) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    opener = photoOf(trigger);
    if (opener && opener === trigger) warmUp(trigger);
    const sameView = (trigger.dataset.imageView || 'illustration') === 'illustration';
    const src = sameView && opener && opener === trigger && inView(opener) && loaded(trigger) ? opener : null;
    const job = {aborted: false};
    let landed = null;
    pending = job;
    if (src) src.style.viewTransitionName = ZOOM;
    run('fl-open', () => {
      pending = null;
      if (src) src.style.viewTransitionName = '';
      if (job.aborted) return;   // Escape arrived before the viewer could open: the visitor has already said no
      passing = true;
      try { trigger.click(); } finally { passing = false; }
      const img = src && dlg.open ? dlg.querySelector('.image-dialog-stage img') : null;
      if (img && img.complete && hug(img)) { img.style.viewTransitionName = ZOOM; landed = img; }
    }, () => {
      pending = null;
      if (src) src.style.viewTransitionName = '';
      if (landed) { landed.style.viewTransitionName = ''; unhug(landed); }
    });
  };
  const closeViewer = (e, dlg) => {
    e.preventDefault();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
    const stage = dlg.querySelector('.image-dialog-stage'), img = stage ? stage.querySelector('img') : null;
    const dest = opener && opener.isConnected ? opener : null;
    const back = !!(dest && inView(dest) && img && stage.dataset.view === 'illustration' && img.complete && inView(img) && hug(img));
    if (back) img.style.viewTransitionName = ZOOM;
    run('fl-close', () => {
      if (back) { img.style.viewTransitionName = ''; unhug(img); }
      dlg.close();
      if (back) dest.style.viewTransitionName = ZOOM;
    }, () => {
      if (dest) dest.style.viewTransitionName = '';
      if (img) { img.style.viewTransitionName = ''; unhug(img); }
    });
  };
  if (hasVT) {
    addEventListener('click', e => {
      if (passing || busy || calm || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const t = e.target.closest ? e.target : null;
      if (!t) return;
      const trigger = t.closest('[data-product-image]');
      if (trigger && !trigger.closest(VIEWER)) { openViewer(e, trigger); return; }
      const dlg = doc.querySelector(VIEWER + '[open]');
      if (!dlg) return;
      if (t.closest('.image-dialog-close')) { closeViewer(e, dlg); return; }
      if (t === dlg) {
        const b = dlg.getBoundingClientRect();
        if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) closeViewer(e, dlg);
      }
    }, true);
    addEventListener('keydown', e => { if (e.key === 'Escape' && pending) pending.aborted = true; }, true);
    addEventListener('cancel', e => {
      const dlg = e.target;
      /* A close request the page is not allowed to hold (the browser closes regardless) is left to close plainly. */
      if (passing || busy || calm || !e.cancelable || !dlg || !dlg.matches || !dlg.matches(VIEWER)) return;
      closeViewer(e, dlg);
    }, true);
  }

  /* ── 5. Pages fetched ahead. On hover (about 200ms) or on touch/press, the browser fetches the linked page's
     HTML, so the page change above starts without waiting on the network. Prefetch only: nothing on the next page
     runs until the visitor actually goes there, so analytics and forms see exactly the visits that happened.
     Browsers without speculation rules, and visitors with Save-Data on, simply navigate as before. ── */
  const ahead = () => {
    const S = window.HTMLScriptElement;
    if (!S || !S.supports || !S.supports('speculationrules')) return;
    if (navigator.connection && navigator.connection.saveData) return;
    if (doc.querySelector('script[type="speculationrules"]')) return;
    const s = doc.createElement('script');
    s.type = 'speculationrules';
    s.textContent = JSON.stringify({prefetch: [{
      where: {and: [
        {href_matches: '/*'},
        {not: {href_matches: ['/api/*', '/assets/*', '/dashboard/*', '/*.pdf', '/*.zip']}},
        {not: {selector_matches: '[download],[target="_blank"],[rel~="nofollow"],[rel~="external"]'}},
      ]},
      eagerness: 'moderate',
    }]});
    doc.head.append(s);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(ahead, {timeout: 2000}); else setTimeout(ahead, 600);

  const calmDown = () => {
    calm = mq.matches;
    flags();
    if (!calm) { learnPhotos(); return; }
    clearNames();
    doc.querySelectorAll(ITEMS).forEach(stopFlip);
    if (held) { const a = presses.get(held); if (a) a.cancel(); held = null; }
  };
  if (mq.addEventListener) mq.addEventListener('change', calmDown);
})();
