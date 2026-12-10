/* Hero: the murky-water surface, the character's float and parallax, and the button ripples.
   Every tunable lives in HERO_CONFIG below. */
(function () {
  const HERO_CONFIG = {
    water: {
      colors: {
        base: '#F3ECE2',     // water base (cream)
        mid: '#E4D3BF',      // murk (champagne beige)
        accent: '#E7B3C1',   // water accent (dusty rose)
        deep: '#B63E66',     // deepest shading (rose accent)
        fade: '#F3ECE2',     // page background below the hero
      },
      murkiness: 0.6,        // 0 clear … 1 opaque
      rippleStrength: 1,     // cursor / touch disturbance multiplier
      rippleRadius: 30,      // px
      waveSpeed: 0.95,       // wave propagation speed, 0…1
      damping: 0.986,        // wave damping per step (lower = ripples die sooner)
      reflection: 0.6,       // reflection + glints
      refraction: 0.55,      // refraction distortion
      caustics: 0.5,         // underwater caustics
      ambientSpeed: 1,       // idle swell speed
      ambientStrength: 1,    // idle swell height
      textureIntensity: 0.7, // surface / murk texture
      simResolution: 320,    // simulation cells, desktop
      simResolutionMobile: 180,
      maxDpr: 1,             // device-pixel-ratio cap for rendering
      maxDprMobile: 1.5,
      maxPixels: 1400000,    // render-pixel budget (≈1440×970); bigger screens render a touch softer
    },
    character: {
      floatDistance: 6,      // px of vertical drift (4–8 reads as calm)
      floatDuration: 6,      // seconds per cycle
      parallax: 1,           // cursor parallax of the arch, 0 to disable
    },
    buttonRipples: true,     // hovering a hero button sends a ring of ripples out from it
  };

  const stage = document.getElementById('stage');
  const canvas = document.getElementById('water');
  const portrait = document.getElementById('portrait');
  if (!stage) return;
  window.HERO_CONFIG = HERO_CONFIG;

  const root = document.documentElement;
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)');
  const C = HERO_CONFIG.character;
  const gsap = window.gsap;

  /* ---- character float ---- */
  if (portrait) {
    portrait.style.setProperty('--float', C.floatDistance + 'px');
    portrait.style.animationDuration = C.floatDuration + 's';
    const shadow = portrait.parentElement;
    if (shadow) shadow.style.setProperty('--float-dur', C.floatDuration + 's');
  }

  /* ---- water: started once the page is idle so it never blocks first paint ---- */
  let water = null;
  const setMode = m => { root.dataset.water = m; };
  const startWater = () => {
    if (!canvas || !window.MurkWater) { setMode('off'); return; }
    canvas.addEventListener('murkwater:mode', e => setMode(e.detail));
    water = new MurkWater(canvas, Object.assign({}, HERO_CONFIG.water, {
      reducedMotion: reduceMQ.matches,
      ticker: gsap ? gsap.ticker : null,   // share GSAP's loop with Lenis and ScrollTrigger
    }));
    if (water.failed) { setMode('off'); water = null; }
    else window.heroWater = water;          // tweak live from the console: heroWater.set({ murkiness: .8 })
  };
  (window.requestIdleCallback || (cb => setTimeout(cb, 60)))(startWater, { timeout: 400 });

  const onReduce = () => water && water.set({ reducedMotion: reduceMQ.matches });
  reduceMQ.addEventListener ? reduceMQ.addEventListener('change', onReduce) : reduceMQ.addListener(onReduce);

  /* ---- button ripples ---- */
  if (HERO_CONFIG.buttonRipples) {
    stage.querySelectorAll('.btn').forEach(btn => btn.addEventListener('pointerenter', e => {
      if (water && e.pointerType !== 'touch') water.disturbOutline(btn.getBoundingClientRect(), 0.32);
    }));
  }

  /* ---- arch parallax, eased by GSAP (desktop pointers only) ---- */
  if (portrait && gsap && C.parallax > 0 && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    const p = { x: 0, y: 0 };
    const apply = () => { portrait.style.setProperty('--px', p.x.toFixed(4)); portrait.style.setProperty('--py', p.y.toFixed(4)); };
    const qx = gsap.quickTo(p, 'x', { duration: 1, ease: 'power3.out', onUpdate: apply });
    const qy = gsap.quickTo(p, 'y', { duration: 1, ease: 'power3.out', onUpdate: apply });
    addEventListener('pointermove', e => {
      if (reduceMQ.matches) return;
      qx(Math.max(-1, Math.min(1, (e.clientX / innerWidth) * 2 - 1)) * C.parallax);
      qy(Math.max(-1, Math.min(1, (e.clientY / innerHeight) * 2 - 1)) * C.parallax);
    }, { passive: true });
  }
})();
