// =====================================================================
// Shadow Clash — procedural world: ridged terrain, city, ocean, foliage,
// simulated particles. Everything here degrades gracefully by perf level.
// =====================================================================
import * as THREE from 'three';
import { rng, makeGlowTexture } from './textures.js';

export const WATER_LEVEL = -1.05;
const TERRAIN_SIZE = 300;

// ---------------------------------------------------------------------
// Deterministic noise helpers
// ---------------------------------------------------------------------
function hash2(ix, iz, seed = 0) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vnoise(x, z, seed = 0) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}
function smoothstep(a, b, x) { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
export function fbm2(x, z, oct = 4, seed = 0) {
  let v = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { v += a * vnoise(x, z, seed + i * 17); n += a; x = x * 2.03 + 13.7; z = z * 2.03 - 7.3; a *= 0.5; }
  return v / n;
}
// Ridged multifractal: sharp crests from 1-|noise| folded octaves, each octave weighted by the previous ridge.
export function ridged2(x, z, oct = 5, seed = 0) {
  let v = 0, a = 0.5, n = 0, prev = 1;
  for (let i = 0; i < oct; i++) {
    let s = vnoise(x, z, seed + i * 31);
    s = 1 - Math.abs(s * 2 - 1); s *= s;
    v += a * s * prev; prev = Math.min(1, s * 1.7 + 0.22); n += a;
    x = x * 2.07 + 31.1; z = z * 2.07 + 17.9; a *= 0.5;
  }
  return v / n;
}

// ---------------------------------------------------------------------
// Ridged fractal terrain height field (also used to seat foliage / city)
// ---------------------------------------------------------------------
const ISLANDS = [
  // x, z, radius, height - rocky islets that carry the pagoda / torii silhouettes
  [-14.5, -22.0, 4.6, 1.25], [14.8, -28.0, 4.8, 1.35], [-24.0, -34.0, 4.4, 1.1],
  [9.4, -13.2, 3.8, -0.05], // torii knoll at the water's edge
];
export function terrainHeight(x, z) {
  const r = Math.hypot(x, z);
  const ang = Math.atan2(x, -z); // 0 = toward the vista (-z)
  const plateau = -0.62 + 0.06 * (fbm2(x * 0.11, z * 0.11, 2, 5) - 0.5);
  // ridged ranges on both flanks, framing the bay like a valley
  const rg = ridged2(x * 0.030 + 3.1, z * 0.030 - 1.7, 5, 7);
  const rg2 = ridged2(x * 0.085 + 11.0, z * 0.085 + 5.0, 3, 23);
  const big = fbm2(x * 0.013 + 2.0, z * 0.013 + 9.0, 3, 41);
  const bayW = 1 - smoothstep(0.55, 0.90, Math.abs(ang));
  const flank = 1 - bayW;
  const rise = smoothstep(19.0, 46.0, r) * (1 + 0.55 * smoothstep(55.0, 105.0, r));
  const mount = rise * (2.4 + 20.5 * Math.pow(rg, 1.35) * (0.5 + 0.8 * big) + 3.4 * rg2);
  // bay: starts just past the torii / shrine wall, deep water, then a far shore
  // that climbs into the city districts and backdrop hills
  const bayK = smoothstep(20.5, 31.0, r);
  const bed = -2.75 - 1.7 * fbm2(x * 0.04 + 3.0, z * 0.04, 2, 61);
  const shore = smoothstep(74.0, 99.0, r);
  const farLand = 0.25 + 2.8 * fbm2(x * 0.035, z * 0.035, 3, 71) + smoothstep(118.0, 150.0, r) * (5.0 + 17.0 * rg);
  const bayH = bed * (1 - shore) + farLand * shore;
  let h = -0.62 + flank * mount + bayW * (bayH + 0.62) * bayK;
  // plateau under and around the arena
  h = plateau + (h - plateau) * smoothstep(15.8, 24.5, r);
  // rocky islets: flat-topped knolls with steep flanks (pagodas sit on the top)
  for (const [ix, iz, rad, top] of ISLANDS) {
    const d = Math.hypot(x - ix, z - iz);
    const k = 1 - smoothstep(rad * 0.52, rad * 1.22, d);
    const bump = -0.55 + (top + 0.55) * k;
    if (k > 0.001 && bump > h) h = bump;
  }
  return h;
}

function terrainColor(h, x, z, slope) {
  // returns linear RGB
  const n = fbm2(x * 0.09 + 4.0, z * 0.09 - 8.0, 3, 91);
  const fine = fbm2(x * 0.31, z * 0.31, 2, 13);
  if (h < -1.15) { const t = smoothstep(-5.0, -1.15, h); return [0.012 + 0.018 * t, 0.022 + 0.03 * t, 0.048 + 0.045 * t]; }
  // low mossy bank -> slate rock -> moonlit snow crests
  const rock = smoothstep(0.6, 5.2, h);
  let r = 0.035 + (0.085 - 0.035) * rock, g = 0.065 + (0.115 - 0.065) * rock, b = 0.085 + (0.19 - 0.085) * rock;
  const strat = 0.72 + 0.5 * n + 0.18 * (fine - 0.5);
  r *= strat; g *= strat; b *= strat;
  const snow = smoothstep(3.8, 16.5, h) * (0.3 + 0.7 * n) * (1 - 0.5 * smoothstep(0.55, 1.25, slope));
  r += (0.26 - r) * snow; g += (0.33 - g) * snow; b += (0.48 - b) * snow;
  // faint aurora/moon tint on the highest crests
  const crest = smoothstep(11.0, 22.0, h) * (0.35 + 0.65 * n);
  r += 0.03 * crest; g += 0.045 * crest; b += 0.07 * crest;
  return [r, g, b];
}

export function buildTerrain(scene) {
  const make = (seg, basic) => {
    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position, N = pos.count;
    const H = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = terrainHeight(x, z);
      H[i] = h; pos.setY(i, h);
    }
    const col = new Float32Array(N * 3);
    const row = seg + 1, step = TERRAIN_SIZE / seg;
    for (let i = 0; i < N; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const ix = i % row, iz = (i / row) | 0;
      const hx = H[iz * row + Math.min(seg, ix + 1)] - H[iz * row + Math.max(0, ix - 1)];
      const hz = H[Math.min(seg, iz + 1) * row + ix] - H[Math.max(0, iz - 1) * row + ix];
      const slope = Math.hypot(hx, hz) / (2 * step);
      let [r, g, b] = terrainColor(H[i], x, z, slope);
      // bake a soft moon-side lift for the unlit weak-GPU material
      if (basic) {
        const lit = Math.max(0.5, Math.min(1.12, 0.62 + 0.42 * slope + 0.012 * H[i]));
        r *= lit; g *= lit * 1.04; b *= lit * 1.14;
      }
      col[i * 3] = r; col[i * 3 + 1] = g; col[i * 3 + 2] = b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    return geo;
  };

  const geoHi = make(168, false);
  const geoLo = make(54, true);
  const matHi = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.02, envMapIntensity: 0.35 });
  const matLo = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true });
  const meshHi = new THREE.Mesh(geoHi, matHi);
  const meshLo = new THREE.Mesh(geoLo, matLo);
  meshHi.name = 'terrain-hi'; meshLo.name = 'terrain-lo';
  for (const m of [meshHi, meshLo]) { m.userData.noMerge = true; m.receiveShadow = m === meshHi; m.frustumCulled = true; scene.add(m); }
  return { meshHi, meshLo, matHi, matLo, setLevel(level) { meshHi.visible = level < 2; meshLo.visible = level >= 2; } };
}

