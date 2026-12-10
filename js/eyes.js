/* Eye tracking.
   The eye frames are ordered along four gaze axes (left / right / up / down), including optical-flow
   in-betweens. Each animation frame the gaze is eased toward the pointer, mapped onto one axis, and the
   two neighbouring frames on that axis are blended on a canvas — so the movement is continuous, not stepped. */
(function () {
  const D = window.EYE_DATA;
  const portrait = document.getElementById('portrait');
  const figure = document.getElementById('figure');
  const canvas = document.getElementById('eyes');
  if (!D || !portrait || !canvas) return;

  const E = D.eyes;
  Object.assign(canvas.style, { left: E.left * 100 + '%', top: E.top * 100 + '%', width: E.width * 100 + '%', height: E.height * 100 + '%' });
  const ctx = canvas.getContext('2d');

  // load every frame once
  const cache = {};
  const load = name => cache[name] || (cache[name] = new Promise(res => {
    const im = new Image(); im.decoding = 'async';
    im.onload = () => (im.decode ? im.decode() : Promise.resolve()).catch(() => {}).then(() => res(im));
    im.onerror = () => res(null);
    im.src = 'assets/eyes/' + name;
  }));
  const names = new Set(); Object.values(D.axes).forEach(seq => seq.forEach(([, n]) => names.add(n)));
  const imgs = {};
  const ready = Promise.all([...names].map(n => load(n).then(im => { imgs[n] = im; })));

  // axis extents (how far each axis can turn)
  const MAX = {}; for (const [k, seq] of Object.entries(D.axes)) MAX[k] = seq[seq.length - 1][0];

  /* gaze state */
  const target = { x: 0, y: 0 }, gaze = { x: 0, y: 0 };
  let lastInput = 0, wanderAt = 0;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function aim(px, py) {
    const r = portrait.getBoundingClientRect();
    const cx = r.left + r.width * (E.left + E.width / 2);
    const cy = r.top + r.height * (E.top + E.height * 0.55);
    const dx = px - cx, dy = cy - py;
    let x = dx / Math.max(innerWidth * 0.34, 280);
    let y = dy / Math.max(innerHeight * 0.36, 260);
    // pointer resting on her face → she looks right at you
    const near = Math.hypot(dx / (r.width * 0.32), dy / (r.height * 0.16));
    if (near < 1) { const k = near * near; x *= k; y *= k; }
    target.x = Math.max(-1, Math.min(1, x));
    target.y = Math.max(-1, Math.min(1, y));
    lastInput = performance.now();
  }
  addEventListener('pointermove', e => aim(e.clientX, e.clientY), { passive: true });
  addEventListener('touchstart', e => e.touches[0] && aim(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  addEventListener('touchmove', e => e.touches[0] && aim(e.touches[0].clientX, e.touches[0].clientY), { passive: true });
  document.addEventListener('mouseleave', () => { target.x = 0; target.y = 0; });

  // idle: drift between a few gentle looks so she never freezes
  const LOOKS = [[0, 0], [-0.55, 0.05], [0, 0], [0.5, 0.1], [0.1, 0.45], [0, 0], [-0.3, -0.25], [0, 0]];
  let lookIdx = 0;

  /* map a 2D gaze onto one axis + magnitude. Near the diagonals the magnitude shrinks,
     so switching axes always happens close to the centre where neighbouring frames look alike. */
  function pick(x, y) {
    const ax = Math.abs(x), ay = Math.abs(y);
    if (ax >= ay) return { axis: x < 0 ? 'left' : 'right', m: Math.max(0, ax - 0.55 * ay) };
    return { axis: y > 0 ? 'up' : 'down', m: Math.max(0, ay - 0.55 * ax) };
  }

  let sized = false, lastKey = '';
  function draw(axis, m) {
    const seq = D.axes[axis]; const v = Math.min(m, 1) * MAX[axis];
    let i = 0; while (i < seq.length - 2 && seq[i + 1][0] < v) i++;
    const a = seq[i], b = seq[i + 1];
    const w = Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0] || 1)));
    const key = a[1] + b[1] + Math.round(w * 64);
    if (key === lastKey) return;
    lastKey = key;
    const A = imgs[a[1]], B = imgs[b[1]];
    if (!A || !B) return;
    if (!sized) { canvas.width = A.naturalWidth; canvas.height = A.naturalHeight; sized = true; }
    ctx.globalAlpha = 1; ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(A, 0, 0);
    if (w > 0.01) { ctx.globalAlpha = w; ctx.drawImage(B, 0, 0); }
  }

  let prev = performance.now(), tilt = { x: 0, y: 0 };
  function frame(now) {
    const dt = Math.min(50, now - prev) / 1000; prev = now;

    if (now - lastInput > 4000 && !reduce) {           // idle wander
      if (now > wanderAt) { lookIdx = (lookIdx + 1) % LOOKS.length; [target.x, target.y] = LOOKS[lookIdx]; wanderAt = now + 1400 + Math.random() * 1200; }
    }

    // critically-damped-feeling ease (time-constant ≈ 110 ms), frame-rate independent
    const k = 1 - Math.exp(-dt / 0.11);
    gaze.x += (target.x - gaze.x) * k; gaze.y += (target.y - gaze.y) * k;
    const p = pick(gaze.x, gaze.y); draw(p.axis, p.m);

    // the head leans a touch toward the pointer (carries the diagonals)
    const kt = 1 - Math.exp(-dt / 0.35);
    tilt.x += (gaze.x - tilt.x) * kt; tilt.y += (gaze.y - tilt.y) * kt;
    if (figure && !reduce) figure.style.transform = `rotateY(${(tilt.x * 5).toFixed(2)}deg) rotateX(${(tilt.y * 3.5).toFixed(2)}deg) translate3d(${(tilt.x * 4).toFixed(1)}px, ${(-tilt.y * 3).toFixed(1)}px, 0)`;

    requestAnimationFrame(frame);
  }
  ready.then(() => { draw('left', 0); requestAnimationFrame(frame); });
})();
