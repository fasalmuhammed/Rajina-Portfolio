/* Hero: wires the murky-water surface, the character's float and parallax, and the button ripples.
   Every tunable lives in HERO_CONFIG below. */
(function () {
  const HERO_CONFIG = {
    water: {
      colors: {
        base: '#F3ECE2',     // water base (cream)
        mid: '#E4D3BF',      // murk (champagne beige)
        accent: '#E7B3C1',   // water accent (dusty rose)
        deep: '#B63E66',     // deepest shading (rose-pink accent)
        fade: '#F4EDE4',     // page background below the hero
      },
      murkiness: 0.6,        // 0 clear … 1 opaque
      rippleStrength: 1,     // cursor / touch disturbance multiplier
      rippleRadius: 30,      // px
      waveSpeed: 0.95,       // wave propagation speed, 0…1
      damping: 0.986,        // wave damping per step (lower = ripples die sooner)
      reflection: 0.6,       // reflection + glints
      refraction: 0.55,      // refraction distortion
      ambientSpeed: 1,       // idle swell speed
      ambientStrength: 1,    // idle swell height
      textureIntensity: 0.7, // surface / murk texture
      caustics: 0.5,         // underwater caustics
      simResolution: 320,    // simulation cells, desktop
      simResolutionMobile: 180,
      maxDpr: 1,             // device-pixel-ratio cap for rendering
      maxDprMobile: 1.5,
    },
    character: {
      floatIntensity: 1,     // 0 still … 1 default (≈9px drift) … 2 pronounced
      parallax: 1,           // cursor parallax of the arch, 0 to disable
    },
    buttonRipples: true,     // hovering a hero button sends a ring of ripples out from it
  };

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('water');
  const portrait = document.getElementById('portrait');
  if (!stage) return;

  const root = document.documentElement;
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const C = HERO_CONFIG.character;

  /* ---- character float ---- */
  if (portrait) portrait.style.setProperty('--float', (9 * C.floatIntensity).toFixed(1) + 'px');

  /* ---- water ---- */
  let water = null;
  const setMode = m => { root.dataset.water = m; };
  if (canvas && window.MurkWater) {
    canvas.addEventListener('murkwater:mode', e => setMode(e.detail));
    water = new MurkWater(canvas, Object.assign({}, HERO_CONFIG.water, { reducedMotion: reduceMQ.matches }));
    if (water.failed) { setMode('off'); water = null; }
    else window.heroWater = water;   // tweak live from the console: heroWater.set({ murkiness: .8 })
  } else setMode('off');

  const onReduce = () => water && water.set({ reducedMotion: reduceMQ.matches });
  reduceMQ.addEventListener ? reduceMQ.addEventListener('change', onReduce) : reduceMQ.addListener(onReduce);

  /* ---- button ripples ---- */
  if (HERO_CONFIG.buttonRipples) {
    stage.querySelectorAll('.btn').forEach(btn => btn.addEventListener('pointerenter', e => {
      if (water && e.pointerType !== 'touch') water.disturbOutline(btn.getBoundingClientRect(), 0.32);
    }));
  }

  /* ---- arch parallax (eased toward the pointer, idles when settled) ---- */
  if (portrait && C.parallax > 0) {
    const cur = { x: 0, y: 0 }, tgt = { x: 0, y: 0 };
    let raf = 0, prev = 0;
    const tick = now => {
      const dt = Math.min(0.05, (now - prev) / 1000 || 0.016); prev = now;
      const k = 1 - Math.exp(-dt / 0.5);
      cur.x += (tgt.x - cur.x) * k; cur.y += (tgt.y - cur.y) * k;
      portrait.style.setProperty('--px', cur.x.toFixed(4));
      portrait.style.setProperty('--py', cur.y.toFixed(4));
      raf = Math.abs(tgt.x - cur.x) + Math.abs(tgt.y - cur.y) > 0.001 ? requestAnimationFrame(tick) : 0;
    };
    addEventListener('pointermove', e => {
      if (reduceMQ.matches || e.pointerType === 'touch') return;
      tgt.x = Math.max(-1, Math.min(1, (e.clientX / innerWidth) * 2 - 1)) * C.parallax;
      tgt.y = Math.max(-1, Math.min(1, (e.clientY / innerHeight) * 2 - 1)) * C.parallax;
      if (!raf) { prev = performance.now(); raf = requestAnimationFrame(tick); }
    }, { passive: true });
  }

  window.HERO_CONFIG = HERO_CONFIG;
})();