// ---------------------------------------------------------------------
// Procedural city across the bay: merged extruded towers with lit window
// tiles + a neon sign atlas, seated on the far shore height field.
// ---------------------------------------------------------------------
function appendBox(acc, w, h, d, cx, cy, cz, rotY, tileW, tileH, ou, ov) {
  const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  // face order in BoxGeometry (non-indexed): +x, -x, +y, -y, +z, -z (6 verts each)
  const faces = [
    [d / tileW, h / tileH, ou + 0.37, ov + 0.11], [d / tileW, h / tileH, ou + 0.71, ov + 0.23],
    [w / tileW, d / tileH, 0.01, 0.01], [w / tileW, d / tileH, 0.01, 0.01],
    [w / tileW, h / tileH, ou, ov], [w / tileW, h / tileH, ou + 0.53, ov + 0.41],
  ];
  const cs = Math.cos(rotY), sn = Math.sin(rotY);
  const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(cx, cy, cz);
  for (let i = 0; i < p.count; i++) {
    const f = Math.floor(i / 6);
    uv.setXY(i, uv.getX(i) * faces[f][0] + faces[f][2], uv.getY(i) * faces[f][1] + faces[f][3]);
  }
  g.applyMatrix4(m);
  acc.pos.push(g.attributes.position.array); acc.nor.push(g.attributes.normal.array); acc.uv.push(g.attributes.uv.array);
  g.dispose();
}
function mergeAcc(acc) {
  const total = acc.pos.reduce((s, a) => s + a.length, 0);
  const P = new Float32Array(total), N = new Float32Array(total), U = new Float32Array(total / 3 * 2);
  let o = 0, oU = 0;
  for (let i = 0; i < acc.pos.length; i++) { P.set(acc.pos[i], o); N.set(acc.nor[i], o); U.set(acc.uv[i], oU); o += acc.pos[i].length; oU += acc.uv[i].length; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  geo.computeBoundingSphere();
  return geo;
}

export function buildCity(scene, tex, hdrColor) {
  const r = rng(7731);
  const acc = { pos: [], nor: [], uv: [] };
  const signAcc = { pos: [], nor: [], uv: [] };
  const beacons = [];
  const moonAng = Math.atan2(-7.6, 46); // azimuth of the moon from the arena
  const placed = [];
  const tryPlace = (ang, rad, w, d) => {
    const x = rad * Math.sin(ang), z = -rad * Math.cos(ang);
    const minD = 4.2 + Math.max(w, d) * 0.45;
    for (const p of placed) if (Math.hypot(p[0] - x, p[1] - z) < minD) return null;
    placed.push([x, z]); return [x, z];
  };
  const glyphIndex = [0, 1, 2, 3];
  let signCount = 0;
  const addBuilding = (ang, rad, w, d, h, opts = {}) => {
    const spot = tryPlace(ang, rad, w, d);
    if (!spot) return null;
    const [x, z] = spot;
    const base = terrainHeight(x, z) - 0.6;
    const rot = Math.atan2(-x, -z); // face the arena / camera
    const ou = r() * 3.7, ov = r() * 5.3;
    appendBox(acc, w, h, d, x, base + h / 2, z, rot, 10.0, 13.4, ou, ov);
    // stepped crown on taller towers
    if (h > 13 && r() > 0.3) {
      const h2 = h * (0.14 + r() * 0.2), w2 = w * (0.5 + r() * 0.18), d2 = d * (0.5 + r() * 0.18);
      appendBox(acc, w2, h2, d2, x, base + h + h2 / 2, z, rot, 10.0, 13.4, ou + 0.2, ov + 0.3);
      if (r() > 0.35) {
        const mh = 2.5 + r() * 5.5;
        appendBox(acc, 0.22, mh, 0.22, x, base + h + h2 + mh / 2, z, rot, 10.0, 13.4, 0, 0);
        beacons.push([x, base + h + h2 + mh + 0.2, z]);
      }
    }
    // vertical neon signboard on the camera-facing facade
    if (!opts.noSign && h > 11 && signCount < 7 && r() < 0.5) {
      const gi = glyphIndex[signCount % 4]; signCount++;
      const sw = 1.7 + r() * 0.7, sh = sw * 2.5;
      const off = 0.16, rr = 1.0;
      const sy = base + h * (0.52 + r() * 0.16);
      // facade plane: local +z faces (sin(rot), 0, cos(rot)); push it out slightly
      const fx = x + Math.sin(rot) * (d / 2 + off) + Math.cos(rot) * (r() - 0.5) * w * 0.3;
      const fz = z + Math.cos(rot) * (d / 2 + off) - Math.sin(rot) * (r() - 0.5) * w * 0.3;
      const cxp = fx, czp = fz;
      const rx = Math.cos(rot) * sw / 2, rz = -Math.sin(rot) * sw / 2;
      const u0 = gi * 0.25, u1 = u0 + 0.25;
      const P = [
        [cxp - rx, sy - sh / 2, czp - rz, u0, 0], [cxp + rx, sy - sh / 2, czp + rz, u1, 0], [cxp + rx, sy + sh / 2, czp + rz, u1, 1],
        [cxp - rx, sy - sh / 2, czp - rz, u0, 0], [cxp + rx, sy + sh / 2, czp + rz, u1, 1], [cxp - rx, sy + sh / 2, czp - rz, u0, 1],
      ];
      signAcc.pos.push(new Float32Array([P[0][0], P[0][1], P[0][2], P[1][0], P[1][1], P[1][2], P[2][0], P[2][1], P[2][2], P[3][0], P[3][1], P[3][2], P[4][0], P[4][1], P[4][2], P[5][0], P[5][1], P[5][2]]));
      signAcc.nor.push(new Float32Array(18).fill(0).map((_, k) => (k % 3 === 0 ? Math.sin(rot) : k % 3 === 2 ? Math.cos(rot) : 0)));
      signAcc.uv.push(new Float32Array([P[0][3], P[0][4], P[1][3], P[1][4], P[2][3], P[2][4], P[3][3], P[3][4], P[4][3], P[4][4], P[5][3], P[5][4]]));
    }
    return { x, z, h };
  };

  // right & left districts hugging the far shore; the moon corridor between them
  // (roughly ang -0.30 .. +0.02 as seen from the arena camera) stays low and calm
  const districts = [
    { a0: 0.03, a1: 0.78, n: 38 }, { a0: -0.86, a1: -0.31, n: 30 },
  ];
  for (const dist of districts) {
    for (let i = 0; i < dist.n; i++) {
      const ang = dist.a0 + (dist.a1 - dist.a0) * ((i + r() * 0.9) / dist.n);
      const rad = 96 + Math.pow(r(), 1.2) * 26; // 96..122, before the hills climb
      const near = rad < 105;
      let h = near ? 3.2 + r() * 5.6 : 5.0 + Math.pow(r(), 1.45) * 9.0;
      if (r() < 0.11) h += 4.5 + r() * 6.5; // occasional landmark tower
      // keep the skyline calm close to the moon corridor
      const dm = Math.abs(ang - moonAng);
      h *= 0.5 + 0.5 * smoothstep(0.06, 0.32, dm);
      const w = 4.0 + r() * 4.6, d = 4.0 + r() * 4.2;
      addBuilding(ang, rad, w, d, h, { noSign: Math.abs(ang) > 0.5 });
    }
  }
  // sparse low-rise waterfront along the moon gap (kept below the moon disc)
  for (let i = 0; i < 9; i++) {
    const ang = -0.28 + (i + r() * 0.8) / 9 * 0.27;
    const rad = 96 + r() * 7;
    addBuilding(ang, rad, 4.2 + r() * 3.2, 3.6 + r() * 2.6, 1.2 + r() * 1.5, { noSign: true });
  }

  const geo = mergeAcc(acc);
  const matHi = new THREE.MeshStandardMaterial({
    map: tex.city.bodyMap, emissiveMap: tex.city.emitMap, emissive: new THREE.Color(1, 1, 1), emissiveIntensity: 2.1,
    roughness: 0.86, metalness: 0.12, envMapIntensity: 0.45,
  });
  const matLo = new THREE.MeshBasicMaterial({ map: tex.city.emitMap, color: hdrColor(1.18, 1.2, 1.34), fog: true });
  const mesh = new THREE.Mesh(geo, matHi);
  mesh.name = 'city'; mesh.userData.noMerge = true; mesh.frustumCulled = false;
  scene.add(mesh);

  const signGeo = mergeAcc(signAcc);
  const signMat = new THREE.MeshBasicMaterial({ map: tex.city.neon, color: hdrColor(1.55, 1.55, 1.6), fog: true, side: THREE.DoubleSide });
  const signs = new THREE.Mesh(signGeo, signMat);
  signs.name = 'city-signs'; signs.userData.noMerge = true; signs.frustumCulled = false;
  scene.add(signs);

  // blinking rooftop beacons
  const bp = new Float32Array(Math.max(1, beacons.length) * 3), bc = new Float32Array(Math.max(1, beacons.length) * 3);
  beacons.forEach((p, i) => { bp[i * 3] = p[0]; bp[i * 3 + 1] = p[1]; bp[i * 3 + 2] = p[2]; bc[i * 3] = 2.4; bc[i * 3 + 1] = 0.28; bc[i * 3 + 2] = 0.2; });
  const bg = new THREE.BufferGeometry();
  bg.setAttribute('position', new THREE.BufferAttribute(bp, 3)); bg.setAttribute('color', new THREE.BufferAttribute(bc, 3));
  const bMat = new THREE.PointsMaterial({ map: tex.glow, size: 2.2, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: false });
  const bPoints = new THREE.Points(bg, bMat);
  bPoints.frustumCulled = false; bPoints.visible = beacons.length > 0; scene.add(bPoints);

  const state = { mesh, signs, beacons: bPoints, matHi, matLo, matSign: signMat, count: placed.length };
  state.setLevel = (level) => {
    mesh.material = level >= 2 ? matLo : matHi;
    signs.visible = level < 2;
    bPoints.visible = level < 2 && beacons.length > 0;
  };
  state.update = (t) => {
    if (!bPoints.visible) return;
    bMat.opacity = 0.5 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(t * 2.3), 3);
  };
  return state;
}

