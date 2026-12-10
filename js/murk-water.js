/* MurkWater — an interactive, GPU-simulated murky water surface.
   Standalone and dependency-free: works on any <canvas> with WebGL 1 or 2.

   How it works
   1. Simulation: a height field (R = height, G = vertical velocity) lives in two half-float textures
      that ping-pong every step. Each step solves the discrete wave equation, so ripples propagate,
      reflect, overlap and lose energy through damping. Pointer input is injected as smooth "drops".
   2. Shading: a full-screen fragment shader adds procedural ambient swell, derives surface normals
      from the combined height, refracts a procedural basin floor (with caustics) through the surface,
      mixes in suspended murk at two parallax depths, then lights it (diffuse, Fresnel reflection,
      specular glints) and fades the bottom edge into the page colour.

   Degrades on its own: no float render targets → ambient-only surface; no WebGL → `failed` is set and
   the caller keeps its CSS fallback. `reducedMotion` renders one still frame and ignores input.

   Usage:  const water = new MurkWater(canvas, { murkiness: .6 });   water.destroy();          */
(function (root) {
  'use strict';

  const DEFAULTS = {
    colors: {
      base: '#F3ECE2',    // shallow water / cream
      mid: '#E4D3BF',     // champagne murk
      accent: '#E7B3C1',  // dusty rose (deeper water, wave troughs)
      deep: '#B63E66',    // rose accent, used sparingly in the deepest shading
      fade: '#F4EDE4',    // page background the bottom edge dissolves into
    },
    murkiness: 0.6,          // 0 clear … 1 opaque
    rippleStrength: 1,       // multiplier for every pointer disturbance
    rippleRadius: 30,        // CSS px radius of a single disturbance
    waveSpeed: 0.95,         // 0…1; 1 is the fastest numerically stable propagation
    damping: 0.986,          // energy kept per simulation step (0.95 thick … 0.995 lively)
    reflection: 0.6,         // sky reflection + specular glints
    refraction: 0.55,        // how far the surface bends the basin and murk beneath it
    ambientSpeed: 1,         // speed of the idle swell
    ambientStrength: 1,      // height of the idle swell
    textureIntensity: 0.7,   // suspended-particle mottling in the murk
    caustics: 0.5,           // light network on the basin floor
    simResolution: 320,      // simulation cells along the longest side (desktop)
    simResolutionMobile: 180,
    maxDpr: 1,               // render-resolution cap (the water is soft; 1 is plenty)
    maxDprMobile: 1.5,
    maxPixels: 1400000,      // render-pixel budget; larger canvases render slightly softer to hold frame rate
    fadeBottom: 160,         // CSS px at the bottom that blend into colors.fade
    idleDrops: true,         // an occasional faint drip so the simulation is never fully still
    stepsPerSecond: 120,     // fixed simulation rate, independent of display refresh
    autoQuality: true,       // lower the render resolution if frames run slow
    reducedMotion: false,    // render a single still frame, no loop, no input
    eventTarget: null,       // where to listen for pointer input (defaults to window)
    ticker: null,            // optional shared loop with add(fn)/remove(fn), e.g. gsap.ticker; else requestAnimationFrame
  };

  const MAX_DROPS = 24;
  const DROP_HEIGHT = 0.22;  // base height of a strength-1 disturbance

  /* ---------- shaders ---------- */
  const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const PREC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

  // inject up to MAX_DROPS smooth cosine bumps
  const DROP_FRAG = PREC + `
uniform sampler2D uState;
uniform vec2 uSize;               // simulation domain in CSS px
uniform vec4 uDrops[${MAX_DROPS}]; // x, y (px, origin bottom-left), radius px, height
uniform int uCount;
varying vec2 vUv;
void main() {
  vec4 s = texture2D(uState, vUv);
  vec2 p = vUv * uSize;
  for (int i = 0; i < ${MAX_DROPS}; i++) {
    if (i >= uCount) break;
    vec4 d = uDrops[i];
    float k = length(p - d.xy) / d.z;
    if (k < 1.0) s.r += d.w * (0.5 + 0.5 * cos(k * 3.14159265));
  }
  gl_FragColor = s;
}`;

  // one step of the discrete wave equation
  const STEP_FRAG = PREC + `
uniform sampler2D uState;
uniform vec2 uTexel;
uniform float uC;       // propagation coefficient (<= 2 for stability)
uniform float uDamp;
varying vec2 vUv;
void main() {
  vec4 s = texture2D(uState, vUv);
  float avg = (texture2D(uState, vUv - vec2(uTexel.x, 0.0)).r +
               texture2D(uState, vUv + vec2(uTexel.x, 0.0)).r +
               texture2D(uState, vUv - vec2(0.0, uTexel.y)).r +
               texture2D(uState, vUv + vec2(0.0, uTexel.y)).r) * 0.25;
  s.g += (avg - s.r) * uC;
  s.g *= uDamp;
  s.r += s.g;
  s.r *= 0.9995;        // gentle relaxation back to a flat rest level
  gl_FragColor = s;
}`;

  const RENDER_FRAG = PREC + `
uniform sampler2D uState;
uniform float uSimOn;
uniform vec2 uSimTexel;
uniform float uNormal;     // sim slope → normal tilt (already divided by cell size)
uniform vec2 uRes;         // canvas size in CSS px
uniform float uTime;
uniform vec3 uBase, uMid, uAccent, uDeep, uFade;
uniform float uMurk, uRefl, uRefr, uTex, uCaus, uAmb, uFadePx;
uniform vec2 uLight;       // soft light pool position (uv)
varying vec2 vUv;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);   // quintic: smooth slopes, no creases
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 m = mat2(1.6, 1.2, -1.2, 1.6);
  for (int i = 0; i < 3; i++) { v += a * noise(p); p = m * p; a *= 0.5; }
  return v / 0.875;
}
// idle swell: domain-warped crossing wave trains plus a little chop
float swell(vec2 p, float t) {
  vec2 w = vec2(noise(p * 0.35 + vec2(0.0, t * 0.05)), noise(p * 0.35 + vec2(5.2, -t * 0.04))) - 0.5;
  vec2 q = p + w * 1.5;
  float h = sin(dot(q, vec2(0.86, 0.50)) * 1.10 + t * 0.75) * 0.40
          + sin(dot(q, vec2(-0.42, 0.90)) * 1.75 + t * 1.05) * 0.26
          + sin(dot(q, vec2(0.98, -0.20)) * 2.90 - t * 1.35) * 0.08;
  h += (noise(q * 2.0 + vec2(t * 0.25, -t * 0.18)) - 0.5) * 0.45;
  return h + (noise(q * 4.6 - vec2(t * 0.35, t * 0.30)) - 0.5) * 0.05;
}
// tileable caustic network
float caustic(vec2 uv, float time) {
  vec2 p = mod(uv * 6.2831853, 6.2831853) - 250.0;
  vec2 i = p;
  float c = 1.0, inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float t = time * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(t - i.x) + sin(t + i.y), sin(t - i.y) + cos(t + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + t) / inten), p.y / (cos(i.y + t) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}

void main() {
  vec2 px = vUv * uRes;          // CSS px, origin bottom-left
  vec2 p = px / 180.0;           // world units
  float t = uTime;

  // surface slope = interactive simulation + ambient swell
  vec2 grad = vec2(0.0);
  if (uSimOn > 0.5) {
    float hl = texture2D(uState, vUv - vec2(uSimTexel.x, 0.0)).r;
    float hr = texture2D(uState, vUv + vec2(uSimTexel.x, 0.0)).r;
    float hd = texture2D(uState, vUv - vec2(0.0, uSimTexel.y)).r;
    float hu = texture2D(uState, vUv + vec2(0.0, uSimTexel.y)).r;
    grad = vec2(hr - hl, hu - hd) * uNormal;
  }
  vec2 sp = px / 120.0, e = vec2(0.02, 0.0);
  float a0 = swell(sp, t);
  grad += vec2(swell(sp + e.xy, t) - a0, swell(sp + e.yx, t) - a0) / e.x * 0.042 * uAmb;
  vec3 n = normalize(vec3(-grad, 1.0));

  // basin depth: slow, broad variation, a little deeper toward the lower right
  float depth = smoothstep(0.15, 0.85, fbm(p * 0.22 + vec2(1.7, 3.1)));
  depth = clamp(depth * 0.7 + (1.0 - vUv.y) * 0.18 + smoothstep(0.35, 1.0, vUv.x) * 0.14 + 0.06, 0.0, 1.0);

  // refraction: the floor seen through the bent surface, further displaced where deeper
  vec2 fp = p + n.xy * uRefr * (0.8 + depth * 1.6);
  vec3 floorCol = mix(uBase, uMid, smoothstep(0.15, 0.9, depth));
  floorCol = mix(floorCol, uAccent, smoothstep(0.5, 1.0, depth) * 0.6);
  float caus = caustic(fp * 0.32, t * 0.33);
  floorCol += caus * uCaus * (1.0 - depth * 0.6) * vec3(1.0, 0.975, 0.95) * 0.32;

  // suspended murk at two depths, each with its own parallax and drift
  float m1 = fbm(fp * 1.25 + vec2(t * 0.030, -t * 0.020));
  float m2 = fbm(p * 2.6 + n.xy * uRefr * 0.9 - vec2(t * 0.050, t * 0.015));
  float murk = uMurk * (0.5 + 0.5 * depth) * (1.0 + (m1 - 0.5) * uTex * 1.2);
  vec3 murkCol = mix(uMid, uAccent, clamp(0.3 + 0.45 * m2 * uTex + depth * 0.2, 0.0, 1.0));
  vec3 col = mix(floorCol, murkCol, clamp(murk, 0.0, 1.0));
  col += (m2 - 0.5) * uTex * 0.035;

  // lighting: key light from the upper left
  vec3 L = normalize(vec3(-0.5, 0.6, 0.62));
  float diff = dot(n, L) - L.z;                          // 0 on a flat surface
  col *= 1.0 + diff * 1.5;
  col = mix(col, uDeep, clamp(-diff * 0.9, 0.0, 0.22)); // troughs blush rose

  // Fresnel sky reflection
  vec3 R = reflect(vec3(0.0, 0.0, -1.0), n);
  float fres = pow(1.0 - clamp(n.z, 0.0, 1.0), 2.0);
  vec3 sky = mix(uMid, vec3(1.0, 0.988, 0.97), smoothstep(-0.25, 0.5, R.y - R.x * 0.4));
  col = mix(col, sky, clamp(fres * uRefl * 9.0, 0.0, 0.55));

  // specular: tight glints plus a broad sheen, measured against a flat surface
  vec3 Hv = normalize(vec3(-0.12, 0.15, 1.0));
  float nh = max(dot(n, Hv), 0.0);
  float spec = pow(nh, 420.0) * 0.75 + max(pow(nh, 36.0) - pow(Hv.z, 36.0), 0.0) * 0.45;
  col += spec * uRefl * vec3(1.0, 0.985, 0.96);

  // soft cinematic light: broad wash from the top left plus a pool that trails the pointer
  col *= 0.975 + 0.05 * smoothstep(1.3, -0.2, vUv.x * 0.8 - vUv.y * 0.6 + 0.4);
  vec2 lp = (vUv - uLight) * vec2(uRes.x / uRes.y, 1.0);
  col += vec3(1.0, 0.97, 0.95) * exp(-dot(lp, lp) * 5.0) * 0.035;

  // dissolve the bottom edge into the page background
  float fade = smoothstep(0.0, uFadePx, px.y);
  col = mix(uFade, col, fade * fade * (3.0 - 2.0 * fade));
  col += (hash(px + fract(t)) - 0.5) / 255.0 * fade;     // dither against banding
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  /* ---------- helpers ---------- */
  const hex = h => {
    const n = parseInt(h.replace('#', ''), 16);
    return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  };

  function compile(gl, type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(s); gl.deleteShader(s); throw new Error(log); }
    return s;
  }
  function program(gl, vs, fsSrc) {
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    gl.bindAttribLocation(p, 0, 'aPos');
    gl.linkProgram(p);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const name = gl.getActiveUniform(p, i).name.replace(/\[0\]$/, ''); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  class MurkWater {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.o = Object.assign({}, DEFAULTS, options, { colors: Object.assign({}, DEFAULTS.colors, options.colors) });
      this.mode = 'off';           // 'sim' | 'ambient' | 'static' | 'off'
      this.failed = false;
      this._drops = [];
      this._time = 8;              // start mid-swell so the first frame already has shape
      this._acc = 0;
      this._visible = true;
      this._running = false;
      this._scale = 1;
      this._light = { x: 0.3, y: 0.55, tx: 0.3, ty: 0.55 };
      this._frame = this._frame.bind(this);
      this._tick = () => this._frame(performance.now());
      this._handlers = [];
      this._mobile = matchMedia('(pointer: coarse)').matches || innerWidth < 760;

      if (!this._initGL()) { this.failed = true; return; }
      this._bind();
      this.resize();
      if (this.o.reducedMotion) this.renderStill(); else this.start();
    }

    /* ----- setup ----- */
    _initGL() {
      const attrs = { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' };
      let gl = null, v2 = false;
      try {
        gl = this.canvas.getContext('webgl2', attrs); v2 = !!gl;
        if (!gl) gl = this.canvas.getContext('webgl', attrs) || this.canvas.getContext('experimental-webgl', attrs);
      } catch (e) { gl = null; }
      if (!gl) return false;
      this.gl = gl; this.v2 = v2;
      try {
        const vs = compile(gl, gl.VERTEX_SHADER, VERT);
        this.progRender = program(gl, vs, RENDER_FRAG);
        this.progStep = program(gl, vs, STEP_FRAG);
        this.progDrop = program(gl, vs, DROP_FRAG);
        gl.deleteShader(vs);
      } catch (e) {
        console.warn('[MurkWater] shader setup failed:', e.message);
        return false;
      }
      this.quad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      this.fmt = this._floatFormat();
      this.dropData = new Float32Array(MAX_DROPS * 4);
      return true;
    }

    _floatFormat() {
      const gl = this.gl;
      if (this.v2) {
        if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) return null;
        return { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT, linear: true };
      }
      const hf = gl.getExtension('OES_texture_half_float');
      if (!hf) return null;
      gl.getExtension('EXT_color_buffer_half_float');
      return { internal: gl.RGBA, format: gl.RGBA, type: hf.HALF_FLOAT_OES, linear: !!gl.getExtension('OES_texture_half_float_linear') };
    }

    _target(w, h) {
      const gl = this.gl, f = this.fmt;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      const filter = f.linear ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, f.internal, w, h, 0, f.format, f.type, null);
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      if (ok) { gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!ok) { gl.deleteFramebuffer(fb); gl.deleteTexture(tex); return null; }
      return { tex, fb };
    }

    _freeTargets() {
      const gl = this.gl;
      (this.targets || []).forEach(t => { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.tex); });
      this.targets = null;
    }

    _bind() {
      const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); this._handlers.push([el, type, fn, opts]); };
      const evt = this.o.eventTarget || window;
      on(evt, 'pointermove', e => { if (e.pointerType !== 'touch') this._input(e.clientX, e.clientY, false); }, { passive: true });
      on(evt, 'pointerdown', e => { if (e.pointerType !== 'touch') this._input(e.clientX, e.clientY, true); }, { passive: true });
      on(evt, 'touchstart', e => { const t = e.touches[0]; if (t) this._input(t.clientX, t.clientY, true); }, { passive: true });
      on(evt, 'touchmove', e => { const t = e.touches[0]; if (t) this._input(t.clientX, t.clientY, false); }, { passive: true });
      on(document, 'visibilitychange', () => this._sync());
      on(this.canvas, 'webglcontextlost', e => { e.preventDefault(); this._lost = true; this.stop(); this.mode = 'off'; this._emit(); });
      on(this.canvas, 'webglcontextrestored', () => {
        this._lost = false; this.targets = null;
        if (this._initGL()) { this.resize(); this.o.reducedMotion ? this.renderStill() : this.start(); }
      });

      this._ro = new ResizeObserver(() => { this.resize(); if (this.o.reducedMotion) this.renderStill(); });
      this._ro.observe(this.canvas);
      this._io = new IntersectionObserver(([en]) => { this._visible = en.isIntersecting; this._sync(); }, { rootMargin: '80px' });
      this._io.observe(this.canvas);
    }

    _emit() { this.canvas.dispatchEvent(new CustomEvent('murkwater:mode', { detail: this.mode })); }

    /* ----- sizing ----- */
    resize() {
      if (!this.gl || this._lost) return;
      const r = this.canvas.getBoundingClientRect();
      const cw = Math.max(1, r.width), ch = Math.max(1, r.height);
      this.cssW = cw; this.cssH = ch;
      let dpr = Math.min(devicePixelRatio || 1, this._mobile ? this.o.maxDprMobile : this.o.maxDpr) * this._scale;
      const px = cw * ch * dpr * dpr;
      if (this.o.maxPixels && px > this.o.maxPixels) dpr *= Math.sqrt(this.o.maxPixels / px);
      const w = Math.max(1, Math.round(cw * dpr)), h = Math.max(1, Math.round(ch * dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }

      // simulation grid keeps the canvas aspect so ripples stay round
      const cells = this._mobile ? this.o.simResolutionMobile : this.o.simResolution;
      const k = cells / Math.max(cw, ch);
      const sw = Math.max(16, Math.round(cw * k)), sh = Math.max(16, Math.round(ch * k));
      if (this.o.reducedMotion || !this.fmt) {
        this._freeTargets();
        this.mode = this.o.reducedMotion ? 'static' : 'ambient';
      } else if (!this.targets || this.simW !== sw || this.simH !== sh) {
        this._freeTargets();
        const a = this._target(sw, sh), b = a && this._target(sw, sh);
        if (a && b) { this.targets = [a, b]; this.simW = sw; this.simH = sh; this.mode = 'sim'; }
        else {
          if (a) { this.gl.deleteFramebuffer(a.fb); this.gl.deleteTexture(a.tex); }
          this.fmt = null; this.mode = 'ambient';
        }
      }
      this.cellPx = cw / (this.simW || cw);
      this._emit();
    }

    /* ----- input ----- */
    _input(cx, cy, burst) {
      if (!this.gl || this.o.reducedMotion) return;
      const r = this.canvas.getBoundingClientRect();
      const x = cx - r.left, y = cy - r.top;
      if (x < -40 || y < -40 || x > r.width + 40 || y > r.height + 40) { this._last = null; return; }
      this._light.tx = x / r.width; this._light.ty = 1 - y / r.height;
      const now = performance.now(), last = this._last;
      if (burst) this.disturb(x, y, 2.4, 1.3);
      if (last && now - last.t < 140) {
        const dx = x - last.x, dy = y - last.y, dist = Math.hypot(dx, dy);
        if (dist > 0.5) {
          const speed = dist / Math.max(4, now - last.t);              // px per ms
          const k = Math.min(1.6, 0.25 + speed * 0.7);                  // faster → stronger
          const n = Math.min(10, Math.max(1, Math.ceil(dist / (this.o.rippleRadius * 0.5))));
          for (let i = 1; i <= n; i++) this.disturb(last.x + dx * i / n, last.y + dy * i / n, k / Math.sqrt(n), 1);
        }
      }
      this._last = { x, y, t: now };
    }

    /** Disturb the surface at (x, y) in CSS px relative to the canvas. Negative strength lifts. */
    disturb(x, y, strength = 1, radiusScale = 1) {
      if (this.mode !== 'sim' || this._drops.length >= MAX_DROPS) return;
      this._drops.push([x, this.cssH - y, Math.max(this.cellPx * 1.5, this.o.rippleRadius * radiusScale), -strength * DROP_HEIGHT * this.o.rippleStrength]);
    }

    /** Ring of gentle disturbances along a DOMRect's outline (e.g. a hovered button). */
    disturbOutline(rect, strength = 0.35) {
      const r = this.canvas.getBoundingClientRect();
      const x0 = rect.left - r.left, y0 = rect.top - r.top, w = rect.width, h = rect.height;
      const per = 2 * (w + h), n = Math.min(14, Math.max(6, Math.round(per / 34)));
      for (let i = 0; i < n; i++) {
        let d = (i + 0.5) / n * per, x, y;
        if (d < w) { x = x0 + d; y = y0; }
        else if ((d -= w) < h) { x = x0 + w; y = y0 + d; }
        else if ((d -= h) < w) { x = x0 + w - d; y = y0 + h; }
        else { x = x0; y = y0 + h - (d - w); }
        this.disturb(x, y, strength, 0.55);
      }
    }

    /* ----- loop ----- */
    start() {
      if (!this.gl || this.o.reducedMotion) return;
      this._wanted = true; this._sync();
    }
    stop() {
      this._wanted = false; this._sync();
    }
    _sync() {
      const run = this._wanted && this._visible && !document.hidden && !this._lost;
      const T = this.o.ticker;
      if (run && !this._running) {
        this._running = true; this._prev = performance.now();
        if (T) T.add(this._tick); else this._raf = requestAnimationFrame(this._frame);
      } else if (!run && this._running) {
        this._running = false;
        if (T) T.remove(this._tick); else cancelAnimationFrame(this._raf);
      }
    }

    _frame(now) {
      if (!this._running) return;
      const dt = Math.min(0.1, (now - this._prev) / 1000); this._prev = now;
      this._time = (this._time + dt * this.o.ambientSpeed) % 3600;
      const L = this._light, kl = 1 - Math.exp(-dt / 0.6);
      L.x += (L.tx - L.x) * kl; L.y += (L.ty - L.y) * kl;

      if (this.mode === 'sim') {
        if (this.o.idleDrops && now > (this._nextDrip || 0)) {
          if (this._nextDrip) this.disturb(Math.random() * this.cssW, Math.random() * this.cssH * 0.85, 0.5 + Math.random() * 0.4, 0.8);
          this._nextDrip = now + 2600 + Math.random() * 3800;
        }
        const h = 1 / this.o.stepsPerSecond;
        this._acc += dt;
        let n = 0;
        while (this._acc >= h && n < 6) { this._step(); this._acc -= h; n++; }
        if (n === 6) this._acc = 0;
      }
      this._render();
      if (this.o.autoQuality) this._quality(dt);
      if (!this.o.ticker) this._raf = requestAnimationFrame(this._frame);
    }

    // after a warm-up (page load stutters), step resolution down only on two slow windows in a row
    _quality(dt) {
      this._qw = (this._qw || 0) + 1;
      if (this._qw < 150) return;
      this._qa = (this._qa || 0) + dt; this._qn = (this._qn || 0) + 1;
      if (this._qn < 90) return;
      const slow = this._qa / this._qn > 0.028; this._qa = 0; this._qn = 0;
      this._slow = slow ? (this._slow || 0) + 1 : 0;
      if (this._slow >= 2 && this._scale > 0.55) { this._scale *= 0.8; this._slow = 0; this.resize(); }
    }

    _pass(prog, write) {
      const gl = this.gl, src = this.targets[0], dst = this.targets[1];
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb);
      gl.viewport(0, 0, this.simW, this.simH);
      gl.useProgram(prog.p);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(prog.u.uState, 0);
      write(prog.u);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.targets = [dst, src];
    }

    _step() {
      const gl = this.gl;
      if (this._drops.length) {
        const d = this.dropData; d.fill(0);
        this._drops.forEach((v, i) => d.set(v, i * 4));
        const count = this._drops.length; this._drops.length = 0;
        this._pass(this.progDrop, u => { gl.uniform2f(u.uSize, this.cssW, this.cssH); gl.uniform4fv(u.uDrops, d); gl.uniform1i(u.uCount, count); });
      }
      const c = 2 * Math.max(0.05, Math.min(1, this.o.waveSpeed));
      this._pass(this.progStep, u => { gl.uniform2f(u.uTexel, 1 / this.simW, 1 / this.simH); gl.uniform1f(u.uC, c); gl.uniform1f(u.uDamp, this.o.damping); });
    }

    _render() {
      const gl = this.gl, o = this.o, P = this.progRender, u = P.u, C = o.colors;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(P.p);
      const sim = this.mode === 'sim' && this.targets;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, sim ? this.targets[0].tex : null);
      gl.uniform1i(u.uState, 0);
      gl.uniform1f(u.uSimOn, sim ? 1 : 0);
      gl.uniform2f(u.uSimTexel, 1 / (this.simW || 1), 1 / (this.simH || 1));
      gl.uniform1f(u.uNormal, 24 / (this.cellPx || 1));
      gl.uniform2f(u.uRes, this.cssW, this.cssH);
      gl.uniform1f(u.uTime, this._time);
      gl.uniform3fv(u.uBase, hex(C.base)); gl.uniform3fv(u.uMid, hex(C.mid));
      gl.uniform3fv(u.uAccent, hex(C.accent)); gl.uniform3fv(u.uDeep, hex(C.deep)); gl.uniform3fv(u.uFade, hex(C.fade));
      gl.uniform1f(u.uMurk, o.murkiness); gl.uniform1f(u.uRefl, o.reflection); gl.uniform1f(u.uRefr, o.refraction);
      gl.uniform1f(u.uTex, o.textureIntensity); gl.uniform1f(u.uCaus, o.caustics); gl.uniform1f(u.uAmb, o.ambientStrength);
      gl.uniform1f(u.uFadePx, o.fadeBottom);
      gl.uniform2f(u.uLight, this._light.x, this._light.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (!this._shown) { this._shown = true; this.canvas.classList.add('is-ready'); }
    }

    /** Draw one frame without starting the loop (used for reduced motion). */
    renderStill() { if (this.gl && !this._lost) this._render(); }

    /** Change settings at runtime, e.g. water.set({ murkiness: .8 }). */
    set(options) {
      const resim = 'simResolution' in options || 'simResolutionMobile' in options || 'maxDpr' in options || 'maxDprMobile' in options;
      Object.assign(this.o, options, options.colors ? { colors: Object.assign({}, this.o.colors, options.colors) } : {});
      if (resim) { this.targets && this._freeTargets(); this.resize(); }
      if ('reducedMotion' in options) { if (options.reducedMotion) { this.stop(); this.resize(); this.renderStill(); } else { this.resize(); this.start(); } }
      else if (!this._running) this.renderStill();
    }

    destroy() {
      this.stop();
      this._handlers.forEach(([el, type, fn, opts]) => el.removeEventListener(type, fn, opts));
      this._handlers = [];
      this._ro && this._ro.disconnect(); this._io && this._io.disconnect();
      const gl = this.gl;
      if (gl) {
        this._freeTargets();
        [this.progRender, this.progStep, this.progDrop].forEach(p => p && gl.deleteProgram(p.p));
        gl.deleteBuffer(this.quad);
        const lose = gl.getExtension('WEBGL_lose_context'); lose && lose.loseContext();
      }
      this.gl = null;
    }
  }

  MurkWater.defaults = DEFAULTS;
  root.MurkWater = MurkWater;
})(window);
