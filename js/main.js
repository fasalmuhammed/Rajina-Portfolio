(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  /* nav: compact state, scroll progress, mobile menu */
  const nav = $('#nav'), burger = $('#burger'), links = $('#navLinks');
  const indicator = $('#navIndicator'), progress = $('#scrollProgress');
  let ticking = false;
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      nav.classList.toggle('is-scrolled', scrollY > 8);
      const max = document.documentElement.scrollHeight - innerHeight;
      if (progress) progress.style.transform = `scaleX(${max > 0 ? Math.min(1, scrollY / max).toFixed(4) : 0})`;
    });
  };
  addEventListener('scroll', onScroll, { passive: true }); onScroll();

  const setMenu = open => {
    nav.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open);
    burger.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (open) { const first = $('a', links); first && first.focus({ preventScroll: true }); }
  };
  burger.addEventListener('click', () => setMenu(!nav.classList.contains('is-open')));
  $$('a', links).forEach(a => a.addEventListener('click', () => setMenu(false)));
  addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav.classList.contains('is-open')) { setMenu(false); burger.focus(); }
  });
  document.addEventListener('pointerdown', e => { if (nav.classList.contains('is-open') && !nav.contains(e.target)) setMenu(false); });

  /* active section: highlight the link and slide the indicator pill under it */
  const moveIndicator = () => {
    if (!indicator) return;
    const a = $('a.active:not(.btn)', links);
    indicator.classList.toggle('is-on', !!a);
    if (a) { indicator.style.width = a.offsetWidth + 'px'; indicator.style.transform = `translateX(${a.offsetLeft}px)`; }
  };
  const spy = new IntersectionObserver(entries => entries.forEach(en => {
    if (!en.isIntersecting) return;
    $$('a', links).forEach(a => a.classList.toggle('active', a.getAttribute('href') === '#' + en.target.id));
    moveIndicator();
  }), { rootMargin: '-45% 0px -50% 0px' });
  $$('main section[id]').forEach(s => spy.observe(s));
  addEventListener('resize', moveIndicator, { passive: true });

  /* hostel mock: seats slowly get allotted */
  const hg = $('#hostelGrid');
  if (hg) {
    const pattern = ['f', 'v', 'f', 'p', 'v', 'f', 'f', 'v', 'p', 'f', 'v', 'f'];
    pattern.forEach((st, i) => {
      const room = document.createElement('div'); room.className = 'room';
      room.innerHTML = `<span>${101 + i}</span><div><i class="${st}"></i><i class="${pattern[(i + 3) % 12]}"></i></div>`;
      hg.appendChild(room);
    });
    setInterval(() => {
      const open = $$('i.v, i.p', hg);
      if (!open.length) { $$('i', hg).forEach((s, i) => { s.className = pattern[(i * 5) % 12]; }); return; }
      const s = open[Math.floor(Math.random() * open.length)];
      s.className = s.classList.contains('p') ? 'f' : 'p';
    }, 1600);
  }

  /* contact form → mail app */
  const form = $('#contactForm'), note = $('#formNote');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const f = form.elements;
    const name = f.name.value.trim(), email = f.email.value.trim(), msg = f.message.value.trim();
    const bad = [[f.name, !name], [f.email, !/^\S+@\S+\.\S+$/.test(email)], [f.message, !msg]];
    bad.forEach(([el, isBad]) => el.setAttribute('aria-invalid', isBad));
    const first = bad.find(([, isBad]) => isBad);
    if (first) {
      note.textContent = first[0] === f.email && email ? 'That email address doesn’t look right — please check it.' : 'Please add your name, email and a message.';
      note.classList.add('err'); first[0].focus(); return;
    }
    note.classList.remove('err');
    location.href = `mailto:rajinac123@gmail.com?subject=${encodeURIComponent('Hello from ' + name)}&body=${encodeURIComponent(msg + '\n\n— ' + name + ' (' + email + ')')}`;
    note.textContent = 'Your email app should open now. Thank you!';
    form.reset();
  });

  /* FAQ: one open at a time */
  $$('.faq__item').forEach(d => d.addEventListener('toggle', () => { if (d.open) $$('.faq__item').forEach(o => { if (o !== d) o.open = false; }); }));

  $('#year').textContent = new Date().getFullYear();
})();