// ---------------------------------------------------------------------
// Ocean: Gerstner sum over a deep-water wave spectrum, analytic normals,
// Fresnel sky reflection + planar reflection (L0) + moon glitter path.
// ---------------------------------------------------------------------
export function makeWaveSpectrum() {
  // k = angular wavenumber (rad/m); omega = sqrt(g k) deep-water dispersion.
  // Amplitudes follow a Phillips-like power law S(k) ~ k^-1.6, summed over
  // a directional spread around the prevailing swell.
  const K = [0.27, 0.43, 0.66, 0.93, 1.28, 1.72, 2.25, 2.9];
  const spread = [-0.62, 0.38, -0.24, 0.72, -0.5, 0.3, -0.78, 0.55];
  const main = 0.34; // swell rolls toward the camera / right
  const waves = [];
  for (let i = 0; i < K.length; i++) {
    const k = K[i];
    const amp = 0.056 * Math.pow(k, -1.22);
    const ang = main + spread[i] * (0.42 + i * 0.055);
    waves.push({ dx: Math.sin(ang), dz: Math.cos(ang), k, amp, steep: 0.62, omega: Math.sqrt(9.81 * k), phase: i * 2.17 + 0.4 });
  }
  return waves;
}

export function buildOcean(scene, fogColor) {
  const waves = makeWaveSpectrum();
  const waveA = [], waveB = [];
  for (let i = 0; i < 8; i++) {
    const w = waves[i];
    waveA.push(new THREE.Vector4(w.dx, w.dz, w.k, w.amp));
    waveB.push(new THREE.Vector4(w.omega, w.phase, w.steep, 0));
  }
  const uniforms = {
    uTime: { value: 0 }, uWaveCount: { value: 8 }, uDisp: { value: 1 }, uQuality: { value: 0 },
    uWaveA: { value: waveA }, uWaveB: { value: waveB },
    uMoonDir: { value: new THREE.Vector3(-7.6, 5.95, -46).normalize() },
    uMoonCol: { value: new THREE.Color(0.86, 0.9, 1.0) },
    uSkyTop: { value: new THREE.Color(0x030714) }, uSkyHorizon: { value: new THREE.Color(0x0f2246) },
    uWaterDeep: { value: new THREE.Color(0.006, 0.014, 0.032) },
    uFogCol: { value: fogColor }, uFogDensity: { value: 0.0072 },
    tReflect: { value: null }, uReflectVP: { value: new THREE.Matrix4() }, uPlanar: { value: 0 }, uPlanarStrength: { value: 1.0 },
    uFlash: { value: 0 },
  };
  const vert = `
    uniform float uTime; uniform int uWaveCount; uniform float uDisp; uniform vec4 uWaveA[8]; uniform vec4 uWaveB[8];
    varying vec3 vWorld; varying float vDist;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vec3 p = wp.xyz;
      float fade = 1.0 - smoothstep(45.0, 120.0, length(p.xz - cameraPosition.xz));
      vec3 disp = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        if (i >= uWaveCount) break;
        vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
        float ph = dot(A.xy, p.xz) * A.z - B.x * uTime + B.y;
        float c = cos(ph), s = sin(ph);
        float a = A.w * fade;
        disp.x += B.z * a * A.x * c;
        disp.z += B.z * a * A.y * c;
        disp.y += a * s;
      }
      p += disp * uDisp;
      vWorld = p;
      vDist = length(p.xz - cameraPosition.xz);
      gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
    }`;
  const frag = `
    uniform float uTime; uniform int uWaveCount; uniform int uQuality; uniform vec4 uWaveA[8]; uniform vec4 uWaveB[8];
    uniform vec3 uMoonDir; uniform vec3 uMoonCol; uniform vec3 uSkyTop; uniform vec3 uSkyHorizon; uniform vec3 uWaterDeep;
    uniform vec3 uCamPos; uniform sampler2D tReflect; uniform mat4 uReflectVP; uniform float uPlanar; uniform float uPlanarStrength;
    uniform vec3 uFogCol; uniform float uFogDensity; uniform float uFlash;
    varying vec3 vWorld; varying float vDist;

    vec3 oceanNormal(vec2 xz, out float foam) {
      float nx = 0.0, nz = 0.0, ampSum = 0.0;
      for (int i = 0; i < 8; i++) {
        if (i >= uWaveCount) break;
        vec4 A = uWaveA[i]; vec4 B = uWaveB[i];
        float ph = dot(A.xy, xz) * A.z - B.x * uTime + B.y;
        float slope = A.w * A.z * cos(ph);
        // band-limit short waves with distance so the far bay does not shimmer
        slope /= (1.0 + vDist * A.z * 0.016 * (1.0 + float(i) * 0.35));
        nx += slope * A.x; nz += slope * A.y;
        ampSum += sin(ph) * A.w;
      }
      // capillary / wind ripple detail
      float r1 = sin(xz.x * 2.3 + xz.y * 1.1 + uTime * 2.1) * 0.5 + sin(xz.x * 3.7 - xz.y * 2.6 - uTime * 2.9 + 1.7) * 0.5;
      float r2 = sin(xz.x * 5.1 - xz.y * 4.3 + uTime * 3.7 + 0.6);
      float rf = 0.016 / (1.0 + vDist * 0.02);
      if (uQuality < 2) { nx += (r1 * 0.6 + r2 * 0.4) * rf; nz += (r1 * 0.4 - r2 * 0.6) * rf; }
      foam = smoothstep(0.5, 0.85, ampSum * 0.9 + 0.2);
      return normalize(vec3(-nx, 1.0, -nz));
    }
    void main() {
      vec2 xz = vWorld.xz;
      float foam;
      vec3 N = oceanNormal(xz, foam);
      vec3 V = normalize(uCamPos - vWorld);
      float ndv = max(dot(N, V), 0.0);
      float fres = 0.025 + 0.975 * pow(1.0 - ndv, 5.0);
      vec3 R = reflect(-V, N); R.y = abs(R.y);
      vec3 sky = mix(uSkyHorizon, uSkyTop, smoothstep(0.0, 0.6, R.y));
      float md = max(dot(R, uMoonDir), 0.0);
      sky += uMoonCol * (pow(md, 260.0) * 1.45 + pow(md, 40.0) * 0.10 + pow(md, 7.0) * 0.015);
      sky += vec3(0.35, 0.4, 0.62) * uFlash * 0.25;
      vec3 refl = sky;
      if (uPlanar > 0.5) {
        vec4 c = uReflectVP * vec4(vWorld, 1.0);
        vec2 ruv = c.xy / c.w;
        vec2 dist = vec2(N.x, N.z * 1.6) / (1.0 + vDist * 0.018);
        vec2 r1 = clamp(ruv + dist * 0.11, vec2(0.002), vec2(0.998));
        vec2 r2 = clamp(ruv + dist * 0.2 + vec2(0.0, 0.022), vec2(0.002), vec2(0.998));
        vec3 pr = texture2D(tReflect, r1).rgb * 0.62 + texture2D(tReflect, r2).rgb * 0.38;
        float edge = smoothstep(0.0, 0.06, ruv.x) * smoothstep(0.0, 0.06, 1.0 - ruv.x) * smoothstep(0.0, 0.05, 1.0 - ruv.y);
        refl = mix(sky, pr * uPlanarStrength, edge * 0.94);
      }
      vec3 col = mix(uWaterDeep, refl, clamp(fres, 0.0, 1.0));
      // moon glitter path (sharp specular plus broad sheen along the swell)
      vec3 H = normalize(V + uMoonDir);
      float nh = max(dot(N, H), 0.0);
      float glint = pow(nh, 520.0) * 2.0 + pow(nh, 110.0) * 0.12;
      col += uMoonCol * glint * (0.55 + 0.45 * foam);
      // faint crest teal from scattered sky light
      col += vec3(0.02, 0.055, 0.08) * foam * 0.35;
      float fogF = 1.0 - exp(-pow(uFogDensity * vDist, 2.0));
      col = mix(col, uFogCol, clamp(fogF, 0.0, 1.0));
      gl_FragColor = vec4(col, 1.0);
    }`;
  const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: vert, fragmentShader: frag });
  mat.toneMapped = false;

  const mkMesh = (sx, sz, name) => {
    const geo = new THREE.PlaneGeometry(360, 236, sx, sz);
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(0, WATER_LEVEL, -122);
    m.name = name; m.userData.noMerge = true; m.frustumCulled = false; m.renderOrder = 1;
    scene.add(m); return m;
  };
  const meshHi = mkMesh(128, 64, 'ocean-hi');
  const meshLo = mkMesh(36, 20, 'ocean-lo');

  const reflCam = new THREE.PerspectiveCamera(35, 16 / 9, 0.1, 260);
  const reflectRT = new THREE.WebGLRenderTarget(720, 405, { type: THREE.HalfFloatType, depthBuffer: true });
  reflectRT.texture.minFilter = THREE.LinearFilter; reflectRT.texture.magFilter = THREE.LinearFilter;
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const reflVP = new THREE.Matrix4();
  const _dir = new THREE.Vector3(), _tgt = new THREE.Vector3(), _up = new THREE.Vector3();
  const state = {
    meshHi, meshLo, mat, uniforms, reflCam, reflectRT, reflVP,
    planarOn: false, _hidden: false,
    resize(w, h, pr) {
      const rw = Math.max(256, Math.round(w * pr * 0.5)), rh = Math.max(144, Math.round(h * pr * 0.5));
      reflectRT.setSize(rw, rh);
    },
    syncCamera(cam) {
      cam.updateMatrixWorld();
      reflCam.position.set(cam.position.x, 2 * WATER_LEVEL - cam.position.y, cam.position.z);
      _dir.set(0, 0, -1).applyQuaternion(cam.quaternion);
      _tgt.copy(cam.position).addScaledVector(_dir, 10);
      _tgt.y = 2 * WATER_LEVEL - _tgt.y;
      _up.set(0, 1, 0).applyQuaternion(cam.quaternion); _up.y = -_up.y;
      reflCam.up.copy(_up); reflCam.lookAt(_tgt);
      reflCam.fov = cam.fov; reflCam.aspect = cam.aspect; reflCam.near = 0.1; reflCam.far = cam.far;
      reflCam.updateProjectionMatrix(); reflCam.updateMatrixWorld();
      reflVP.multiplyMatrices(reflCam.projectionMatrix, reflCam.matrixWorldInverse).premultiply(bias);
      uniforms.uReflectVP.value.copy(reflVP);
      uniforms.uCamPos.value = cam.position;
    },
    setPlanarVisible(v) { meshHi.visible = v && !state._hidden && meshHi.userData._on; meshLo.visible = v && !state._hidden && meshLo.userData._on; },
    setLevel(level) {
      meshHi.userData._on = level < 2; meshLo.userData._on = level >= 2;
      meshHi.visible = meshHi.userData._on && !state._hidden;
      meshLo.visible = meshLo.userData._on && !state._hidden;
      uniforms.uQuality.value = level;
      uniforms.uWaveCount.value = level === 2 ? 3 : (level === 1 ? 6 : 8);
      uniforms.uDisp.value = level === 2 ? 0.85 : 1.0;
      uniforms.uPlanarStrength.value = 1.0;
      state.planarOn = level === 0;
      uniforms.uPlanar.value = level === 0 ? 1 : 0;
    },
    update(t, flash) {
      uniforms.uTime.value = t;
      uniforms.uFlash.value = flash || 0;
    },
  };
  uniforms.uCamPos = { value: new THREE.Vector3(0, 2.1, 10.6) };
  uniforms.tReflect.value = reflectRT.texture;
  return state;
}

