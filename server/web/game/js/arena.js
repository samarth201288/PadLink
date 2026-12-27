// =====================================================================
// Shadow Clash — moonlit arena, lighting, atmosphere and post-processing
// =====================================================================
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  rng, makeFloorTextures, makeClothBump, makeMetalRough, makeGlowTexture, makeFireTexture,
  makePetalTexture, makeShockwaveTexture, makeMoonTexture, makeBannerTexture, makeShieldTexture,
  makePuffTexture, makeRuneRingTexture, makeWindowTexture,
} from './textures.js';

// Night-noir grade: crushed blue shadows, warm highlights, heavy cinematic vignette.
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVignette: { value: 0.62 }, uGrain: { value: 0.03 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime; uniform float uVignette; uniform float uGrain; varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      float lum = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      // gentle contrast S-curve (keeps highlights, deepens the night)
      c.rgb = mix(c.rgb, c.rgb * c.rgb * (3.0 - 2.0 * c.rgb), 0.34);
      // take a little red out of the mid-tones so the night reads blue, not pink
      c.rgb.b += (1.0 - lum) * 0.012;
      // split-tone: teal shadows, warm highlights
      c.rgb += vec3(-0.020, 0.006, 0.032) * (1.0 - lum) + vec3(0.026, 0.006, -0.016) * lum;
      vec2 q = vUv - 0.5;
      float d = length(q * vec2(1.06, 1.26));
      float vig = smoothstep(0.30, 0.84, d);
      c.rgb *= 1.0 - uVignette * vig;
      float n = hash(gl_FragCoord.xy * 0.71 + fract(uTime) * 113.0) - 0.5;
      c.rgb += n * uGrain * (1.0 - 0.45 * lum) * (1.0 - vig * 0.6);
      gl_FragColor = vec4(clamp(c.rgb, 0.0, 1.0), 1.0);
    }`,
};

function hdrColor(r, g, b) { return new THREE.Color().setRGB(r, g, b); }

export class Arena {
  constructor(canvas) {
    this.canvas = canvas;
    this.quality = 'high';
    this._perfLevel = 0;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    this._direct = false;
    this.weakGpu = false;
    this.gpu = '';
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      this.gpu = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
      this.weakGpu = /(intel.*(hd|uhd) graphics|swiftshader|llvmpipe|softpipe|software|basic render|mali-|adreno [1-5]|powervr)/i.test(this.gpu);
    } catch (e) { /* ignore */ }

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x050a16, 0.019);
    this.camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 240);
    this.camera.position.set(0, 2.1, 10.6);
    this.camera.lookAt(0, 1.25, 0);

    this.aniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.r = rng(2027);
    this._t = 0;
    this._bannerMeshes = [];
    this._flames = [];
    this._lights = [];
    this._petalSystems = [];
    this._puffs = [];
    this._moonHalos = [];
    this._fgClusters = [];
    this._nextFlash = 9 + Math.random() * 9;
    this._flashT = 0;
    this._flashDur = 0.5;

    this._makeTextures();
    this._makeEnvironment();
    this._buildSky();
    this._buildBackdrop();
    this._buildArena();
    this._buildTrees();
    this._buildBanners();
    this._buildLights();
    this._mergeStatic();
    this._buildForeground();
    this._buildPost();
    this.resize();
    // weak / software GPUs start directly in the lightest mode
    if (this.weakGpu) this.setPerfLevel(2);
  }

  // ---------------------------------------------------------------- textures
  _makeTextures() {
    this.tex = {
      glow: makeGlowTexture(),
      fire: makeFireTexture(),
      petal: makePetalTexture(),
      shock: makeShockwaveTexture(),
      moon: makeMoonTexture(),
      clothBump: makeClothBump(),
      metalRough: makeMetalRough(),
      shield: makeShieldTexture(),
      puff: makePuffTexture(),
      rune: makeRuneRingTexture(),
      win: makeWindowTexture(),
    };
    this.floorTex = makeFloorTextures(this.aniso);
  }

  _makeEnvironment() {
    const env = new THREE.Scene();
    env.background = new THREE.Color(0x05070f);
    const add = (r, g, b, x, y, z, sx, sy, sz) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), new THREE.MeshBasicMaterial({ color: hdrColor(r, g, b) }));
      m.position.set(x, y, z); m.scale.set(sx, sy, sz); env.add(m);
    };
    add(0.15, 0.25, 0.70, 0, 8, -2, 11, 4, 11);        // cool night sky overhead
    add(0.62, 0.28, 0.10, 5, 1.6, 3, 2.5, 2.5, 2.5);   // brazier fire left/front
    add(0.55, 0.24, 0.085, -5, 1.5, 2, 2.2, 2.2, 2.2); // brazier fire right/front
    add(0.55, 0.06, 0.085, -3, 2.2, -6, 4, 3, 1.5);    // crimson rim
    add(0.035, 0.18, 0.72, 3.5, 2.4, -6, 4, 3, 1.5);   // cyan rim
    add(0.12, 0.15, 0.28, 0, 4, 7, 3.5, 3.5, 2);       // faint cool front bounce
    const pm = new THREE.PMREMGenerator(this.renderer);
    const rt = pm.fromScene(env, 0.035, 0.1, 80);
    this.scene.environment = rt.texture;
    pm.dispose();
    env.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }

  // ---------------------------------------------------------------- sky
  _buildSky() {
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color('#01020a') }, mid: { value: new THREE.Color('#050d1f') },
        horizon: { value: new THREE.Color('#0d1c38') }, glow: { value: new THREE.Color('#2b4a80') },
        glowDir: { value: new THREE.Vector3(-0.13, 0.14, -0.98).normalize() },
        uTime: { value: 0 }, uFlash: { value: 0 }, uDetail: { value: 4 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: `
        varying vec3 vDir; uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 glow; uniform vec3 glowDir;
        uniform float uTime; uniform float uFlash; uniform float uDetail;
        float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float noise(vec2 p){
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        // uDetail = octave budget: 4 on full quality, 2 on the weak-GPU path
        float fbm(vec2 p, float oct){
          float v = 0.0, a = 0.5;
          for (int i = 0; i < 4; i++) { if (float(i) >= oct) break; v += a * noise(p); p = p * 2.03 + vec2(11.7, 5.3); a *= 0.5; }
          return v;
        }
        void main(){
          vec3 d = normalize(vDir);
          float h = clamp(d.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 c = mix(horizon, mid, smoothstep(0.485, 0.585, h));
          c = mix(c, top, smoothstep(0.56, 0.92, h));
          float g = pow(max(dot(d, glowDir), 0.0), 7.0);
          c += glow * g * 0.85;
          if (d.y > -0.02) {
            // projected cloud / nebula coordinates drift slowly across the dome
            vec2 uv = d.xz / (d.y + 0.3);
            vec2 drift = vec2(uTime * 0.0065, -uTime * 0.0042);
            float n1 = fbm(uv * 1.05 + drift + 3.1, uDetail);
            float n2 = fbm(uv * 2.15 - drift * 1.6 + n1 * 1.5 - 7.4, uDetail);
            float lift = smoothstep(-0.02, 0.16, d.y);
            float cloud = smoothstep(0.42, 0.82, n2) * lift * (1.0 - 0.6 * smoothstep(0.55, 1.0, d.y));
            // moonlit storm clouds: dark indigo bodies, pale silver edges facing the moon,
            // and only a whisper of ember-red deep inside
            float towardMoon = pow(max(dot(d, glowDir), 0.0), 2.0);
            vec3 cloudCol = mix(vec3(0.035, 0.06, 0.13), vec3(0.13, 0.2, 0.38), n1)
                          + vec3(0.34, 0.32, 0.30) * towardMoon * 0.38
                          + vec3(0.30, 0.07, 0.08) * pow(n2, 3.0) * 0.5;
            c = mix(c, cloudCol, cloud * 0.66);
            // faint teal aurora ribbons high above the horizon (full quality only)
            if (uDetail > 2.5) {
              float a = fbm(vec2(d.x * 2.1 + uTime * 0.028, d.z * 1.35 - uTime * 0.014), 3.0);
              float ribbon = smoothstep(0.54, 0.74, a) * smoothstep(0.2, 0.48, d.y) * (1.0 - 0.6 * smoothstep(0.62, 0.98, d.y));
              c += mix(vec3(0.05, 0.36, 0.38), vec3(0.16, 0.12, 0.44), a) * ribbon * 0.17;
            }
            // distant heat lightning flickers inside the cloud deck
            c += vec3(0.42, 0.55, 0.95) * uFlash * (0.04 + cloud * 0.72);
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(130, 40, 24), skyMat);
    this.scene.add(sky);
    this._skyMat = skyMat;

    // stars
    const N = 700, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const th = this.r() * Math.PI * 2, ph = Math.acos(0.06 + this.r() * 0.94);
      const R = 118;
      pos[i * 3] = Math.sin(ph) * Math.cos(th) * R; pos[i * 3 + 1] = Math.cos(ph) * R; pos[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * R;
      const b = 0.35 + this.r() * 0.9, tint = this.r();
      col[i * 3] = b * (0.8 + tint * 0.2); col[i * 3 + 1] = b * 0.9; col[i * 3 + 2] = b;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ size: 0.86, map: this.tex.glow, vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, sizeAttenuation: true }));
    this.scene.add(stars);
    this.stars = stars;

    // full moon hung in a valley of the near ridge, just under the HUD line, ringed by layered cold halos
    const moonPos = new THREE.Vector3(-7.6, 5.95, -46);
    const moon = new THREE.Mesh(new THREE.CircleGeometry(4.9, 64), new THREE.MeshBasicMaterial({ map: this.tex.moon, color: hdrColor(1.04, 0.92, 0.76), fog: false, depthWrite: false }));
    moon.position.copy(moonPos); moon.lookAt(0, 2.4, 12);
    this.scene.add(moon);
    const halo = (scale, color, opacity) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      sp.position.copy(moonPos).add(new THREE.Vector3(0, 0, 0.5)); sp.scale.set(scale, scale, 1); this.scene.add(sp);
      this._moonHalos.push({ sp, base: opacity, phase: this._moonHalos.length * 1.7 });
      return sp;
    };
    halo(62, 0x16306a, 0.18); halo(40, 0x2b4f92, 0.26); halo(23, 0x8fa8d8, 0.24); halo(12, 0xffe0b4, 0.3);
    this.moon = moon;

    // distant mountain ridges — flat night colours (no fog brightening), with a carved
    // valley around the moon so the disc sits framed by peaks instead of hidden behind them
    const ridge = (z, color, base, amp, seed, yBase, valley) => {
      const r = rng(seed), pts = [], N2 = 120, W = 150;
      for (let i = 0; i <= N2; i++) {
        const x = -W / 2 + (i / N2) * W;
        let h = base + amp * (0.5 + 0.5 * Math.sin(i * 0.23 + seed)) + amp * 0.38 * Math.sin(i * 0.71 + seed * 1.7) + (r() - 0.5) * amp * 0.24;
        if (valley) { const q = (x - valley.x) / valley.w; h *= 1 - valley.depth * Math.exp(-q * q * q * q); }
        pts.push([x, Math.max(0.5, h)]);
      }
      const pos = new Float32Array((N2 + 1) * 2 * 3), idx = [];
      for (let i = 0; i <= N2; i++) {
        pos[i * 6] = pts[i][0]; pos[i * 6 + 1] = yBase + pts[i][1]; pos[i * 6 + 2] = z;
        pos[i * 6 + 3] = pts[i][0]; pos[i * 6 + 4] = yBase - 8; pos[i * 6 + 5] = z;
        if (i < N2) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, fog: false, side: THREE.DoubleSide }));
      this.scene.add(m); return m;
    };
    ridge(-70, 0x0b1730, 11, 12, 7, -1, { x: -7.6, w: 13, depth: 0.95 });
    ridge(-52, 0x08101f, 7.2, 9.5, 19, -1.4, { x: -7.6, w: 12, depth: 0.93 });
    ridge(-38, 0x04070f, 3.2, 6, 41, -1.8, { x: -7.6, w: 11, depth: 0.93 });
  }

  // ---------------------------------------------------------------- backdrop
  _buildBackdrop() {
    // Silhouette pagodas: near-black bodies, cold slate roofs, only a few warm paper windows.
    const darkWood = new THREE.MeshStandardMaterial({ color: 0x120b10, roughness: 0.78, metalness: 0.18, envMapIntensity: 0.35 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x070b15, roughness: 0.58, metalness: 0.42, envMapIntensity: 0.6 });
    const windowMat = new THREE.MeshBasicMaterial({ map: this.tex.win, color: hdrColor(1.45, 0.98, 0.58) });
    const winMatDim = new THREE.MeshBasicMaterial({ map: this.tex.win, color: hdrColor(0.62, 0.4, 0.22) });

    const makePagoda = (tiers, scale, seed = 1) => {
      const g = new THREE.Group();
      const pr = rng(seed * 97 + 3);
      let y = 0, rad = 2.9;
      for (let t = 0; t < tiers; t++) {
        const bodyH = 1.15 - t * 0.05;
        const body = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.86, rad * 0.92, bodyH, 8), darkWood);
        body.position.y = y + bodyH / 2; g.add(body);
        // windows: four faces turned toward camera — most are dark, a couple glow warm
        for (const ang of [-0.55, 0.55, -1.25, 1.25]) {
          const lit = pr() > 0.62;
          const dim = pr() > 0.5;
          const w = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.36), !lit ? darkWood : dim ? winMatDim : windowMat);
          w.position.set(Math.sin(ang) * (rad * 0.9 + 0.01), y + bodyH * 0.55, Math.cos(ang) * (rad * 0.9 + 0.01));
          w.lookAt(w.position.x * 3, w.position.y, 20); g.add(w);
        }
        // roof: flared 8-sided cone
        const roof = new THREE.Mesh(new THREE.ConeGeometry(rad * 1.42, 0.62, 8, 1), roofMat);
        roof.position.y = y + bodyH + 0.2; roof.rotation.y = Math.PI / 8; g.add(roof);
        const eave = new THREE.Mesh(new THREE.CylinderGeometry(rad * 1.36, rad * 1.36, 0.12, 8), roofMat);
        eave.position.y = y + bodyH - 0.03; eave.rotation.y = Math.PI / 8; g.add(eave);
        y += bodyH + 0.5; rad *= 0.82;
      }
      // spire
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.13, 2.4, 8), new THREE.MeshStandardMaterial({ color: 0x4c3a22, roughness: 0.35, metalness: 0.85 }));
      spire.position.y = y + 1.1; g.add(spire);
      for (let i = 0; i < 3; i++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(0.28 - i * 0.06, 0.05, 6, 16), spire.material); ring.rotation.x = Math.PI / 2; ring.position.y = y + 0.5 + i * 0.42; g.add(ring); }
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshBasicMaterial({ color: hdrColor(1.7, 0.95, 0.4) }));
      orb.position.y = y + 2.35; g.add(orb);
      g.scale.setScalar(scale);
      return g;
    };

    const p1 = makePagoda(5, 1.28, 1); p1.position.set(-14.5, -0.5, -22); p1.rotation.y = 0.35; this.scene.add(p1);
    const p2 = makePagoda(4, 0.95, 2); p2.position.set(14.8, -0.5, -28); p2.rotation.y = -0.4; this.scene.add(p2);
    const p3 = makePagoda(3, 0.62, 3); p3.position.set(-24, -0.5, -34); p3.rotation.y = 0.6; this.scene.add(p3);

    // torii gate — deep oxblood lacquer, mostly silhouette against the moonlit haze
    const torii = new THREE.Group();
    const red = new THREE.MeshStandardMaterial({ color: 0x521219, roughness: 0.5, metalness: 0.16, envMapIntensity: 0.7 });
    const black = new THREE.MeshStandardMaterial({ color: 0x0a0a10, roughness: 0.45, metalness: 0.3 });
    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.32, 5.4, 18), red);
      pillar.position.set(sx * 2.35, 2.7, 0); torii.add(pillar);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.55, 16), black);
      base.position.set(sx * 2.35, 0.27, 0); torii.add(base);
    }
    const top = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.34, 0.48), red); top.position.y = 5.35; torii.add(top);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(7.3, 0.16, 0.66), black); cap.position.y = 5.6; torii.add(cap);
    for (const sx of [-1, 1]) {
      const end = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.3, 0.5), red); end.position.set(sx * 3.62, 5.46, 0); end.rotation.z = sx * 0.32; torii.add(end);
      const endCap = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.14, 0.68), black); endCap.position.set(sx * 3.7, 5.68, 0); endCap.rotation.z = sx * 0.32; torii.add(endCap);
    }
    const beam2 = new THREE.Mesh(new THREE.BoxGeometry(5.7, 0.24, 0.3), red); beam2.position.y = 4.35; torii.add(beam2);
    const tablet = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.85, 0.2), black); tablet.position.y = 4.85; torii.add(tablet);
    torii.position.set(9.4, -0.4, -13.2); torii.rotation.y = -0.32; torii.scale.setScalar(1.15);
    this.scene.add(torii);
    // hanging lanterns on torii
    for (const sx of [-1, 1]) {
      const lan = new THREE.Mesh(new THREE.SphereGeometry(0.21, 14, 10), new THREE.MeshBasicMaterial({ color: hdrColor(1.9, 0.9, 0.38) }));
      lan.scale.set(0.85, 1.25, 0.85); lan.position.set(sx * 1.55, 4.85, 0.25); torii.add(lan);
      const gl = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: 0xff7a30, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
      gl.position.copy(lan.position); gl.scale.set(1.9, 1.9, 1); torii.add(gl);
    }

    // small shrine walls / stone rail silhouettes in mid distance
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x080b13, roughness: 0.9, metalness: 0.06 });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(34, 1.6, 0.6), wallMat); wall.position.set(0, -0.2, -19); this.scene.add(wall);
    for (let i = -5; i <= 5; i++) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.5, 0.65), wallMat); post.position.set(i * 3.3, 0.25, -19); this.scene.add(post);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(0.6, 0.45, 4), roofMat); cap.position.set(i * 3.3, 1.7, -19); cap.rotation.y = Math.PI / 4; this.scene.add(cap);
    }
  }

  // ---------------------------------------------------------------- arena
  _buildArena() {
    // outer dark ground
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x05070d, roughness: 0.94, metalness: 0.08, envMapIntensity: 0.35 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), groundMat);
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.58; ground.receiveShadow = true; this.scene.add(ground);

    // wet midnight stone: darker base, glossier speculars so the rim lights streak across it
    const stoneSide = new THREE.MeshStandardMaterial({ color: 0x11151f, roughness: 0.74, metalness: 0.22, bumpMap: this.floorTex.bumpMap, bumpScale: 0.03, envMapIntensity: 0.7 });
    const step = new THREE.Mesh(new THREE.CylinderGeometry(8.55, 8.85, 0.3, 96, 1), stoneSide);
    step.position.y = -0.44; step.receiveShadow = true; step.castShadow = true; this.scene.add(step);
    const stepTop = new THREE.Mesh(new THREE.RingGeometry(7.0, 8.55, 96, 1), new THREE.MeshStandardMaterial({ color: 0x0c1019, roughness: 0.62, metalness: 0.26, envMapIntensity: 0.9 }));
    stepTop.rotation.x = -Math.PI / 2; stepTop.position.y = -0.285; stepTop.receiveShadow = true; this.scene.add(stepTop);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(7.25, 7.62, 0.55, 96, 1, true), stoneSide);
    body.position.y = -0.275; body.receiveShadow = true; this.scene.add(body);
    const trim = new THREE.Mesh(new THREE.TorusGeometry(7.22, 0.11, 10, 128), new THREE.MeshStandardMaterial({ color: 0x3e3220, roughness: 0.4, metalness: 0.78, envMapIntensity: 1.0 }));
    trim.rotation.x = Math.PI / 2; trim.position.y = 0.0; trim.castShadow = true; this.scene.add(trim);

    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTex.map, roughnessMap: this.floorTex.roughnessMap, bumpMap: this.floorTex.bumpMap, bumpScale: 0.03,
      color: 0x606a7e, roughness: 1.0, metalness: 0.34, envMapIntensity: 0.6,
    });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(7.22, 128), floorMat);
    floor.rotation.x = -Math.PI / 2; floor.position.y = 0.005; floor.receiveShadow = true; this.scene.add(floor);
    this.floor = floor;

    // ember-gold rune circle inlaid around the fighting ground (additive, rotates slowly)
    const runeMat = new THREE.MeshBasicMaterial({ map: this.tex.rune, color: 0xffc48c, transparent: true, opacity: 0.46, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const rune = new THREE.Mesh(new THREE.PlaneGeometry(10.4, 10.4), runeMat);
    rune.rotation.x = -Math.PI / 2; rune.position.y = 0.014; rune.renderOrder = 1; this.scene.add(rune);
    this.rune = rune; this.runeMat = runeMat;

    // carved corner posts around the rim
    const postMat = new THREE.MeshStandardMaterial({ color: 0x232836, roughness: 0.7, metalness: 0.2, bumpMap: this.floorTex.bumpMap, bumpScale: 0.02 });
    for (const [x, z] of [[-6.6, 2.3], [6.6, 2.3], [-5.35, -3.85], [5.35, -3.85], [-2.9, 5.92], [2.9, 5.92]]) {
      const post = new THREE.Group();
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.78, 8), postMat); shaft.position.y = 0.39; shaft.castShadow = true; post.add(shaft);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.55), postMat); cap.position.y = 0.84; cap.castShadow = true; post.add(cap);
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 8), new THREE.MeshStandardMaterial({ color: 0x6a5632, roughness: 0.35, metalness: 0.8 })); orb.position.y = 0.99; post.add(orb);
      post.position.set(x, 0, z); post.rotation.y = Math.atan2(x, z); this.scene.add(post);
    }

    // braziers
    const iron = new THREE.MeshStandardMaterial({ color: 0x0e0f14, roughness: 0.42, metalness: 0.86, envMapIntensity: 0.9 });
    const coalMat = new THREE.MeshStandardMaterial({ color: 0x160a06, roughness: 0.9, emissive: 0xff4214, emissiveIntensity: 2.2 });
    const brazierPos = [
      [-6.15, 0.0, 2.55], [6.15, 0.0, 2.55], [-5.45, 0.0, -3.35], [5.45, 0.0, -3.35],
      [-4.35, 0.0, -4.55], [4.35, 0.0, -4.55],
    ];
    const bowlProfile = [
      [0.02, 0.0], [0.2, 0.03], [0.34, 0.15], [0.42, 0.34], [0.46, 0.5], [0.48, 0.56], [0.42, 0.56], [0.38, 0.42], [0.28, 0.2], [0.08, 0.1],
    ].map(([px, py]) => new THREE.Vector2(px, py));
    brazierPos.forEach(([bx, by, bz], bi) => {
      const g = new THREE.Group();
      for (let i = 0; i < 3; i++) {
        const a = i * Math.PI * 2 / 3 + 0.4;
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.15, 8), iron);
        leg.position.set(Math.cos(a) * 0.3, 0.55, Math.sin(a) * 0.3); leg.rotation.z = Math.cos(a) * 0.28; leg.rotation.x = -Math.sin(a) * 0.28; g.add(leg);
      }
      const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlProfile, 24), iron); bowl.position.y = 1.05; bowl.castShadow = true; g.add(bowl);
      const coals = new THREE.Group();
      const cr = rng(100 + bi);
      for (let i = 0; i < 12; i++) { const c = new THREE.Mesh(new THREE.SphereGeometry(0.06 + cr() * 0.055, 7, 5), coalMat); const a = cr() * Math.PI * 2, rr = cr() * 0.3; c.position.set(Math.cos(a) * rr, 1.57 + cr() * 0.06, Math.sin(a) * rr); coals.add(c); }
      g.add(coals);
      // fire: many small, fast, hot-cored particles (reads as flame tongues, not blobs)
      const n = 30, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), seeds = [];
      for (let i = 0; i < n; i++) {
        seeds.push({ ph: cr(), sp: 0.85 + cr() * 0.75, rad: 0.04 + cr() * 0.17, a: cr() * Math.PI * 2, sway: 0.05 + cr() * 0.12, h: 0.75 + cr() * 0.75 });
        pos[i * 3] = (cr() - 0.5) * 0.24; pos[i * 3 + 1] = 1.6; pos[i * 3 + 2] = (cr() - 0.5) * 0.24;
        const heat = cr(); col[i * 3] = 1.0; col[i * 3 + 1] = 0.34 + heat * 0.56; col[i * 3 + 2] = 0.05 + heat * heat * 0.34;
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); fg.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const flame = new THREE.Points(fg, new THREE.PointsMaterial({ map: this.tex.fire, size: 0.24, vertexColors: true, transparent: true, opacity: 0.86, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
      flame.position.set(0, 0, 0); g.add(flame);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: 0xff7430, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.position.set(0, 1.9, 0); glow.scale.set(2.5, 2.5, 1); g.add(glow);
      g.position.set(bx, by, bz); this.scene.add(g);
      this._flames.push({ flame, glow, seeds, base: new THREE.Vector3(bx, by, bz), phase: cr() * 10 });
      // light for the four main braziers
      if (bi < 4) {
        const pl = new THREE.PointLight(0xff7a34, 13, 12, 2);
        pl.position.set(bx, 2.15, bz); this.scene.add(pl);
        this._lights.push({ light: pl, base: 13, phase: cr() * 10 });
      }
    });

    // stone lanterns in the background
    const stoneMat = new THREE.MeshStandardMaterial({ color: 0x181c26, roughness: 0.88, metalness: 0.06 });
    const warm = new THREE.MeshBasicMaterial({ color: hdrColor(1.8, 0.92, 0.4) });
    const lanternPos = [[-8.9, -0.4, -5.6], [8.9, -0.4, -5.6], [-11.5, -0.4, -13], [12.2, -0.4, -13.5]];
    lanternPos.forEach(([lx, ly, lz]) => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.55, 0.3, 6), stoneMat); base.position.y = 0.15; g.add(base);
      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 1.7, 8), stoneMat); pillar.position.y = 1.1; g.add(pillar);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.5, 0.56), warm); box.position.y = 2.2; g.add(box);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, 0.72), stoneMat); frame.position.y = 1.9; g.add(frame);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(0.68, 0.42, 4), stoneMat); roof.position.y = 2.68; roof.rotation.y = Math.PI / 4; g.add(roof);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.glow, color: 0xff8a40, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false })); glow.position.y = 2.2; glow.scale.set(2.2, 2.2, 1); g.add(glow);
      g.position.set(lx, ly, lz); this.scene.add(g);
    });
  }

  _buildTrees() {
    const bark = new THREE.MeshStandardMaterial({ color: 0x100b0b, roughness: 0.9, metalness: 0.02 });
    const makeTree = (x, z, scale, seed, colors) => {
      const g = new THREE.Group(), r = rng(seed);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.42, 4.2, 10), bark); trunk.position.y = 2.1; trunk.rotation.z = 0.12; g.add(trunk);
      const branches = [[0.7, 3.4, 0.2, -0.7, 0.3], [-0.65, 3.9, -0.15, 0.75, -0.2], [0.15, 4.35, 0.45, 0.25, 0.6], [-0.2, 4.2, -0.5, -0.4, -0.65]];
      const clusters = [];
      branches.forEach(([bx, by, bz, rz, rx]) => {
        const br = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.16, 2.1, 8), bark);
        br.position.set(bx, by, bz); br.rotation.z = rz; br.rotation.x = rx; g.add(br);
        clusters.push([bx * 2.4 + (r() - 0.5) * 0.6, by + 1.0 + r() * 0.9, bz * 2.4 + (r() - 0.5) * 0.7, 1.5 + r() * 0.8]);
      });
      clusters.push([0, 6.2, 0, 2.4]);
      const N = 360, pos = new Float32Array(N * 3), col = new Float32Array(N * 3);
      for (let i = 0; i < N; i++) {
        const cl = clusters[Math.floor(r() * clusters.length)];
        const a = r() * Math.PI * 2, d = Math.pow(r(), 0.55) * cl[3];
        pos[i * 3] = cl[0] + Math.cos(a) * d; pos[i * 3 + 1] = cl[1] + (r() - 0.35) * cl[3] * 0.8; pos[i * 3 + 2] = cl[2] + Math.sin(a) * d * 0.9;
        const c = colors[Math.floor(r() * colors.length)];
        col[i * 3] = c[0] * (0.75 + r() * 0.4); col[i * 3 + 1] = c[1] * (0.75 + r() * 0.4); col[i * 3 + 2] = c[2] * (0.75 + r() * 0.4);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const leaves = new THREE.Points(geo, new THREE.PointsMaterial({ map: this.tex.petal, size: 0.44, vertexColors: true, transparent: true, opacity: 0.9, alphaTest: 0.08, depthWrite: false, sizeAttenuation: true }));
      g.add(leaves);
      g.position.set(x, -0.55, z); g.scale.setScalar(scale); this.scene.add(g);
    };
    // night maple: deep blood-red foliage that only catches the rim lights
    makeTree(-10.4, -9.5, 1.28, 11, [[0.36, 0.05, 0.1], [0.56, 0.1, 0.16], [0.26, 0.035, 0.09], [0.74, 0.26, 0.3]]);
    makeTree(11.2, -11.5, 1.05, 23, [[0.34, 0.05, 0.1], [0.54, 0.1, 0.15], [0.24, 0.035, 0.09], [0.72, 0.25, 0.29]]);
    makeTree(-17.5, -17, 1.35, 37, [[0.3, 0.045, 0.09], [0.5, 0.09, 0.14], [0.2, 0.03, 0.08]]);
  }

  _buildBanners() {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x0f0e10, roughness: 0.5, metalness: 0.6 });
    const spec = [
      { x: -8.4, z: -4.6, glyph: '影', base: '#3d0b14', edge: '#170509', ink: '#e2c088', w: 1.45, h: 4.4, rot: 0.25 },
      { x: 8.7, z: -5.2, glyph: '武', base: '#0a1430', edge: '#040812', ink: '#d6c092', w: 1.5, h: 4.6, rot: -0.25 },
      { x: -12.2, z: -12.5, glyph: '炎', base: '#320a10', edge: '#130406', ink: '#dcb27c', w: 1.8, h: 5.4, rot: 0.12 },
      { x: 12.6, z: -13.2, glyph: '雷', base: '#081226', edge: '#03060e', ink: '#c6b282', w: 1.8, h: 5.4, rot: -0.12 },
    ];
    spec.forEach((s, i) => {
      const g = new THREE.Group();
      const H = s.h + 3.6;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, H, 10), poleMat); pole.position.y = H / 2; pole.castShadow = true; g.add(pole);
      const finial = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 8), new THREE.MeshStandardMaterial({ color: 0x6a5228, roughness: 0.34, metalness: 0.85 })); finial.position.y = H + 0.14; g.add(finial);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, s.w + 0.36, 8), poleMat); arm.rotation.z = Math.PI / 2; arm.position.set(s.w * 0.34, H - 0.42, 0); g.add(arm);
      const geo = new THREE.PlaneGeometry(s.w, s.h, 6, 18);
      const map = makeBannerTexture(s.glyph, s.base, s.edge, s.ink);
      const mat = new THREE.MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: 0.22, roughness: 0.86, metalness: 0, side: THREE.DoubleSide });
      const cloth = new THREE.Mesh(geo, mat); cloth.position.set(s.w * 0.34 + (s.w + 0.2) * 0.16, H - 0.52 - s.h / 2, 0.02); cloth.castShadow = false; g.add(cloth);
      g.position.set(s.x, -0.5, s.z); g.rotation.y = s.rot; this.scene.add(g);
      const pos = geo.attributes.position, rest = pos.array.slice();
      this._bannerMeshes.push({ geo, rest, phase: i * 1.7, h: s.h, mesh: cloth });
    });
  }

  _buildLights() {
    // Low cold fill so bodies fall into shadow; the character comes from the
    // crimson / cyan rim spots and the per-material Fresnel rim in models.js.
    const hemi = new THREE.HemisphereLight(0x3f5cc0, 0x0a0c14, 0.38);
    this.scene.add(hemi); this.hemi = hemi;
    const moonLight = new THREE.DirectionalLight(0xa8c4ff, 2.2);
    moonLight.position.set(-5.5, 11.5, 8);
    moonLight.target.position.set(0, 1.0, 0);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.set(2048, 2048);
    moonLight.shadow.camera.left = -8.5; moonLight.shadow.camera.right = 8.5;
    moonLight.shadow.camera.top = 8.5; moonLight.shadow.camera.bottom = -5.5;
    moonLight.shadow.camera.near = 1; moonLight.shadow.camera.far = 32;
    moonLight.shadow.bias = -0.0005; moonLight.shadow.normalBias = 0.035; moonLight.shadow.radius = 2.6;
    this.scene.add(moonLight, moonLight.target);
    this.moonLight = moonLight;

    const warmKey = new THREE.SpotLight(0xff8f50, 140, 34, 0.6, 0.8, 2);
    warmKey.position.set(6.5, 7.5, 7.5); warmKey.target.position.set(0, 1.15, 0); this.scene.add(warmKey, warmKey.target);
    this.warmKey = warmKey;

    // back rim lights: KAZE side burns crimson, RONIN/ONI side burns cyan.
    // Tighter cones aimed at torso height so they edge the fighters without flooding the floor.
    const rimR = new THREE.SpotLight(0xff4026, 190, 34, 0.5, 0.9, 2);
    rimR.position.set(-7.5, 4.9, -6.5); rimR.target.position.set(-1.2, 1.5, 0); this.scene.add(rimR, rimR.target);
    const rimB = new THREE.SpotLight(0x3a8cff, 210, 34, 0.5, 0.9, 2);
    rimB.position.set(7.5, 4.9, -6.5); rimB.target.position.set(1.2, 1.5, 0); this.scene.add(rimB, rimB.target);
    this.rimR = rimR; this.rimB = rimB;

    // cheap directional stand-ins for the rim spots on the weak-GPU path (L2):
    // same back-side directions, no cone/decay maths in the fragment shader.
    const rimRD = new THREE.DirectionalLight(0xff4026, 1.2); rimRD.position.set(-7.5, 4.9, -6.5); rimRD.target.position.set(0, 1.4, 0); this.scene.add(rimRD, rimRD.target); rimRD.visible = false;
    const rimBD = new THREE.DirectionalLight(0x3a8cff, 1.45); rimBD.position.set(7.5, 4.9, -6.5); rimBD.target.position.set(0, 1.4, 0); this.scene.add(rimBD, rimBD.target); rimBD.visible = false;
    this.rimRD = rimRD; this.rimBD = rimBD;

    const fill = new THREE.DirectionalLight(0x6f8cf0, 0.22); fill.position.set(2, 4, 10); this.scene.add(fill);
    this.fill = fill;

    // floating petals & embers
    const petalN = 110, pPos = new Float32Array(petalN * 3), pCol = new Float32Array(petalN * 3), pDat = [];
    const pr = rng(555);
    for (let i = 0; i < petalN; i++) {
      pPos[i * 3] = (pr() - 0.5) * 22; pPos[i * 3 + 1] = pr() * 9; pPos[i * 3 + 2] = -5 + pr() * 11;
      const c = [[0.62, 0.2, 0.28], [0.8, 0.3, 0.4], [0.5, 0.13, 0.24], [0.95, 0.52, 0.6]][Math.floor(pr() * 4)];
      pCol[i * 3] = c[0]; pCol[i * 3 + 1] = c[1]; pCol[i * 3 + 2] = c[2];
      pDat.push({ vy: 0.35 + pr() * 0.55, vx: 0.18 + pr() * 0.3, ph: pr() * 6.28, sp: 0.5 + pr() * 1.1, amp: 0.25 + pr() * 0.5 });
    }
    const pg = new THREE.BufferGeometry();
    pg.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pg.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
    const petals = new THREE.Points(pg, new THREE.PointsMaterial({ map: this.tex.petal, size: 0.15, vertexColors: true, transparent: true, opacity: 0.8, alphaTest: 0.05, depthWrite: false, sizeAttenuation: true }));
    this.scene.add(petals); this._petalSystems.push({ points: petals, data: pDat });

    // drifting embers from the braziers
    const emberN = 54, ePos = new Float32Array(emberN * 3), eCol = new Float32Array(emberN * 3), eDat = [];
    for (let i = 0; i < emberN; i++) {
      ePos[i * 3] = (pr() - 0.5) * 16; ePos[i * 3 + 1] = 0.3 + pr() * 5; ePos[i * 3 + 2] = -5 + pr() * 8;
      eCol[i * 3] = 1; eCol[i * 3 + 1] = 0.4 + pr() * 0.35; eCol[i * 3 + 2] = 0.1;
      eDat.push({ vy: 0.3 + pr() * 0.6, ph: pr() * 6.28, amp: 0.2 + pr() * 0.5 });
    }
    const eg = new THREE.BufferGeometry();
    eg.setAttribute('position', new THREE.BufferAttribute(ePos, 3)); eg.setAttribute('color', new THREE.BufferAttribute(eCol, 3));
    const embers = new THREE.Points(eg, new THREE.PointsMaterial({ map: this.tex.glow, size: 0.11, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true }));
    this.scene.add(embers); this._petalSystems.push({ points: embers, data: eDat, embers: true });

    // low ground mist: layered cool veils behind the ring and a thin drift across the foreground
    this._mist = [];
    const mistSpec = [
      // x, y, z, sx, sy, color, opacity
      [-13, 0.55, -11, 15, 3.0, 0x2f4270, 0.26], [-4, 0.45, -13, 16, 3.2, 0x34497c, 0.24],
      [6, 0.5, -12, 15, 3.0, 0x2c3f6c, 0.25], [15, 0.6, -10, 14, 2.8, 0x30447a, 0.22],
      [-18, 0.8, -17, 20, 4.0, 0x253763, 0.3], [12, 0.9, -18, 20, 4.2, 0x26396a, 0.28],
      [-1, 0.3, -7.2, 12, 2.0, 0x31477a, 0.18], [-9.5, 0.35, -6.5, 10, 1.8, 0x2d4374, 0.16],
      [9.5, 0.35, -6.8, 10, 1.8, 0x2d4374, 0.16], [0, 0.12, 4.6, 16, 1.5, 0x1f2f58, 0.14],
      [-8, 0.15, 3.0, 10, 1.2, 0x22325c, 0.12], [8, 0.15, 3.2, 10, 1.2, 0x22325c, 0.12],
    ];
    mistSpec.forEach(([x, y, z, sx, sy, color, op], i) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.puff, color, transparent: true, opacity: op, depthWrite: false }));
      sp.position.set(x, y, z); sp.scale.set(sx, sy, 1); this.scene.add(sp);
      this._mist.push({ sp, x, base: op, ph: i * 1.37, drift: 0.9 + (i % 3) * 0.5 });
    });
  }

  // ---------------------------------------------------------------- foreground
  // Near-black reed / bamboo silhouettes pinned to the camera, hugging the bottom
  // corners of the frame like a hand-painted matte. One mesh, one draw call, no fog.
  _buildForeground() {
    const pos = [];
    const blade = (x0, y0, x1, y1, w, bend) => {
      const N = 6; let px = 0, py = 0;
      const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L, ny = dx / L;
      const side = [];
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const off = bend * Math.sin(t * Math.PI) + bend * 0.35 * t * t;
        const cx = x0 + dx * t + nx * off, cy = y0 + dy * t + ny * off;
        const ww = w * (1 - t * 0.92) * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.35 + 0.12) * Math.PI * 0.5 + 0.3));
        side.push([cx - nx * ww, cy - ny * ww, cx + nx * ww, cy + ny * ww]);
      }
      for (let i = 0; i < N; i++) {
        const a = side[i], b = side[i + 1];
        pos.push(a[0], a[1], 0, b[0], b[1], 0, a[2], a[3], 0, a[2], a[3], 0, b[0], b[1], 0, b[2], b[3], 0);
      }
    };
    const clump = (cx, dir, r) => {
      const n = 9;
      for (let i = 0; i < n; i++) {
        const k = i / (n - 1);
        const bx = cx + (r() - 0.5) * 0.5 + k * 0.06 * dir;
        const by = -0.86 - r() * 0.08;
        const h = 0.28 + r() * 0.42 + k * 0.08;
        const tx = bx + dir * (0.06 + r() * 0.34 + k * 0.12);
        const ty = by + h;
        blade(bx, by, tx, ty, 0.014 + r() * 0.022, dir * (0.02 + r() * 0.09));
      }
      // two thin stalks with drooping leaf sprays
      for (let s = 0; s < 2; s++) {
        const sx = cx + dir * (0.08 + s * 0.12) + (r() - 0.5) * 0.08;
        blade(sx, -0.9, sx + dir * (0.1 + r() * 0.18), -0.3 - s * 0.1, 0.011, dir * (0.05 + r() * 0.08));
        const tipX = sx + dir * (0.1 + r() * 0.18), tipY = -0.3 - s * 0.1;
        for (let l = 0; l < 4; l++) {
          const ly = tipY - 0.05 - l * 0.055 + (r() - 0.5) * 0.03;
          blade(sx + dir * 0.04, ly, sx + dir * (0.3 + r() * 0.2), ly - 0.07 - r() * 0.08, 0.013 + r() * 0.01, -dir * (0.03 + r() * 0.05));
        }
      }
    };
    const r = rng(4242);
    clump(-1.16, 1, r);
    clump(-0.92, -1, r);
    clump(1.16, -1, r);
    clump(0.92, 1, r);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    const mat = new THREE.MeshBasicMaterial({ color: 0x02040a, transparent: true, opacity: 0.97, depthTest: false, depthWrite: false, fog: false, side: THREE.DoubleSide, toneMapped: false });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 40;
    const fg = new THREE.Group();
    fg.add(mesh);
    fg.position.z = -2.2;
    this.scene.add(this.camera);
    this.camera.add(fg);
    this._fg = fg;
  }

  _buildPost() {
    this.composer = new EffectComposer(this.renderer);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.48, 0.48, 0.86);
    this.outputPass = new OutputPass();
    this.gradePass = new ShaderPass(GradeShader);
    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.outputPass);
    this.composer.addPass(this.gradePass);
  }

  // ---------------------------------------------------------------- static batching
  // Collapses the many small static, opaque arena meshes (pagodas, posts, coals,
  // lanterns, torii...) into one mesh per material. Cuts draw calls from ~550 to
  // well under 150, which is what low-end integrated GPUs struggle with.
  _mergeStatic() {
    try {
      this.scene.updateMatrixWorld(true);
      const skip = new Set();
      for (const b of this._bannerMeshes) if (b.mesh) skip.add(b.mesh);
      const buckets = new Map();
      const consumed = [];
      this.scene.traverse((o) => {
        if (!o.isMesh || skip.has(o) || o.userData.noMerge) return;
        const m = o.material;
        if (!m || Array.isArray(m) || m.transparent || (m.opacity !== undefined && m.opacity < 1)) return;
        if (m.isShaderMaterial) return;
        const g = o.geometry;
        if (!g || !g.attributes || !g.attributes.position || !g.attributes.normal) return;
        let key = m.uuid;
        let b = buckets.get(key);
        if (!b) { b = { mat: m, pos: [], nor: [], uv: [], cast: false, recv: false }; buckets.set(key, b); }
        const geom = g.index ? g.toNonIndexed() : g.clone();
        geom.applyMatrix4(o.matrixWorld);
        const p = geom.attributes.position.array, n = geom.attributes.normal.array;
        const u = geom.attributes.uv ? geom.attributes.uv.array : null;
        b.pos.push(p); b.nor.push(n);
        if (u) b.uv.push(u); else b.uv.push(new Float32Array((p.length / 3) * 2));
        b.cast = b.cast || o.castShadow; b.recv = b.recv || o.receiveShadow;
        geom.dispose();
        consumed.push(o);
      });
      // Only worth it when a material actually has several meshes
      const counts = new Map();
      consumed.forEach((o) => counts.set(o.material.uuid, (counts.get(o.material.uuid) || 0) + 1));
      const mergeMats = new Set();
      for (const [k, b] of buckets) if (counts.get(k) >= 2) mergeMats.add(k);
      if (!mergeMats.size) return;
      for (const o of consumed) {
        if (mergeMats.has(o.material.uuid) && o.parent) o.parent.remove(o);
      }
      for (const [k, b] of buckets) {
        if (!mergeMats.has(k)) continue;
        const total = b.pos.reduce((s, a) => s + a.length, 0);
        const P = new Float32Array(total), N = new Float32Array(total), U = new Float32Array(total / 3 * 2);
        let off = 0, offU = 0;
        for (let i = 0; i < b.pos.length; i++) {
          P.set(b.pos[i], off); N.set(b.nor[i], off); U.set(b.uv[i], offU);
          off += b.pos[i].length; offU += b.uv[i].length;
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
        geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
        geo.computeBoundingSphere(); geo.computeBoundingBox();
        const mesh = new THREE.Mesh(geo, b.mat);
        mesh.castShadow = b.cast; mesh.receiveShadow = b.recv;
        mesh.matrixAutoUpdate = false; mesh.userData.merged = true;
        this.scene.add(mesh);
      }
    } catch (e) { /* batching is an optimisation only — never block boot */ }
  }

  // ---------------------------------------------------------------- public helpers
  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // keep the foreground silhouettes hugging the bottom corners on any aspect ratio
    if (this._fg) {
      const sx = Math.min(1.4, Math.max(0.6, (w / h) / (16 / 9)));
      this._fg.scale.set(sx, 1, 1);
    }
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(w, h);
    this.bloom.setSize(w * this.pixelRatio, h * this.pixelRatio);
    this.gradePass.uniforms.uTime.value = this._t;
  }

  /** 0 = full quality, 1 = reduced, 2 = minimal (auto for slow devices) */
  setPerfLevel(level, force = false) {
    level = Math.max(0, Math.min(2, level | 0));
    if (!force && level === this._perfLevel && this._perfInit) return;
    this._perfLevel = level; this._perfInit = true;
    const set = (o, v) => { if (o && o.visible !== v) o.visible = v; };
    const points = (this._lights || []).map((l) => l.light);
    const dpr = window.devicePixelRatio || 1;
    if (this._skyMat) this._skyMat.uniforms.uDetail.value = level === 2 ? 2 : 4;
    if (level === 0) {
      this._direct = false;
      this.pixelRatio = Math.min(dpr, 1.5);
      this.bloom.enabled = true; this.bloom.strength = 0.48; this.bloom.radius = 0.48; this.bloom.threshold = 0.86;
      this.gradePass.uniforms.uGrain.value = 0.03;
      this.renderer.toneMappingExposure = 1.1;
      this.renderer.shadowMap.enabled = true;
      if (this.moonLight) { this.moonLight.castShadow = true; this._setShadowSize(2048); this.moonLight.shadow.radius = 2.6; }
      set(this.hemi, true); set(this.moonLight, true); set(this.fill, true); set(this.warmKey, true); set(this.rimR, true); set(this.rimB, true);
      set(this.rimRD, false); set(this.rimBD, false);
      points.forEach((p) => set(p, true));
      if (this.hemi) this.hemi.intensity = 0.38; if (this.moonLight) this.moonLight.intensity = 2.2; if (this.fill) this.fill.intensity = 0.22;
      if (this.warmKey) this.warmKey.intensity = 140; if (this.rimR) this.rimR.intensity = 190; if (this.rimB) this.rimB.intensity = 210;
      this._setParticles(1);
    } else if (level === 1) {
      this._direct = false;
      this.pixelRatio = Math.min(dpr, 1.0);
      this.bloom.enabled = true; this.bloom.strength = 0.45; this.bloom.radius = 0.46; this.bloom.threshold = 0.86;
      this.gradePass.uniforms.uGrain.value = 0.026;
      this.renderer.toneMappingExposure = 1.1;
      this.renderer.shadowMap.enabled = true;
      if (this.moonLight) { this.moonLight.castShadow = true; this._setShadowSize(1024); this.moonLight.shadow.radius = 2.2; }
      set(this.hemi, true); set(this.moonLight, true); set(this.fill, true); set(this.warmKey, true); set(this.rimR, true); set(this.rimB, true);
      set(this.rimRD, false); set(this.rimBD, false);
      points.forEach((p) => set(p, false));
      if (this.hemi) this.hemi.intensity = 0.44; if (this.moonLight) this.moonLight.intensity = 2.25; if (this.fill) this.fill.intensity = 0.26;
      if (this.warmKey) this.warmKey.intensity = 130; if (this.rimR) this.rimR.intensity = 180; if (this.rimB) this.rimB.intensity = 200;
      this._setParticles(0.72);
    } else {
      // weak-GPU path: direct render, no bloom/shadows/point lights — but the coloured
      // rim spots and Fresnel rims stay on so the night silhouette look survives.
      this._direct = true;
      this.pixelRatio = 0.46;
      this.bloom.enabled = false;
      this.gradePass.uniforms.uGrain.value = 0.026;
      this.renderer.toneMappingExposure = 1.12;
      this.renderer.shadowMap.enabled = false;
      if (this.moonLight) { this.moonLight.castShadow = false; this._setShadowSize(1024); this.moonLight.shadow.radius = 2.2; }
      set(this.hemi, true); set(this.moonLight, true); set(this.fill, true); set(this.warmKey, false); set(this.rimR, false); set(this.rimB, false);
      set(this.rimRD, true); set(this.rimBD, true);
      points.forEach((p) => set(p, false));
      if (this.hemi) this.hemi.intensity = 0.56; if (this.moonLight) this.moonLight.intensity = 2.3; if (this.fill) this.fill.intensity = 0.3;
      if (this.rimRD) this.rimRD.intensity = 1.2; if (this.rimBD) this.rimBD.intensity = 1.45;
      this._setParticles(0.52);
    }
    this.resize();
  }

  _setShadowSize(n) {
    if (!this.moonLight) return;
    const s = this.moonLight.shadow;
    if (s.mapSize.x === n) return;
    s.mapSize.set(n, n);
    if (s.map) { try { s.map.dispose(); } catch (e) { /* ignore */ } s.map = null; }
  }

  _setParticles(k) {
    for (const sys of this._petalSystems) {
      const total = sys.data.length;
      const n = Math.max(8, Math.round(total * (sys.embers ? Math.max(k, 0.6) : k)));
      sys.points.geometry.setDrawRange(0, n);
    }
  }

  addPuff(x, y, z, color = 0x9aa4b8, scale = 0.9, opacity = 0.45) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.puff, color, transparent: true, opacity, depthWrite: false }));
    sp.position.set(x, y, z); sp.scale.set(scale, scale, 1); this.scene.add(sp);
    this._puffs.push({ sp, life: 0, max: 0.7, vy: 0.5, grow: 1.8, opacity });
  }

  update(dt) {
    this._t += dt; const t = this._t;
    this.gradePass.uniforms.uTime.value = t;

    // animated sky + distant heat lightning
    if (this._skyMat) this._skyMat.uniforms.uTime.value = t;
    if (this._flashT > 0) {
      this._flashT = Math.max(0, this._flashT - dt);
      const p = 1 - this._flashT / this._flashDur;
      // double-strobe flicker that swells and fades inside the cloud deck
      const k = Math.max(0, Math.sin(p * Math.PI) * (0.6 + 0.4 * Math.sin(p * 43 + 1.3) * Math.sin(p * 17)));
      if (this._skyMat) this._skyMat.uniforms.uFlash.value = k;
      for (const h of this._moonHalos) h.sp.material.opacity = h.base + k * 0.14;
    } else {
      if (this._skyMat) this._skyMat.uniforms.uFlash.value = 0;
      if (t >= this._nextFlash) { this._flashT = this._flashDur; this._nextFlash = t + 9 + Math.random() * 11; }
      for (const h of this._moonHalos) h.sp.material.opacity = h.base * (0.94 + 0.07 * Math.sin(t * 0.6 + h.phase));
    }

    // inlaid rune ring: slow turn + breathing glow
    if (this.rune) {
      this.rune.rotation.z = t * 0.045;
      if (this.runeMat) this.runeMat.opacity = (this._perfLevel === 2 ? 0.4 : 0.46) + 0.08 * Math.sin(t * 1.3);
    }

    // braziers
    for (const f of this._flames) {
      const pos = f.flame.geometry.attributes.position.array;
      for (let i = 0; i < f.seeds.length; i++) {
        const s = f.seeds[i];
        const k = (t * s.sp + s.ph) % 1;
        pos[i * 3] = Math.cos(s.a + t * 1.9) * s.rad * (1 - k * 0.55) + Math.sin(t * 3 + s.ph * 9) * s.sway * k;
        pos[i * 3 + 1] = 1.56 + k * s.h;
        pos[i * 3 + 2] = Math.sin(s.a + t * 1.9) * s.rad * (1 - k * 0.55);
      }
      f.flame.geometry.attributes.position.needsUpdate = true;
      f.flame.material.opacity = 0.72 + 0.12 * Math.sin(t * 13 + f.phase);
      f.glow.material.opacity = 0.36 + 0.1 * Math.sin(t * 9 + f.phase * 2) + 0.04 * Math.sin(t * 23 + f.phase);
      f.glow.scale.setScalar(2.45 + 0.22 * Math.sin(t * 8 + f.phase));
    }
    // drifting ground mist
    if (this._mist) {
      for (const m of this._mist) {
        m.sp.position.x = m.x + Math.sin(t * 0.11 + m.ph) * m.drift;
        m.sp.material.opacity = m.base * (0.82 + 0.18 * Math.sin(t * 0.3 + m.ph));
      }
    }
    for (const l of this._lights) {
      l.light.intensity = l.base * (0.86 + 0.13 * Math.sin(t * 11 + l.phase) + 0.07 * Math.sin(t * 27 + l.phase * 1.7));
    }
    // banners
    for (const b of this._bannerMeshes) {
      const pos = b.geo.attributes.position, arr = pos.array, rest = b.rest;
      for (let i = 0; i < arr.length; i += 3) {
        const depth = (b.h / 2 - rest[i + 1]) / b.h; // 0 at top, 1 at bottom
        const k = Math.max(0, depth);
        arr[i + 2] = rest[i + 2] + (Math.sin(t * 1.9 + rest[i + 1] * 1.5 + b.phase) * 0.16 + Math.sin(t * 3.1 + rest[i + 1] * 2.7 + b.phase) * 0.06) * k * k * 2.2;
        arr[i] = rest[i] + Math.sin(t * 1.1 + b.phase) * 0.05 * k;
      }
      pos.needsUpdate = true; b.geo.computeVertexNormals();
    }
    // petals / embers
    for (const sys of this._petalSystems) {
      const pos = sys.points.geometry.attributes.position, arr = pos.array;
      for (let i = 0; i < sys.data.length; i++) {
        const d = sys.data[i];
        if (sys.embers) {
          arr[i * 3 + 1] += d.vy * dt; arr[i * 3] += Math.sin(t * d.ph + i) * d.amp * dt;
          if (arr[i * 3 + 1] > 6.2) { arr[i * 3 + 1] = 0.2; arr[i * 3] = (Math.random() - 0.5) * 16; arr[i * 3 + 2] = -5 + Math.random() * 8; }
        } else {
          arr[i * 3] += (d.vx + Math.sin(t * d.sp + d.ph) * d.amp) * dt;
          arr[i * 3 + 1] -= d.vy * dt; arr[i * 3 + 2] += Math.cos(t * d.sp * 0.7 + d.ph) * 0.25 * dt;
          if (arr[i * 3 + 1] < -0.2) { arr[i * 3 + 1] = 8.6 + Math.random() * 1.4; arr[i * 3] = -11 + Math.random() * 12; arr[i * 3 + 2] = -5 + Math.random() * 11; }
          if (arr[i * 3] > 11) arr[i * 3] = -11;
        }
      }
      pos.needsUpdate = true;
    }
    // puffs
    for (let i = this._puffs.length - 1; i >= 0; i--) {
      const p = this._puffs[i]; p.life += dt;
      const k = p.life / p.max;
      if (k >= 1) { this.scene.remove(p.sp); p.sp.material.dispose(); this._puffs.splice(i, 1); continue; }
      p.sp.position.y += p.vy * dt; const s = 0.5 + k * p.grow; p.sp.scale.set(s, s, 1); p.sp.material.opacity = p.opacity * (1 - k);
    }
  }

  render() {
    if (this._direct) this.renderer.render(this.scene, this.camera);
    else this.composer.render();
  }
}
