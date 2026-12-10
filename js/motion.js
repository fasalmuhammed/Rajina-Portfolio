/* Motion foundation: smooth scrolling (Lenis + ScrollTrigger on one GSAP ticker), anchor navigation,
   the hero entrance timeline, declarative scroll reveals and magnetic hover.

   Declarative API (add to any element):
     data-reveal="fade-up | fade-in | slide-left | slide-right | scale | stagger | mask | image"
     data-reveal-delay="0.2"        extra delay in seconds
     data-magnetic="0.3"            magnetic pull strength (desktop pointers only)
     data-parallax="0.12"           scroll parallax amount (fraction of element height)
     data-spotlight                 cursor-following light inside a card (sets --sx / --sy; works with reduced motion)
     data-tilt="4"                  gentle 3D tilt toward the pointer, in degrees (desktop pointers only)
   Programmatic API: window.Motion.{ scrollTo, reveal, magnetic, parallax, refresh, lenis, config }

   Everything degrades: no GSAP → content simply shows; reduced motion → native scrolling, no entrance,
   no reveals, no magnetism. */
(function () {
  'use strict';

  const MOTION_CONFIG = {
    ease: 'expo.out',               // hero entrance
    revealEase: 'power3.out',       // scroll reveals
    revealDuration: 0.65,           // cards and blocks
    headingDuration: 0.75,          // masked headings
    revealStart: 'top 88%',         // when a reveal fires: element top reaches 88% of the viewport
    revealDistance: 32,             // px travelled by fade-up / slides
    staggerEach: 0.1,
    tiltMax: 4,                     // degrees
    smoothScroll: { lerp: 0.1, wheelMultiplier: 1 },   // lower lerp = silkier, higher = snappier
    anchorDuration: 1.15,
    magneticStrength: 0.25,
    magneticMax: 10,                // px cap on how far a magnetic element travels
    fontWaitMax: 350,               // ms the entrance may wait for web fonts so lines split correctly
  };
  const BREAKPOINTS = { phone: 680, tablet: 1000, wide: 1440 }; // mirrors the CSS documentation

  const root = document.documentElement;
  const gsap = window.gsap;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const showAll = () => root.classList.remove('js-hero', 'js-reveal');
  let lenis = null;
  window.__motionReady = true;

  const api = { config: MOTION_CONFIG, BREAKPOINTS, lenis: null, scrollTo: goTo, reveal: () => {}, magnetic: () => {}, parallax: () => {}, refresh: () => {} };
  window.Motion = api;

  /* ---------- cursor spotlight (pure CSS variables, so it also runs with reduced motion) ---------- */
  function spotlight(el) {
    if (!finePointer || el.__spot) return; el.__spot = true;
    let raf = 0, x = 0, y = 0;
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect(); x = e.clientX - r.left; y = e.clientY - r.top;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; el.style.setProperty('--sx', x.toFixed(1) + 'px'); el.style.setProperty('--sy', y.toFixed(1) + 'px'); });
    }, { passive: true });
  }
  document.querySelectorAll('[data-spotlight]').forEach(spotlight);
  api.spotlight = spotlight;

  if (!gsap || reduce) { showAll(); bindAnchors(); return; }
  if (window.ScrollTrigger) gsap.registerPlugin(ScrollTrigger);
  if (window.SplitText) gsap.registerPlugin(SplitText);
  const ST = window.ScrollTrigger;

  /* ---------- smooth scrolling ---------- */
  if (window.Lenis) {
    lenis = new Lenis(Object.assign({ smoothWheel: true, syncTouch: false }, MOTION_CONFIG.smoothScroll)); // touch stays native
    if (ST) lenis.on('scroll', ST.update);
    gsap.ticker.add(time => lenis.raf(time * 1000));
    gsap.ticker.lagSmoothing(0);
    api.lenis = lenis;
  }
  bindAnchors();

  /* ---------- anchors (offset for the sticky nav, history, focus) ---------- */
  function navOffset() { const n = document.getElementById('nav'); return (n ? n.offsetHeight : 84) + 8; }
  function goTo(hash, push) {
    const id = decodeURIComponent((hash || '').replace(/^#/, ''));
    const el = id ? document.getElementById(id) : null;
    if (id && !el) return false;
    const top = !el || id === 'home';
    const focus = () => {
      if (top || !el) return;
      if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
      el.focus({ preventScroll: true });
    };
    if (lenis) lenis.scrollTo(top ? 0 : el, { offset: 0 /* Lenis applies the CSS scroll-padding-top (nav height) itself */, duration: MOTION_CONFIG.anchorDuration, easing: t => 1 - Math.pow(1 - t, 4), onComplete: focus });
    else { window.scrollTo({ top: top ? 0 : el.getBoundingClientRect().top + scrollY - navOffset(), behavior: reduce ? 'auto' : 'smooth' }); focus(); }
    if (push && location.hash !== '#' + id) history.pushState(null, '', '#' + (id || 'home'));
    return true;
  }
  function bindAnchors() {
    if (bindAnchors.done) return; bindAnchors.done = true;
    document.addEventListener('click', e => {
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const hash = a.getAttribute('href');
      if (hash.length > 1 && goTo(hash, true)) e.preventDefault();
    });
    addEventListener('popstate', () => goTo(location.hash || '#home', false));
  }

  /* ---------- helpers ---------- */
  const splitLines = el => (window.SplitText && el) ? SplitText.create(el, { type: 'lines', mask: 'lines', linesClass: 'split-line' }) : null;
  const fontsReady = () => Promise.race([document.fonts ? document.fonts.ready : Promise.resolve(), new Promise(r => setTimeout(r, MOTION_CONFIG.fontWaitMax))]);

  /* ---------- hero entrance ---------- */
  function entrance() {
    const q = s => document.querySelector(`[data-hero="${s}"]`);
    const qa = s => [...document.querySelectorAll(`[data-hero="${s}"]`)];
    const splits = [];
    const lines = el => { const s = splitLines(el); if (s) { splits.push(s); return s.lines; } return null; };

    const nav = q('nav'), title = q('title'), accent = q('accent'), lead = q('lead'), portrait = q('portrait');
    const tl = gsap.timeline({
      defaults: { ease: MOTION_CONFIG.ease },
      onComplete() { splits.forEach(s => s.revert()); gsap.set(document.querySelectorAll('[data-hero]'), { clearProps: 'transform' }); },
    });
    const masked = (el, at, dur, stagger) => {
      if (!el) return;
      const l = lines(el);
      gsap.set(el, { autoAlpha: 1 });
      if (l) tl.from(l, { yPercent: 115, duration: dur, stagger, immediateRender: true }, at);
      else tl.fromTo(el, { y: 24, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: dur }, at);
    };

    if (nav) tl.fromTo(nav, { y: -18, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out' }, 0);
    masked(title, 0.2, 0.8, 0.08);
    masked(accent, 0.4, 0.8, 0.09);
    if (portrait) tl.fromTo(portrait, { y: 28, scale: 0.97, autoAlpha: 0 }, { y: 0, scale: 1, autoAlpha: 1, duration: 1.1, ease: 'power3.out' }, 0.3);
    masked(lead, 0.7, 0.6, 0.06);
    tl.fromTo(qa('cta'), { y: 16, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.6, stagger: 0.1 }, 0.9);
    const meta = q('meta'); if (meta) tl.fromTo(meta, { y: 10, autoAlpha: 0 }, { y: 0, autoAlpha: 1, duration: 0.5 }, 1.1);
    const cue = q('cue'); if (cue) tl.fromTo(cue, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.6 }, 1.4);
    root.classList.remove('js-hero');   // start states are now inline, so the CSS guard can go
  }

  /* ---------- scroll reveals ---------- */
  const FROM = {
    'fade-up': () => ({ y: MOTION_CONFIG.revealDistance }),
    'fade-in': () => ({}),
    'slide-left': () => ({ x: -MOTION_CONFIG.revealDistance * 1.5 }),
    'slide-right': () => ({ x: MOTION_CONFIG.revealDistance * 1.5 }),
    'scale': () => ({ scale: 0.94 }),
  };
  function revealOne(el) {
    if (el.__revealed) return; el.__revealed = true;
    const type = el.dataset.reveal || 'fade-up';
    const delay = parseFloat(el.dataset.revealDelay) || 0;
    const scrollTrigger = ST ? { trigger: el, start: MOTION_CONFIG.revealStart, once: true } : undefined;
    const base = { duration: MOTION_CONFIG.revealDuration, ease: MOTION_CONFIG.revealEase, delay, scrollTrigger, immediateRender: true };
    if (type === 'stagger') {
      gsap.fromTo(el.children, { y: MOTION_CONFIG.revealDistance * 0.85, autoAlpha: 0 }, Object.assign({ y: 0, autoAlpha: 1, stagger: MOTION_CONFIG.staggerEach, clearProps: 'transform' }, base));
    } else if (type === 'mask') {
      const s = splitLines(el);
      gsap.set(el, { autoAlpha: 1 });
      if (s) gsap.from(s.lines, Object.assign({}, base, { duration: MOTION_CONFIG.headingDuration, yPercent: 115, stagger: 0.08, onComplete: () => s.revert() }));
      else gsap.fromTo(el, { y: 24, autoAlpha: 0 }, Object.assign({ y: 0, autoAlpha: 1 }, base, { duration: MOTION_CONFIG.headingDuration }));
    } else if (type === 'image') {
      gsap.fromTo(el, { clipPath: 'inset(14% 6% 14% 6% round 28px)', scale: 1.04, autoAlpha: 0 }, Object.assign({ clipPath: 'inset(0% 0% 0% 0% round 0px)', scale: 1, autoAlpha: 1, duration: 1.2, clearProps: 'clipPath,transform' }, base));
    } else {
      gsap.fromTo(el, Object.assign({ autoAlpha: 0 }, (FROM[type] || FROM['fade-up'])()), Object.assign({ x: 0, y: 0, scale: 1, autoAlpha: 1, clearProps: 'transform' }, base));
    }
  }
  function reveal(scope) { (scope || document).querySelectorAll('[data-reveal]').forEach(revealOne); }

  /* ---------- magnetic hover (moves via the `translate` property so CSS hover transforms still apply) ---------- */
  function magnetic(el, strength) {
    if (!finePointer || el.__magnetic) return; el.__magnetic = true;
    const k = parseFloat(strength != null ? strength : el.dataset.magnetic) || MOTION_CONFIG.magneticStrength;
    const p = { x: 0, y: 0 };
    const apply = () => { el.style.setProperty('--mx', p.x.toFixed(2) + 'px'); el.style.setProperty('--my', p.y.toFixed(2) + 'px'); };
    const qx = gsap.quickTo(p, 'x', { duration: 0.6, ease: 'power3.out', onUpdate: apply });
    const qy = gsap.quickTo(p, 'y', { duration: 0.6, ease: 'power3.out', onUpdate: apply });
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      const m = MOTION_CONFIG.magneticMax, clamp = v => Math.max(-m, Math.min(m, v));
      qx(clamp((e.clientX - (r.left + r.width / 2)) * k));
      qy(clamp((e.clientY - (r.top + r.height / 2)) * k));
    });
    el.addEventListener('pointerleave', () => { qx(0); qy(0); });
  }

  /* ---------- parallax ---------- */
  function parallax(el, amount) {
    if (!ST) return;
    const a = parseFloat(amount != null ? amount : el.dataset.parallax) || 0.1;
    gsap.fromTo(el, { yPercent: a * 50 }, { yPercent: -a * 50, ease: 'none', scrollTrigger: { trigger: el, start: 'top bottom', end: 'bottom top', scrub: true } });
  }

  /* ---------- tilt ----------
     Writes `transform` itself (GSAP would also pin `translate: none` inline), so CSS hover lifts on the
     `translate` property keep working alongside the rotation. */
  function tilt(el, max) {
    if (!finePointer || el.__tilt) return; el.__tilt = true;
    const deg = Math.min(5, parseFloat(max != null ? max : el.dataset.tilt) || MOTION_CONFIG.tiltMax);
    const p = { x: 0, y: 0 };
    const apply = () => { el.style.transform = (p.x || p.y) ? `perspective(900px) rotateX(${p.x.toFixed(2)}deg) rotateY(${p.y.toFixed(2)}deg)` : ''; };
    const rx = gsap.quickTo(p, 'x', { duration: 0.35, ease: 'power2.out', onUpdate: apply });
    const ry = gsap.quickTo(p, 'y', { duration: 0.35, ease: 'power2.out', onUpdate: apply });
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect();
      ry(((e.clientX - r.left) / r.width - 0.5) * 2 * deg);
      rx(-((e.clientY - r.top) / r.height - 0.5) * 2 * deg);
    }, { passive: true });
    el.addEventListener('pointerleave', () => { rx(0); ry(0); });
  }

  Object.assign(api, { reveal, magnetic, parallax, tilt, refresh: () => ST && ST.refresh() });

  /* ---------- boot ---------- */
  document.querySelectorAll('[data-magnetic]').forEach(el => magnetic(el));
  document.querySelectorAll('[data-parallax]').forEach(el => parallax(el));
  document.querySelectorAll('[data-tilt]').forEach(el => tilt(el));
  try { reveal(); } catch (e) { console.warn('[motion] reveals failed', e); }
  root.classList.remove('js-reveal');
  fontsReady().then(entrance).catch(e => { console.warn('[motion] entrance failed', e); showAll(); });
})();