// ---------------------------------------------------------------------
// Procedural foliage: instanced maple leaf cards + wind-swept grass tufts
// ---------------------------------------------------------------------
function crossedCard(w, h, originAtBase = false) {
  const a = new THREE.PlaneGeometry(w, h).toNonIndexed();
  const b = new THREE.PlaneGeometry(w, h).toNonIndexed(); b.rotateY(Math.PI / 2);
  if (originAtBase) { a.translate(0, h / 2, 0); b.translate(0, h / 2, 0); }
  const P = new Float32Array(a.attributes.position.count * 6 + b.attributes.position.count * 6);
  const N = new Float32Array(P.length), U = new Float32Array((P.length / 3) * 2);
  P.set(a.attributes.position.array, 0); P.set(b.attributes.position.array, a.attributes.position.array.length);
  N.set(a.attributes.normal.array, 0); N.set(b.attributes.normal.array, a.attributes.normal.array.length);
  U.set(a.attributes.uv.array, 0); U.set(b.attributes.uv.array, a.attributes.uv.array.length);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  return g;
}

function foliageMaterial(map, windUniform, swayAmp, cacheKey, roughness = 0.86) {
  const m = new THREE.MeshStandardMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, roughness, metalness: 0.02, envMapIntensity: 0.35, color: 0xffffff });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uWind = windUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uWind;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 iw = instanceMatrix[3].xyz;
          float sway = sin(uWind * 1.6 + iw.x * 0.75 + iw.z * 0.55) * 0.62 + sin(uWind * 2.9 + iw.z * 1.6 + iw.y * 1.3) * 0.3;
          float tip = clamp(uv.y, 0.0, 1.0);
          transformed.x += sway * 0.13 * (tip + 0.12) * ${swayAmp.toFixed(2)};
          transformed.z += cos(uWind * 1.35 + iw.x * 0.5 + iw.z * 0.3) * 0.075 * (tip + 0.12) * ${swayAmp.toFixed(2)};
        #endif`);
  };
  m.customProgramCacheKey = () => cacheKey;
  return m;
}

