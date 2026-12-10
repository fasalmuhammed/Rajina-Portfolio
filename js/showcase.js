/* Phase 2 interactions for the lower page: education timeline, skills marquee, project case-study panels and
   the two illustrative project demos. Everything works without GSAP (demos stay interactive, the timeline
   simply shows complete) and respects prefers-reduced-motion (final states, no auto-cycling). */
(function () {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const gsap = window.gsap;
  const ST = window.ScrollTrigger;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const animate = !!(gsap && ST && !reduce);
  const refresh = () => window.Motion && window.Motion.refresh();

  /* run `fn(visible)` whenever an element enters or leaves the viewport */
  const watch = (el, fn, margin = '0px') => {
    if (!el || !('IntersectionObserver' in window)) return;
    new IntersectionObserver(es => es.forEach(e => fn(e.isIntersecting)), { rootMargin: margin }).observe(el);
  };

  /* ---------- education timeline: the rail fills with scroll, milestones light up as they pass ---------- */
  const tl = $('#timeline');
  if (tl) {
    const items = $$('.tl__item', tl);
    if (animate) {
      tl.classList.add('tl--live');
      gsap.fromTo($('.tl__fill', tl), { scaleY: 0 }, {
        scaleY: 1, ease: 'none',
        scrollTrigger: { trigger: tl, start: 'top 70%', end: 'bottom 60%', scrub: 0.6 },
      });
      const wide = matchMedia('(min-width: 1001px)');
      items.forEach((item, i) => {
        ST.create({ trigger: item, start: 'top 68%', onEnter: () => item.classList.add('is-active'), onLeaveBack: () => item.classList.remove('is-active') });
        const fromX = wide.matches ? (i % 2 ? 28 : -28) : 20;
        gsap.fromTo($('.tl__card', item), { x: fromX, autoAlpha: 0 }, {
          x: 0, autoAlpha: 1, duration: 0.6, ease: 'power3.out', clearProps: 'transform', immediateRender: true,
          scrollTrigger: { trigger: item, start: 'top 82%', once: true },
        });
      });
    } else {
      items.forEach(item => item.classList.add('is-active'));
    }
  }

  /* ---------- skills marquee: pause control, and no work while offscreen ---------- */
  const marquee = $('#marquee');
  const mqToggle = $('#marqueeToggle');
  if (marquee) {
    watch(marquee, v => marquee.classList.toggle('is-off', !v), '100px');
    if (mqToggle) mqToggle.addEventListener('click', () => {
      const paused = mqToggle.getAttribute('aria-pressed') !== 'true';
      mqToggle.setAttribute('aria-pressed', paused);
      mqToggle.setAttribute('aria-label', paused ? 'Play scrolling technologies' : 'Pause scrolling technologies');
      marquee.classList.toggle('is-paused', paused);
    });
  }

  /* ---------- project details: disclosure panels ---------- */
  $$('.case__toggle').forEach(btn => {
    const panel = document.getElementById(btn.getAttribute('aria-controls'));
    if (!panel) return;
    const inner = $('.case__inner', panel);
    if (inner) inner.inert = true;
    btn.addEventListener('click', () => {
      const open = btn.getAttribute('aria-expanded') !== 'true';
      btn.setAttribute('aria-expanded', open);
      panel.classList.toggle('is-open', open);
      if (inner) inner.inert = !open;
      setTimeout(refresh, 450); // page height changed: re-measure scroll triggers and sticky media
    });
  });

  /* ---------- project mockups: soft clip reveal, then a gentle scale with scroll ---------- */
  if (animate) {
    $$('.story .browser').forEach(fig => {
      gsap.fromTo(fig, { clipPath: 'inset(10% 6% 10% 6% round 20px)', autoAlpha: 0 }, {
        clipPath: 'inset(0% 0% 0% 0% round 20px)', autoAlpha: 1, duration: 0.8, ease: 'power3.out', immediateRender: true,
        scrollTrigger: { trigger: fig, start: 'top 85%', once: true },
        onComplete: () => gsap.set(fig, { clearProps: 'clipPath' }),
      });
      // the scroll scale lives on the wrapper so the frame's own transform stays free for the pointer tilt
      gsap.fromTo(fig.parentElement, { scale: 0.95 }, { scale: 1, ease: 'none', scrollTrigger: { trigger: fig, start: 'top bottom', end: 'top 35%', scrub: true } });
    });
  }

  /* ---------- kidney allocation demo (fictional records, simplified blood-group rule) ---------- */
  const kid = $('#kidDemo');
  if (kid) {
    // Simplified ABO/Rh donor → recipient compatibility, for illustration only.
    const COMPAT = {
      'O-': ['O-', 'O+', 'A-', 'A+', 'B-', 'B+', 'AB-', 'AB+'], 'O+': ['O+', 'A+', 'B+', 'AB+'],
      'A-': ['A-', 'A+', 'AB-', 'AB+'], 'A+': ['A+', 'AB+'], 'B-': ['B-', 'B+', 'AB-', 'AB+'], 'B+': ['B+', 'AB+'],
      'AB-': ['AB-', 'AB+'], 'AB+': ['AB+'],
    };
    const norm = g => g.replace('−', '-');
    const board = $('.kid__board', kid), svg = $('#kidLinks'), status = $('#kidStatus');
    const donors = $$('button.kid__node', kid), recips = $$('.kid__node--r', kid);
    const NS = 'http://www.w3.org/2000/svg';
    let current = donors.find(d => d.classList.contains('is-selected')) || donors[0];

    svg.classList.add('is-live');
    svg.removeAttribute('preserveAspectRatio');

    const curve = (d, r, box) => {
      const a = d.getBoundingClientRect(), b = r.getBoundingClientRect();
      const x1 = a.right - box.left, y1 = a.top + a.height / 2 - box.top;
      const x2 = b.left - box.left, y2 = b.top + b.height / 2 - box.top;
      const mx = (x1 + x2) / 2;
      return `M${x1.toFixed(1)} ${y1.toFixed(1)} C${mx.toFixed(1)} ${y1.toFixed(1)} ${mx.toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    };

    const select = (donor, opts = {}) => {
      current = donor;
      const g = norm(donor.dataset.group);
      const ok = recips.filter(r => (COMPAT[g] || []).includes(norm(r.dataset.group)));
      const best = ok.slice().sort((a, b) => b.dataset.priority - a.dataset.priority)[0];

      donors.forEach(d => { const on = d === donor; d.classList.toggle('is-selected', on); d.setAttribute('aria-pressed', on); });
      recips.forEach(r => {
        r.classList.toggle('is-compatible', ok.includes(r));
        r.classList.toggle('is-match', r === best);
        r.classList.toggle('is-dim', !ok.includes(r));
      });

      const box = board.getBoundingClientRect();
      svg.setAttribute('viewBox', `0 0 ${box.width.toFixed(1)} ${box.height.toFixed(1)}`);
      svg.textContent = '';
      ok.forEach(r => {
        const p = document.createElementNS(NS, 'path');
        p.setAttribute('d', curve(donor, r, box));
        p.setAttribute('pathLength', '1');
        if (r === best) p.setAttribute('class', 'on');
        svg.appendChild(p);
      });

      status.textContent = best
        ? `Sample match · Donor ${donor.dataset.id} → ${best.dataset.id}`
        : `No compatible sample recipient for Donor ${donor.dataset.id}`;

      if (opts.instant || !gsap || reduce) { $$('path', svg).forEach(p => p.classList.add('is-drawn')); return; }
      const paths = $$('path', svg);
      gsap.fromTo(paths, { strokeDashoffset: 1 }, {
        strokeDashoffset: 0, duration: 0.6, ease: 'power2.out', stagger: 0.08,
        onComplete: () => paths.forEach(p => { gsap.set(p, { clearProps: 'strokeDashoffset' }); p.classList.add('is-drawn'); }),
      });
      if (best) gsap.fromTo(best, { scale: 0.96 }, { scale: 1, duration: 0.45, ease: 'back.out(2)', delay: 0.45, clearProps: 'transform' });
    };

    donors.forEach(d => d.addEventListener('click', () => select(d)));
    // keep the lines attached to the cards when the layout changes
    let rz = 0;
    const redraw = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => select(current, { instant: true })); };
    if ('ResizeObserver' in window) new ResizeObserver(redraw).observe(board); else addEventListener('resize', redraw);
    if (document.fonts) document.fonts.ready.then(redraw);

    select(current, { instant: true });

    // first view: a short sequence that brings in the records, then draws the sample match
    if (animate) {
      const nodes = [...donors, ...recips];
      gsap.set(nodes, { autoAlpha: 0, y: 10 });
      svg.textContent = '';
      status.textContent = 'Checking compatibility…';
      recips.forEach(r => r.classList.remove('is-match', 'is-compatible', 'is-dim'));
      ST.create({
        trigger: kid, start: 'top 75%', once: true,
        onEnter: () => {
          gsap.timeline()
            .to(nodes, { autoAlpha: 1, y: 0, duration: 0.5, ease: 'power3.out', stagger: 0.08, clearProps: 'transform' })
            .call(() => select(current), null, '+=0.15');
        },
      });
    }
  }

  /* ---------- hostel allocation demo (fictional rooms, runs only in the browser) ---------- */
  const hostel = $('#hostelDemo');
  if (hostel) {
    const grid = $('#hostelGrid', hostel), panel = $('#roomPanel'), approve = $('#roomApprove');
    const occBar = $('#occBar'), occPct = $('#occPct');
    const rooms = $$('.room', grid);
    const initial = rooms.map(r => r.dataset.beds.split(','));
    let beds = initial.map(b => b.slice());
    let selected = -1;
    const NAMES = { v: 'vacant', p: 'pending', f: 'allotted' };

    const describe = i => {
      const c = { v: 0, p: 0, f: 0 }; beds[i].forEach(s => c[s]++);
      return ['f', 'p', 'v'].filter(k => c[k]).map(k => `${c[k]} ${NAMES[k]}`).join(', ');
    };
    const render = (changed = -1) => {
      const c = { v: 0, p: 0, f: 0 };
      rooms.forEach((room, i) => {
        $$('.room__beds i', room).forEach((dot, j) => { dot.className = beds[i][j]; });
        beds[i].forEach(s => c[s]++);
        room.setAttribute('aria-label', `Room ${room.dataset.room}: ${describe(i)}`);
        room.setAttribute('aria-pressed', i === selected);
      });
      Object.keys(c).forEach(k => { const el = $(`[data-count="${k}"]`, hostel); if (el) el.textContent = c[k]; });
      const total = c.v + c.p + c.f, occ = total ? c.f / total : 0;
      occBar.style.transform = `scaleX(${occ.toFixed(3)})`;
      occPct.textContent = Math.round(occ * 100) + '%';
      if (changed > -1) { const r = rooms[changed]; r.classList.remove('is-changed'); void r.offsetWidth; r.classList.add('is-changed'); }
      if (selected > -1) {
        panel.textContent = `Room ${rooms[selected].dataset.room} · ${describe(selected)}`;
        approve.hidden = !beds[selected].includes('p');
      } else { panel.textContent = 'Select a room to review it.'; approve.hidden = true; }
    };

    const focusRoom = i => {
      rooms.forEach((r, j) => r.tabIndex = j === i ? 0 : -1);
      rooms[i].focus();
    };
    rooms.forEach((room, i) => {
      room.tabIndex = i === 0 ? 0 : -1;
      room.addEventListener('click', () => { selected = selected === i ? -1 : i; rooms.forEach((r, j) => r.tabIndex = j === i ? 0 : -1); render(); });
      room.addEventListener('keydown', e => {
        const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length || 4;
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols }[e.key];
        if (e.key === 'Home') { e.preventDefault(); focusRoom(0); return; }
        if (e.key === 'End') { e.preventDefault(); focusRoom(rooms.length - 1); return; }
        if (step == null) return;
        e.preventDefault();
        const n = i + step; if (n >= 0 && n < rooms.length) focusRoom(n);
      });
    });
    approve.addEventListener('click', () => {
      if (selected < 0) return;
      beds[selected] = beds[selected].map(s => s === 'p' ? 'f' : s);
      render(selected);
    });

    // gentle auto-cycling: a vacant bed gets a request, a request gets approved. Paused while the visitor is
    // interacting, while offscreen, while the tab is hidden, and never with reduced motion.
    let visible = false, engaged = false, timer = 0;
    const tick = () => {
      if (!visible || engaged || document.hidden) return;
      const open = [];
      beds.forEach((b, i) => b.forEach((s, j) => { if (s !== 'f') open.push([i, j]); }));
      if (!open.length) { beds = initial.map(b => b.slice()); render(); return; }
      const [i, j] = open[Math.floor(Math.random() * open.length)];
      beds[i][j] = beds[i][j] === 'p' ? 'f' : 'p';
      render(i);
    };
    const schedule = () => { clearInterval(timer); timer = 0; if (!reduce && visible && !engaged) timer = setInterval(tick, 1800); };
    hostel.addEventListener('pointerenter', () => { engaged = true; schedule(); });
    hostel.addEventListener('pointerleave', () => { engaged = hostel.contains(document.activeElement); schedule(); });
    hostel.addEventListener('focusin', () => { engaged = true; schedule(); });
    hostel.addEventListener('focusout', e => { if (!hostel.contains(e.relatedTarget)) { engaged = false; schedule(); } });
    watch(hostel, v => { visible = v; schedule(); });
    render();
  }
})();