export function buildFoliage(scene, tex) {
  const windUniform = { value: 0 };
  const r = rng(31337);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();

  // ---------- maple leaf cards around the three tree canopies
  const trees = [
    { x: -10.4, z: -9.5, s: 1.28, seed: 11 }, { x: 11.2, z: -11.5, s: 1.05, seed: 23 }, { x: -17.5, z: -17.0, s: 1.35, seed: 37 },
  ];
  const MAX_LEAVES = 420;
  const leafGeo = crossedCard(1, 1, false);
  const leafMat = foliageMaterial(tex.leaf, windUniform, 0.85, 'sc-foliage-leaf');
  const leafMesh = new THREE.InstancedMesh(leafGeo, leafMat, MAX_LEAVES);
  leafMesh.name = 'foliage-leaves'; leafMesh.userData.noMerge = true; leafMesh.frustumCulled = false; leafMesh.castShadow = false; leafMesh.receiveShadow = false;
  const leafPalette = [[0.62, 0.055, 0.10], [0.9, 0.11, 0.15], [0.42, 0.035, 0.09], [1.05, 0.24, 0.28], [0.5, 0.04, 0.16], [0.78, 0.16, 0.12]];
  for (let i = 0; i < MAX_LEAVES; i++) {
    const t = trees[i % trees.length], tr = rng(t.seed * 131 + (i / trees.length | 0) * 7 + 1);
    const lower = tr() < 0.4;
    let lx, ly, lz;
    if (!lower) {
      const u = tr() * 2 - 1, th = tr() * Math.PI * 2, rr = Math.pow(tr(), 0.42);
      const sq = Math.sqrt(1 - u * u);
      lx = sq * Math.cos(th) * 3.0 * rr; lz = sq * Math.sin(th) * 2.5 * rr; ly = 6.0 + u * 1.8 * rr;
    } else {
      const side = tr() < 0.5 ? -1 : 1, pick = tr();
      lx = side * (1.8 + tr() * 1.4) * (pick > 0.5 ? 1 : -1); lz = (tr() - 0.5) * 4.2; ly = 3.9 + tr() * 1.9;
    }
    const wp = new THREE.Vector3(t.x + lx * t.s, terrainHeight(t.x, t.z) - 0.12 + ly * t.s, t.z + lz * t.s);
    const sc = (0.62 + tr() * 0.66) * t.s;
    dummy.position.copy(wp);
    dummy.rotation.set((tr() - 0.5) * 1.1, tr() * Math.PI * 2, (tr() - 0.5) * 1.0);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    leafMesh.setMatrixAt(i, dummy.matrix);
    const c = leafPalette[Math.floor(tr() * leafPalette.length)], br = 0.72 + tr() * 0.5;
    cTmp.setRGB(c[0] * br, c[1] * br, c[2] * br); leafMesh.setColorAt(i, cTmp);
  }
  leafMesh.instanceMatrix.needsUpdate = true; if (leafMesh.instanceColor) leafMesh.instanceColor.needsUpdate = true;
  leafMesh.count = MAX_LEAVES;
  scene.add(leafMesh);

  // ---------- grass tufts scattered over the banks around the arena
  const MAX_GRASS = 320;
  const grassGeo = crossedCard(1, 1, true);
  const grassMat = foliageMaterial(tex.grass, windUniform, 1.25, 'sc-foliage-grass', 0.9);
  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, MAX_GRASS);
  grassMesh.name = 'foliage-grass'; grassMesh.userData.noMerge = true; grassMesh.frustumCulled = false;
  const grassPalette = [[0.055, 0.14, 0.105], [0.085, 0.21, 0.155], [0.13, 0.25, 0.19], [0.22, 0.3, 0.26], [0.34, 0.07, 0.11], [0.04, 0.11, 0.095]];
  let gi = 0, tries = 0;
  while (gi < MAX_GRASS && tries++ < 4000) {
    const rr = 9.15 + Math.pow(r(), 0.85) * 22, aa = r() * Math.PI * 2;
    const x = Math.cos(aa) * rr, z = Math.sin(aa) * rr;
    // keep the ocean gap, camera foreground corridor, and steep cliffs clear
    const ang = Math.atan2(x, -z);
    if (rr > 24 && Math.abs(ang) < 0.9) continue;
    if (z > 5.8 && Math.abs(x) < 4.8) continue;
    const h = terrainHeight(x, z);
    if (h < -0.98 || h > 4.5) continue;
    if (Math.abs(z + 19) < 1.2 && Math.abs(x) < 17.5) continue; // shrine wall footing
    const w = 0.55 + r() * 0.75, ht = (0.5 + r() * 0.8) * (rr > 15 ? 1.25 : 1.0);
    dummy.position.set(x, h - 0.03, z);
    dummy.rotation.set(0, r() * Math.PI * 2, 0);
    dummy.scale.set(w, ht, w);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(gi, dummy.matrix);
    // occasional dry crimson reed on the bank
    const c = (rr > 15.5 && r() < 0.16) ? grassPalette[4] : grassPalette[Math.floor(r() * 5)];
    const br = 0.72 + r() * 0.6;
    cTmp.setRGB(c[0] * br, c[1] * br, c[2] * br); grassMesh.setColorAt(gi, cTmp);
    gi++;
  }
  grassMesh.count = gi;
  grassMesh.instanceMatrix.needsUpdate = true; if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
  scene.add(grassMesh);

  return {
    leafMesh, grassMesh, windUniform, leafMax: MAX_LEAVES, grassMax: gi,
    setFraction(f) {
      leafMesh.count = Math.max(12, Math.round(MAX_LEAVES * f));
      grassMesh.count = Math.max(16, Math.round(gi * f));
    },
    update(t) { windUniform.value = t; },
  };
}

// ---------------------------------------------------------------------
// Simulated particles: typed-array CPU integration + GPU point sprites
// ---------------------------------------------------------------------
class SimField {
  constructor(scene, { count, map, additive = true, renderOrder = 0 }) {
    this.count = count; this.active = count;
    this.pos = new Float32Array(count * 3); this.vel = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3); this.size = new Float32Array(count);
    this.alpha = new Float32Array(count); this.rot = new Float32Array(count);
    this.age = new Float32Array(count); this.life = new Float32Array(count);
    this.seed = new Float32Array(count); this.home = new Float32Array(count * 3);
    this.geo = new THREE.BufferGeometry();
    const attr = (a, arr, n) => this.geo.setAttribute(a, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage));
    attr('position', this.pos, 3); attr('aColor', this.col, 3); attr('aSize', this.size, 1); attr('aAlpha', this.alpha, 1); attr('aRot', this.rot, 1);
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, -4), 60);
    this.uniforms = { uMap: { value: map }, uScale: { value: 1200 } };
    const rotCode = `vec2 pc = gl_PointCoord - 0.5; float cr = cos(vRot), sr = sin(vRot); pc = mat2(cr, -sr, sr, cr) * pc + 0.5; vec4 t = texture2D(uMap, clamp(pc, 0.001, 0.999));`;
    const frag = additive
      ? `uniform sampler2D uMap; varying vec3 vColor; varying float vAlpha; varying float vRot;
         void main(){ ${rotCode} gl_FragColor = vec4(vColor * t.rgb * vAlpha, t.a * vAlpha); }`
      : `uniform sampler2D uMap; varying vec3 vColor; varying float vAlpha; varying float vRot;
         void main(){ ${rotCode} if (t.a * vAlpha < 0.04) discard; gl_FragColor = vec4(vColor * t.rgb, t.a * vAlpha); }`;
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, fog: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: `attribute vec3 aColor; attribute float aSize; attribute float aAlpha; attribute float aRot;
        uniform float uScale; varying vec3 vColor; varying float vAlpha; varying float vRot;
        void main(){ vColor = aColor; vAlpha = aAlpha; vRot = aRot; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(0.3, -mv.z), 1.0, 170.0); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: frag,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false; this.points.renderOrder = renderOrder; this.points.userData.noMerge = true;
    scene.add(this.points);
  }
  commit() {
    const a = this.geo.attributes;
    a.position.needsUpdate = true; a.aColor.needsUpdate = true; a.aSize.needsUpdate = true; a.aAlpha.needsUpdate = true; a.aRot.needsUpdate = true;
  }
  setActive(n) { this.active = Math.max(0, Math.min(this.count, n | 0)); this.geo.setDrawRange(0, this.active); }
}

export function buildParticleSims(scene, tex) {
  const glow = tex.glow || makeGlowTexture();
  const r = rng(90210);
  const rnd = (a, b) => a + r() * (b - a);

  // ---------- 1. brazier sparks & wind-blown embers (buoyancy + turbulence + drag)
  const BRAZ = [[-6.15, 2.55], [6.15, 2.55], [-5.45, -3.35], [5.45, -3.35], [-4.35, -4.55], [4.35, -4.55]];
  const sparks = new SimField(scene, { count: 220, map: tex.fire, additive: true, renderOrder: 6 });
  const sparkSpawn = (i, prewarm) => {
    const b = BRAZ[Math.floor(r() * BRAZ.length)], a = r() * Math.PI * 2, rr = Math.sqrt(r()) * 0.24;
    sparks.pos[i * 3] = b[0] + Math.cos(a) * rr; sparks.pos[i * 3 + 1] = 1.72 + r() * 0.15; sparks.pos[i * 3 + 2] = b[1] + Math.sin(a) * rr;
    sparks.vel[i * 3] = rnd(-0.35, 0.55); sparks.vel[i * 3 + 1] = rnd(0.75, 2.15); sparks.vel[i * 3 + 2] = rnd(-0.3, 0.35);
    sparks.seed[i] = r(); sparks.life[i] = rnd(2.1, 4.8); sparks.age[i] = prewarm ? r() * sparks.life[i] : 0;
    sparks.size[i] = rnd(0.055, 0.13);
    if (prewarm) { // scatter pre-warmed particles up along their initial rise
      const k = sparks.age[i];
      sparks.pos[i * 3] += sparks.vel[i * 3] * k * 0.8; sparks.pos[i * 3 + 1] += sparks.vel[i * 3 + 1] * k * 0.7; sparks.pos[i * 3 + 2] += sparks.vel[i * 3 + 2] * k * 0.8;
    }
  };
  for (let i = 0; i < sparks.count; i++) sparkSpawn(i, true);

  // ---------- 2. fireflies / moon-motes drifting around the trees and bank
  const flies = new SimField(scene, { count: 90, map: glow, additive: true, renderOrder: 4 });
  const flySpawn = (i) => {
    const rr = rnd(8.6, 19), aa = rnd(-2.6, 0.8);
    const hx = Math.cos(aa) * rr, hz = Math.sin(aa) * rr * 0.95 - 2.0;
    const h = Math.max(terrainHeight(hx, hz), -0.8);
    flies.home[i * 3] = hx; flies.home[i * 3 + 1] = h + rnd(0.45, 2.8); flies.home[i * 3 + 2] = hz;
    flies.pos[i * 3] = hx; flies.pos[i * 3 + 1] = flies.home[i * 3 + 1]; flies.pos[i * 3 + 2] = hz;
    flies.vel[i * 3] = rnd(-0.3, 0.3); flies.vel[i * 3 + 1] = rnd(-0.15, 0.15); flies.vel[i * 3 + 2] = rnd(-0.3, 0.3);
    flies.seed[i] = r(); flies.life[i] = rnd(5.0, 11.0); flies.age[i] = r() * flies.life[i];
    flies.size[i] = rnd(0.07, 0.125);
  };
  for (let i = 0; i < flies.count; i++) flySpawn(i);

  // ---------- 3. falling, tumbling maple leaves (drag, gravity, flutter, floor landing)
  const leaves = new SimField(scene, { count: 44, map: tex.leaf, additive: false, renderOrder: 3 });
  const LEAF_TREES = [[-10.4, -9.5, 1.28], [11.2, -11.5, 1.05], [-17.5, -17.0, 1.35]];
  const LEAF_COLS = [[0.6, 0.07, 0.11], [0.82, 0.12, 0.16], [0.48, 0.05, 0.12], [0.9, 0.24, 0.26], [0.66, 0.2, 0.1]];
  const leafSpawn = (i, prewarm) => {
    const t = LEAF_TREES[Math.floor(r() * LEAF_TREES.length)];
    const lx = rnd(-2.6, 2.6) * t[2], ly = rnd(3.6, 6.4) * t[2], lz = rnd(-2.2, 2.2) * t[2];
    leaves.pos[i * 3] = t[0] + lx; leaves.pos[i * 3 + 1] = -0.55 + ly; leaves.pos[i * 3 + 2] = t[1] + lz;
    leaves.vel[i * 3] = rnd(0.15, 0.6); leaves.vel[i * 3 + 1] = rnd(-0.5, -0.1); leaves.vel[i * 3 + 2] = rnd(-0.2, 0.25);
    leaves.seed[i] = r(); leaves.life[i] = rnd(6.0, 11.0); leaves.age[i] = prewarm ? r() * leaves.life[i] * 0.7 : 0;
    leaves.size[i] = rnd(0.16, 0.28); leaves.rot[i] = r() * Math.PI * 2;
    const c = LEAF_COLS[Math.floor(r() * LEAF_COLS.length)];
    leaves.col[i * 3] = c[0]; leaves.col[i * 3 + 1] = c[1]; leaves.col[i * 3 + 2] = c[2];
    if (prewarm) leaves.pos[i * 3 + 1] -= Math.max(0, leaves.age[i]) * 0.35;
  };
  for (let i = 0; i < leaves.count; i++) leafSpawn(i, true);

  const fields = [sparks, flies, leaves];
  let oddFrame = 0;

  const update = (dt, t) => {
    if (dt <= 0) return;
    dt = Math.min(dt, 0.05);
    // wind field shared with the sky drift (gentle +x, slight -z)
    const windX = 0.34 + 0.22 * Math.sin(t * 0.23), windZ = -0.12 + 0.14 * Math.sin(t * 0.31 + 1.2);
    // ---- sparks
    for (let i = 0; i < sparks.active; i++) {
      sparks.age[i] += dt;
      const s = sparks.seed[i], sd = s * 6.283;
      if (sparks.age[i] >= sparks.life[i] || sparks.pos[i * 3 + 1] > 8.6) { sparkSpawn(i, false); }
      const k = sparks.age[i] / sparks.life[i], i3 = i * 3;
      const x = sparks.pos[i3], y = sparks.pos[i3 + 1], z = sparks.pos[i3 + 2];
      // forces: buoyancy (hot cores rise), curl-like turbulence, wind, drag
      const ax = Math.sin(t * 2.1 + y * 1.9 + sd) * 0.95 + Math.cos(t * 1.3 + z * 2.2 + sd * 0.7) * 0.5 + windX;
      const ay = 0.55 + 0.45 * s - 0.12 * y * 0.1 + Math.sin(t * 3.1 + x * 2.6 + sd) * 0.45;
      const az = Math.cos(t * 1.8 + y * 1.5 + sd * 1.3) * 0.85 + Math.sin(t * 2.4 + x * 2.0 + sd * 0.5) * 0.45 + windZ;
      const drag = 0.55;
      sparks.vel[i3] += (ax - sparks.vel[i3] * drag) * dt * 1.4;
      sparks.vel[i3 + 1] += (ay - sparks.vel[i3 + 1] * drag) * dt * 1.4;
      sparks.vel[i3 + 2] += (az - sparks.vel[i3 + 2] * drag) * dt * 1.4;
      sparks.pos[i3] += sparks.vel[i3] * dt; sparks.pos[i3 + 1] += sparks.vel[i3 + 1] * dt; sparks.pos[i3 + 2] += sparks.vel[i3 + 2] * dt;
      const fade = Math.min(1, k * 10) * (1 - Math.min(1, Math.max(0, (k - 0.5) / 0.5)));
      const flick = 0.72 + 0.28 * Math.sin(t * 23 + sd * 3.0);
      const heat = 1 - k;
      sparks.alpha[i] = fade * flick;
      sparks.col[i3] = 1.45 * (0.5 + 0.5 * heat); sparks.col[i3 + 1] = 0.32 + 0.62 * heat * heat; sparks.col[i3 + 2] = 0.05 + 0.26 * heat * heat * heat;
    }
    // ---- fireflies: anchored wander with soft spring + flicker
    for (let i = 0; i < flies.active; i++) {
      flies.age[i] += dt;
      if (flies.age[i] >= flies.life[i]) flySpawn(i);
      const s = flies.seed[i], sd = s * 6.283, i3 = i * 3, k = flies.age[i] / flies.life[i];
      const hx = flies.home[i3], hy = flies.home[i3 + 1], hz = flies.home[i3 + 2];
      const ax = (hx - flies.pos[i3]) * 0.22 + Math.sin(t * 0.9 + sd * 2.1) * 0.55 + windX * 0.35;
      const ay = (hy - flies.pos[i3 + 1]) * 0.3 + Math.sin(t * 1.4 + sd * 3.3) * 0.38;
      const az = (hz - flies.pos[i3 + 2]) * 0.22 + Math.cos(t * 0.8 + sd * 1.7) * 0.5 + windZ * 0.35;
      flies.vel[i3] += (ax - flies.vel[i3] * 1.2) * dt; flies.vel[i3 + 1] += (ay - flies.vel[i3 + 1] * 1.3) * dt; flies.vel[i3 + 2] += (az - flies.vel[i3 + 2] * 1.2) * dt;
      flies.pos[i3] += flies.vel[i3] * dt; flies.pos[i3 + 1] += flies.vel[i3 + 1] * dt; flies.pos[i3 + 2] += flies.vel[i3 + 2] * dt;
      // keep above the terrain
      const floor = terrainHeight(flies.pos[i3], flies.pos[i3 + 2]) + 0.25;
      if (flies.pos[i3 + 1] < floor) { flies.pos[i3 + 1] = floor; flies.vel[i3 + 1] = Math.abs(flies.vel[i3 + 1]) * 0.4; }
      const env = Math.min(1, k * 6) * Math.min(1, (1 - k) * 6);
      const pulse = Math.pow(0.5 + 0.5 * Math.sin(t * (1.4 + s * 1.8) + sd * 5.0), 3.0);
      flies.alpha[i] = env * (0.12 + 0.88 * pulse);
      const warm = s < 0.3;
      flies.col[i3] = warm ? 1.25 : 0.62; flies.col[i3 + 1] = warm ? 0.95 : 1.05; flies.col[i3 + 2] = warm ? 0.42 : 0.48;
    }
    // ---- leaves: gravity, drag, flutter, spin; settle and fade on the ground
    let leafDirty = false;
    for (let i = 0; i < leaves.count; i++) {
      if (i >= leaves.active) { leaves.alpha[i] = 0; continue; }
      leaves.age[i] += dt;
      const s = leaves.seed[i], sd = s * 6.283, i3 = i * 3, k = leaves.age[i] / leaves.life[i];
      const x = leaves.pos[i3], y = leaves.pos[i3 + 1], z = leaves.pos[i3 + 2];
      const rr = Math.hypot(x, z);
      const ground = rr < 7.25 ? 0.035 : rr < 8.6 ? -0.26 : terrainHeight(x, z) + 0.03;
      const landed = leaves.vel[i3 + 1] === 0 && leaves.pos[i3 + 1] <= ground + 0.08;
      if (leaves.age[i] >= leaves.life[i]) { leafSpawn(i, false); leafDirty = true; continue; }
      if (landed) {
        leaves.rot[i] += dt * 0.3; leaves.alpha[i] = Math.min(1, (1 - k) * 3.2) * 0.9;
        const ly = leaves.home[i3]; // reuse home[0] as rest timer
        leaves.home[i3] = ly + dt;
        if (leaves.home[i3] > 2.6) { leafSpawn(i, false); leafDirty = true; }
        continue;
      }
      // forces: gravity + wind advection + fluttering side-slip + drag
      const flap = Math.sin(t * 3.3 + sd * 2.0 + leaves.rot[i] * 0.6);
      const ax = windX * 1.2 + Math.sin(t * 2.2 + sd * 4.0) * 0.75 + flap * 0.35;
      const ay = -0.62 + Math.abs(flap) * 0.42;
      const az = windZ * 1.2 + Math.cos(t * 1.9 + sd * 3.1) * 0.7;
      leaves.vel[i3] += (ax - leaves.vel[i3] * 0.95) * dt * 1.25;
      leaves.vel[i3 + 1] += (ay - leaves.vel[i3 + 1] * 1.1) * dt * 1.25;
      leaves.vel[i3 + 2] += (az - leaves.vel[i3 + 2] * 0.95) * dt * 1.25;
      leaves.pos[i3] += (leaves.vel[i3] + flap * 0.25) * dt; leaves.pos[i3 + 1] += leaves.vel[i3 + 1] * dt; leaves.pos[i3 + 2] += leaves.vel[i3 + 2] * dt;
      leaves.rot[i] += dt * (1.5 + s * 2.4) * flap;
      if (leaves.pos[i3 + 1] <= ground) {
        leaves.pos[i3 + 1] = ground; leaves.vel[i3] = 0; leaves.vel[i3 + 1] = 0; leaves.vel[i3 + 2] = 0; leaves.home[i3] = 0;
      }
      leaves.alpha[i] = Math.min(1, k * 8) * Math.min(1, (1 - k) * 5);
    }
    if (dt > 0) { sparks.commit(); flies.commit(); leaves.commit(); }
    void leafDirty;
  };

  // settle initial leaf resting state
  const state = {
    fields, sparks, flies, leaves,
    setScale(s) { for (const f of fields) f.uniforms.uScale.value = s; },
    setLevel(level) {
      const f = level === 0 ? 1.0 : level === 1 ? 0.72 : 0.52;
      sparks.setActive(Math.max(36, Math.round(sparks.count * f)));
      flies.setActive(Math.max(16, Math.round(flies.count * f)));
      leaves.setActive(level === 0 ? leaves.count : level === 1 ? Math.round(leaves.count * 0.45) : 0);
      // pre-spread particles across the active range
    },
    update,
    // debug: run a number of deterministic warm-up steps
    warm(steps = 90, dt = 1 / 30) { for (let i = 0; i < steps; i++) update(dt, i * dt); },
  };
  return state;
}
