// =====================================================================
// Taddow Clash — fighter models (procedural humanoid rigs)
//   KAZE    — crimson shinobi (hood, katana, tabards, waist sashes)
//   ONI     — azure oni samurai (horned kabuto, fanged menpo, sode, kanabo)
//   RONIN-9 — combat android (reactor core, thrusters, pistons, plasma eyes)
//
// Every limb segment is built from small primitives and then merged per
// material, so each fighter costs a few dozen draw calls instead of a few
// hundred — plenty of budget for fine detail on the weak-GPU path too.
// =====================================================================
import * as THREE from 'three';

const PI = Math.PI;
const G = (r, l, cs = 5, rs = 12) => new THREE.CapsuleGeometry(r, l, cs, rs);
const SPH = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const CYL = (rt, rb, h, s = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
const TOR = (r, t, s = 20, ts = 8) => new THREE.TorusGeometry(r, t, ts, s);
const CONE = (r, h, s = 10) => new THREE.ConeGeometry(r, h, s);
const OCT = (r = 0.04) => new THREE.OctahedronGeometry(r, 0);

function mesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function group(parent, x = 0, y = 0, z = 0) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }

// Collapse every direct mesh child of a group (and of its sub-groups) into one
// merged mesh per material. Pivot groups keep their own transform, so animated
// rig nodes, scarves, banners and ribbons keep moving exactly as before.
function mergeParts(group) {
  for (const ch of [...group.children]) if (ch.isGroup) mergeParts(ch);
  const buckets = new Map();
  for (const ch of [...group.children]) {
    if (!ch.isMesh || ch.userData.noMerge) continue;
    let list = buckets.get(ch.material);
    if (!list) { list = []; buckets.set(ch.material, list); }
    list.push(ch);
  }
  for (const [mat, list] of buckets) {
    if (list.length < 2) continue;
    const parts = []; let vTotal = 0, iTotal = 0;
    for (const m of list) {
      m.updateMatrix();
      const g = m.geometry.clone().applyMatrix4(m.matrix);
      const n = g.attributes.position.count;
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      const idx = g.index ? g.index.array : null;
      parts.push({ g, n, idx });
      vTotal += n; iTotal += idx ? idx.length : n;
    }
    const pos = new Float32Array(vTotal * 3), nor = new Float32Array(vTotal * 3), uv = new Float32Array(vTotal * 2);
    const index = vTotal > 65535 ? new Uint32Array(iTotal) : new Uint16Array(iTotal);
    let vo = 0, io = 0;
    for (const p of parts) {
      pos.set(p.g.attributes.position.array.subarray(0, p.n * 3), vo * 3);
      nor.set(p.g.attributes.normal.array.subarray(0, p.n * 3), vo * 3);
      uv.set(p.g.attributes.uv.array.subarray(0, p.n * 2), vo * 2);
      if (p.idx) { for (let k = 0; k < p.idx.length; k++) index[io + k] = p.idx[k] + vo; io += p.idx.length; }
      else { for (let k = 0; k < p.n; k++) index[io + k] = vo + k; io += p.n; }
      vo += p.n;
      p.g.dispose();
    }
    for (const m of list) { group.remove(m); m.geometry.dispose(); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.computeBoundingSphere(); geo.computeBoundingBox();
    const merged = new THREE.Mesh(geo, mat);
    merged.castShadow = true; merged.receiveShadow = true;
    group.add(merged);
  }
}

function makeRig(body) {
  const hips = group(body, 0, 0.98, 0);
  const torso = group(hips, 0, 0.04, 0);
  const head = group(torso, 0, 0.67, 0);
  const rig = { hips, torso, head, arms: {}, legs: {} };
  for (const [key, side] of [['L', -1], ['R', 1]]) {
    const sh = group(torso, side * 0.285, 0.545, 0);
    const el = group(sh, 0, -0.30, 0);
    const wr = group(el, 0, -0.30, 0);
    rig.arms[key] = { shoulder: sh, elbow: el, wrist: wr, side };
    const th = group(hips, side * 0.135, -0.02, 0);
    const kn = group(th, 0, -0.44, 0);
    const ft = group(kn, 0, -0.46, 0);
    rig.legs[key] = { thigh: th, knee: kn, foot: ft, side };
  }
  return rig;
}

// Fresnel rim light injected into fighter materials: at grazing angles each surface
// catches the palette's accent colour, so the outline reads as a glowing silhouette
// even on the cheapest path (no bloom / no post-processing).
function addRim(mat, color, strength, power = 2.3) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRimColor = { value: new THREE.Color(color) };
    shader.uniforms.uRimStrength = { value: strength };
    shader.uniforms.uRimPower = { value: power };
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor;\nuniform float uRimStrength;\nuniform float uRimPower;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float rimNDV = clamp( dot( normalize( normal ), normalize( vViewPosition ) ), 0.0, 1.0 );
          float rimF = pow( 1.0 - rimNDV, uRimPower );
          totalEmissiveRadiance += uRimColor * ( rimF * 0.38 + rimF * rimF * 0.5 ) * uRimStrength; }`);
  };
  mat.customProgramCacheKey = () => 'sc-rim';
  return mat;
}

// =====================================================================
// KAZE / ONI — ninja & oni-samurai
// =====================================================================
function buildNinja(T, P) {
  const body = new THREE.Group();
  const rig = makeRig(body);
  const flashMats = [];
  const glowMats = [];
  const rimC = P.rim;
  const oni = P.variant === 'oni';

  // physical materials whenever a PBR lobe is requested (clearcoat lacquer on plates,
  // sheen on woven cloth); plain MeshStandardMaterial otherwise keeps L2 shaders lean
  const M = (opts, flash = true, rimK = 1, rimPow = 2.3) => {
    const physical = opts.clearcoat !== undefined || opts.sheen !== undefined;
    const m = physical ? new THREE.MeshPhysicalMaterial(opts) : new THREE.MeshStandardMaterial(opts);
    m.userData.fighter = true;
    if (flash && !(opts.emissiveIntensity > 0.2)) {
      flashMats.push({ mat: m, e: m.emissive.clone(), i: m.emissiveIntensity });
      addRim(m, rimC, rimK, rimPow);
    }
    return m;
  };
  const glow = (color, base, speed = 3.2, amp = 0.22) => {
    const m = new THREE.MeshStandardMaterial({ color: 0x140406, emissive: new THREE.Color(color), emissiveIntensity: base, roughness: 0.3, metalness: 0.2 });
    m.userData.fighter = true;
    glowMats.push({ mat: m, base, speed, amp });
    return m;
  };

  const F = T.fabric, A = T.armor, L = T.leather;
  const nScale = (k) => new THREE.Vector2(k, k);
  // every surface uses a tinted PBR set (albedo + tangent normal + packed roughness/metalness)
  const cloth = M({ color: P.cloth, map: F.map, normalMap: F.normalMap, normalScale: nScale(0.62), roughnessMap: F.orm, roughness: 0.95, metalness: 0.04, envMapIntensity: 0.5, sheen: 0.6, sheenRoughness: 0.65, sheenColor: new THREE.Color(0.55, 0.62, 0.82) }, true, 0.95, 2.3);
  const clothAccent = M({ color: P.accent, map: F.map, normalMap: F.normalMap, normalScale: nScale(0.52), roughnessMap: F.orm, roughness: 0.92, metalness: 0.05, envMapIntensity: 0.6, side: THREE.DoubleSide, sheen: 0.7, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.95, 0.68, 0.62) }, true, 0.85, 2.4);
  const armor = M({ color: P.armor, map: A.map, normalMap: A.normalMap, normalScale: nScale(0.72), roughnessMap: A.orm, metalnessMap: A.orm, roughness: 0.5, metalness: 1.0, envMapIntensity: 1.15, clearcoat: 0.55, clearcoatRoughness: 0.2 }, true, 0.42, 2.8);
  const armorDark = M({ color: P.armorDark, map: A.map, normalMap: A.normalMap, normalScale: nScale(0.82), roughnessMap: A.orm, metalnessMap: A.orm, roughness: 0.58, metalness: 1.0, envMapIntensity: 1.0, clearcoat: 0.42, clearcoatRoughness: 0.28 }, true, 0.6, 2.6);
  const trim = M({ color: P.trim, map: A.map, normalMap: A.normalMap, normalScale: nScale(0.5), roughnessMap: A.orm, metalnessMap: A.orm, roughness: 0.36, metalness: 1.0, envMapIntensity: 1.35, clearcoat: 0.45, clearcoatRoughness: 0.14 }, true, 0.25, 3.0);
  const leather = M({ color: P.leather, map: L.map, normalMap: L.normalMap, normalScale: nScale(0.85), roughnessMap: L.orm, roughness: 0.92, metalness: 0.12, envMapIntensity: 0.55, clearcoat: 0.18, clearcoatRoughness: 0.48 }, true, 0.92, 2.4);
  const skin = M({ color: 0x5a3d31, map: L.map, normalMap: L.normalMap, normalScale: nScale(0.35), roughnessMap: L.orm, roughness: 0.82, metalness: 0.04, envMapIntensity: 0.45 }, true, 0.5, 2.6);
  const glowMat = glow(P.glow, 2.5, 3.6, 0.24);

  const { hips, torso, head, arms, legs } = rig;
  const bulk = oni ? 1.06 : 1.0; // ONI is a broader, heavier warrior

  // hanging cloth strip on a pivot that fighter.js sways with velocity
  const addSash = (parent, x, y, z, len, wid, mat, phase, baseX = 0.06, baseY = 0, taper = 0.72) => {
    const piv = group(parent, x, y, z);
    const geo = new THREE.PlaneGeometry(wid, len, 1, 6);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const k = (len / 2 - pos.getY(i)) / len; // 0 top .. 1 bottom
      pos.setX(i, pos.getX(i) * (1 - (1 - taper) * k));
      pos.setZ(i, Math.sin(k * PI) * 0.018);
    }
    geo.computeVertexNormals();
    const m = mesh(geo, mat, 0, -len / 2, 0); piv.add(m);
    piv.rotation.x = baseX; piv.rotation.y = baseY;
    rig.scarf.push({ piv, phase, baseY, baseX });
    return piv;
  };

  // ---------------- hips / belt / tassets ----------------
  hips.add(mesh(SPH(0.185), cloth, 0, -0.01, 0, 0, 0, 0, 1.14, 0.72, 0.88));
  hips.add(mesh(CYL(0.2, 0.21, 0.07, 18), armor, 0, 0.085, 0, 0, 0, 0, 1.05, 1, 0.82));
  hips.add(mesh(TOR(0.205, 0.02, 22, 8), leather, 0, 0.062, 0, PI / 2, 0, 0, 1.06, 1, 0.84));
  hips.add(mesh(TOR(0.2, 0.013, 22, 6), trim, 0, 0.115, 0, PI / 2, 0, 0, 1.05, 1, 0.83));
  hips.add(mesh(BOX(0.11, 0.1, 0.04), trim, 0, 0.085, 0.168));
  hips.add(mesh(OCT(0.04), trim, 0, 0.085, 0.19, 0, 0, PI / 4, 1, 1, 0.4));
  hips.add(mesh(OCT(0.026), glowMat, 0, 0.085, 0.203, 0, 0, PI / 4, 1, 1, 0.4));
  // back knot + bow loops
  hips.add(mesh(BOX(0.13, 0.08, 0.06), clothAccent, 0, 0.1, -0.185));
  for (const side of [-1, 1]) hips.add(mesh(BOX(0.12, 0.045, 0.04), clothAccent, side * 0.1, 0.125, -0.19, 0, 0, side * 0.55));
  for (const side of [-1, 1]) {
    hips.add(mesh(BOX(0.115, 0.25, 0.175), armor, side * 0.2, -0.11, 0, 0.1, 0, side * 0.17));
    hips.add(mesh(BOX(0.125, 0.05, 0.185), trim, side * 0.21, -0.23, 0, 0.1, 0, side * 0.17));
    hips.add(mesh(BOX(0.1, 0.115, 0.19), armorDark, side * 0.205, -0.015, 0, 0.05, 0, side * 0.17));
    hips.add(mesh(CYL(0.02, 0.02, 0.085, 8), trim, side * 0.14, -0.04, 0.15));
    hips.add(mesh(SPH(0.017, 8, 6), trim, side * 0.236, -0.155, 0.055));
  }
  // front / back tabards with pointed tip, gold edge and emblem
  const tab = new THREE.Shape(); tab.moveTo(-0.085, 0); tab.lineTo(0.085, 0); tab.lineTo(0.075, -0.3); tab.lineTo(0, -0.4); tab.lineTo(-0.075, -0.3); tab.closePath();
  const tabGeo = new THREE.ExtrudeGeometry(tab, { depth: 0.022, bevelEnabled: false });
  hips.add(mesh(tabGeo, clothAccent, 0, 0.02, 0.15));
  hips.add(mesh(tabGeo, clothAccent, 0, 0.02, -0.177, 0, PI, 0));
  hips.add(mesh(BOX(0.012, 0.3, 0.026), trim, 0.078, -0.13, 0.152, 0, 0, 0.03));
  hips.add(mesh(BOX(0.012, 0.3, 0.026), trim, -0.078, -0.13, 0.152, 0, 0, -0.03));
  hips.add(mesh(OCT(0.048), trim, 0, -0.17, 0.183, 0, 0, 0, 1, 1.25, 0.25));
  hips.add(mesh(OCT(0.028), glowMat, 0, -0.17, 0.196, 0, 0, 0, 1, 1.25, 0.25));

  // ---------------- torso ----------------
  torso.add(mesh(CYL(0.16, 0.19, 0.24, 14), cloth, 0, 0.12, 0, 0, 0, 0, 1, 1, 0.74));
  for (let i = 0; i < 3; i++) torso.add(mesh(TOR(0.178 - i * 0.004, 0.02, 18, 6), i === 1 ? clothAccent : leather, 0, 0.055 + i * 0.075, 0, PI / 2, 0, 0, 1.02, 1, 0.76));
  // segmented abdominal lames with gold edges
  for (let i = 0; i < 3; i++) {
    torso.add(mesh(BOX(0.21 - i * 0.012, 0.055, 0.05), armorDark, 0, 0.078 + i * 0.068, 0.122 - i * 0.008, 0.14, 0, 0));
    torso.add(mesh(BOX(0.19 - i * 0.012, 0.012, 0.052), trim, 0, 0.05 + i * 0.068, 0.126 - i * 0.008, 0.14, 0, 0));
  }
  torso.add(mesh(SPH(0.25), cloth, 0, 0.38, 0, 0, 0, 0, 1.02 * bulk, 0.9, 0.72));
  // cuirass: main plate + upper chest plate + gold rim + emblem
  torso.add(mesh(SPH(0.235), armor, 0, 0.41, 0.05, 0, 0, 0, 1.07 * bulk, 0.8, 0.66));
  torso.add(mesh(SPH(0.19), armor, 0, 0.505, 0.075, 0, 0, 0, 1.18 * bulk, 0.52, 0.6));
  torso.add(mesh(TOR(0.2, 0.016, 22, 6), trim, 0, 0.3, 0.02, PI / 2, 0, 0, 1.03 * bulk, 1, 0.78));
  torso.add(mesh(BOX(0.06, 0.27, 0.055), armorDark, 0, 0.42, 0.185, 0.1, 0, 0));
  torso.add(mesh(OCT(0.058), trim, 0, 0.47, 0.198, 0, 0, 0, 1, 1.25, 0.35));
  torso.add(mesh(OCT(0.033), glowMat, 0, 0.47, 0.215, 0, 0, 0, 1, 1.25, 0.35));
  for (const side of [-1, 1]) torso.add(mesh(BOX(0.13, 0.03, 0.04), trim, side * 0.1, 0.365, 0.168, 0.15, side * 0.25, side * 0.12));
  // diagonal leather harness strap + buckle
  torso.add(mesh(BOX(0.05, 0.44, 0.03), leather, 0.055, 0.45, 0.158, 0.05, 0, 0.62));
  torso.add(mesh(BOX(0.064, 0.05, 0.034), trim, 0.175, 0.335, 0.168, 0.05, 0, 0.62));
  // collar + raised neck guards
  torso.add(mesh(TOR(0.115, 0.042, 18, 8), clothAccent, 0, 0.645, 0.005, PI / 2, 0, 0, 1.06, 1, 0.9));
  for (const side of [-1, 1]) torso.add(mesh(BOX(0.11, 0.095, 0.03), armorDark, side * 0.1, 0.668, -0.06, -0.35, side * 0.5, side * 0.35));

  if (oni) {
    // ---------------- ONI back gear: iron kanabo club + war cords ----------------
    const kb = group(torso, -0.03, 0.4, -0.235); kb.rotation.set(0.12, 0, 0.72);
    kb.add(mesh(CYL(0.078, 0.045, 0.86, 12), armorDark, 0, -0.02, 0));
    kb.add(mesh(CYL(0.082, 0.082, 0.06, 12), trim, 0, 0.39, 0));
    kb.add(mesh(CYL(0.046, 0.046, 0.26, 10), leather, 0, -0.52, 0));
    kb.add(mesh(TOR(0.062, 0.016, 14, 6), trim, 0, -0.3, 0, PI / 2, 0, 0));
    kb.add(mesh(SPH(0.05, 10, 8), trim, 0, -0.66, 0));
    for (let row = 0; row < 3; row++) {
      const y = 0.08 + row * 0.11, rr = 0.068 + row * 0.004;
      for (let k = 0; k < 4; k++) {
        const a = k * PI / 2 + row * 0.45;
        kb.add(mesh(OCT(k === 0 && row === 2 ? 0.032 : 0.024), k === 0 && row === 2 ? glowMat : trim, Math.cos(a) * rr, y, Math.sin(a) * rr));
      }
    }
    // shoulder war-cords (crimson tassels)
    for (const side of [-1, 1]) torso.add(mesh(TOR(0.13, 0.024, 16, 6), clothAccent, side * 0.29, 0.5, 0.0, 0, 0, side * -0.5, 1.0, 1.0, 1.15));
  } else {
    // ---------------- KAZE back gear: katana + wakizashi ----------------
    const sc = group(torso, 0.02, 0.35, -0.16); sc.rotation.set(0.15, 0, -0.98);
    sc.add(mesh(CYL(0.026, 0.033, 0.78, 8), armorDark, 0, -0.27, 0));
    sc.add(mesh(CYL(0.036, 0.036, 0.045, 10), trim, 0, -0.645, 0));
    sc.add(mesh(TOR(0.03, 0.008, 12, 5), trim, 0, -0.48, 0, PI / 2, 0, 0));
    sc.add(mesh(TOR(0.028, 0.008, 12, 5), clothAccent, 0, -0.3, 0, PI / 2, 0, 0));
    sc.add(mesh(CYL(0.062, 0.062, 0.022, 14), trim, 0, 0.125, 0)); // tsuba guard
    sc.add(mesh(CYL(0.024, 0.027, 0.27, 8), leather, 0, 0.275, 0));
    for (let i = 0; i < 5; i++) sc.add(mesh(TOR(0.027, 0.007, 10, 5), i % 2 ? clothAccent : trim, 0, 0.165 + i * 0.048, 0, PI / 2, 0, 0));
    sc.add(mesh(SPH(0.034, 10, 8), trim, 0, 0.42, 0));
    const wk = group(torso, -0.08, 0.36, -0.175); wk.rotation.set(0.18, 0, 0.62);
    wk.add(mesh(CYL(0.022, 0.028, 0.5, 8), armorDark, 0, -0.2, 0));
    wk.add(mesh(CYL(0.05, 0.05, 0.02, 12), trim, 0, 0.06, 0));
    wk.add(mesh(CYL(0.02, 0.022, 0.2, 8), clothAccent, 0, 0.17, 0));
    wk.add(mesh(SPH(0.026, 8, 6), trim, 0, 0.28, 0));
  }

  // ---------------- pauldrons ----------------
  if (oni) {
    for (const side of [-1, 1]) {
      // layered sode plates
      for (let i = 0; i < 3; i++) {
        const w = 0.27 - i * 0.02, h = 0.075, d = 0.26 - i * 0.018;
        torso.add(mesh(BOX(w, h, d), i === 1 ? armorDark : armor, side * (0.33 + i * 0.024), 0.625 - i * 0.07, 0, 0, 0, side * (0.36 + i * 0.085)));
        torso.add(mesh(BOX(w + 0.014, 0.016, d + 0.014), trim, side * (0.337 + i * 0.024), 0.592 - i * 0.07, 0, 0, 0, side * (0.36 + i * 0.085)));
      }
      torso.add(mesh(SPH(0.13, 14, 10), armor, side * 0.3, 0.658, 0, 0, 0, side * 0.3, 1.05, 0.75, 1.05));
      torso.add(mesh(CONE(0.038, 0.18, 8), trim, side * 0.35, 0.76, 0, 0, 0, side * -0.5));
      for (let k = -1; k <= 1; k++) torso.add(mesh(OCT(0.024), trim, side * 0.45, 0.555, k * 0.075));
    }
  } else {
    for (const side of [-1, 1]) {
      // sleeker layered pauldron: flatter dark shell, lacquered top cap and gold rims
      torso.add(mesh(new THREE.SphereGeometry(0.172, 16, 9, 0, PI * 2, 0, PI * 0.5), armorDark, side * 0.305, 0.582, 0, 0, 0, side * 0.42, 1.08, 0.6, 1.08));
      torso.add(mesh(TOR(0.166, 0.015, 18, 6), trim, side * 0.326, 0.576, 0, PI / 2, 0, side * 0.42, 1.07, 1, 1.07));
      torso.add(mesh(new THREE.SphereGeometry(0.128, 14, 8, 0, PI * 2, 0, PI * 0.5), armor, side * 0.3, 0.615, 0, 0, 0, side * 0.42, 1.06, 0.56, 1.06));
      torso.add(mesh(TOR(0.123, 0.013, 16, 6), trim, side * 0.315, 0.611, 0, PI / 2, 0, side * 0.42, 1.05, 1, 1.05));
      torso.add(mesh(new THREE.SphereGeometry(0.15, 14, 8, 0, PI * 2, 0, PI * 0.4), armorDark, side * 0.338, 0.512, 0, 0, 0, side * 0.5, 1.0, 0.66, 1.04));
      torso.add(mesh(TOR(0.14, 0.013, 16, 6), trim, side * 0.352, 0.505, 0, PI / 2, 0, side * 0.5, 1.0, 1, 1.04));
      torso.add(mesh(BOX(0.028, 0.045, 0.135), trim, side * 0.366, 0.648, 0, 0, 0, side * 0.84));
      for (let k = -1; k <= 1; k++) torso.add(mesh(SPH(0.014, 8, 6), trim, side * 0.39, 0.592, k * 0.06));
    }
  }

  // ---------------- head ----------------
  head.add(mesh(CYL(0.06, 0.075, 0.14, 10), leather, 0, -0.03, 0));
  if (oni) {
    // kabuto dome + brow rim + shikoro neck guard
    head.add(mesh(new THREE.SphereGeometry(0.168, 20, 12, 0, PI * 2, 0, PI * 0.62), armor, 0, 0.17, 0, 0, 0, 0, 1.0, 1.05, 1.06));
    head.add(mesh(TOR(0.165, 0.018, 20, 6), trim, 0, 0.165, 0, PI / 2, 0, 0, 1.0, 1, 1.06));
    for (let i = 0; i < 3; i++) head.add(mesh(CYL(0.172 + i * 0.024, 0.2 + i * 0.032, 0.052, 16, true), i === 1 ? trim : armorDark, 0, 0.122 - i * 0.052, -0.03 - i * 0.012, 0.24, 0, 0, 1, 1, 0.95));
    // menpo mask with fangs
    head.add(mesh(SPH(0.135, 18, 12), armorDark, 0, 0.105, 0.045, 0, 0, 0, 0.9, 0.82, 0.86));
    head.add(mesh(BOX(0.19, 0.05, 0.08), armor, 0, 0.152, 0.125, 0.04, 0, 0));
    head.add(mesh(BOX(0.17, 0.07, 0.1), leather, 0, 0.086, 0.085, 0.05, 0, 0));
    for (const side of [-1, 1]) {
      head.add(mesh(BOX(0.052, 0.02, 0.02), glowMat, side * 0.055, 0.152, 0.168, 0, 0, side * 0.26));
      head.add(mesh(CONE(0.018, 0.078, 8), trim, side * 0.062, 0.078, 0.15, 0.25, 0, side * 0.14));
      head.add(mesh(SPH(0.019, 8, 6), glowMat, side * 0.102, 0.136, 0.132));
      head.add(mesh(BOX(0.03, 0.09, 0.06), armor, side * 0.125, 0.11, 0.05, 0, side * 0.3, 0));
    }
    // great oni horns curving up from the helmet
    for (const side of [-1, 1]) {
      const horn = group(head, side * 0.095, 0.285, 0.03); horn.rotation.set(-0.25, 0, side * -0.45);
      horn.add(mesh(CYL(0.014, 0.038, 0.17, 10), trim, 0, 0.085, 0));
      horn.add(mesh(CYL(0.008, 0.018, 0.14, 10), trim, 0, 0.225, 0.035, 0.42, 0, side * -0.3));
      horn.add(mesh(SPH(0.009, 6, 5), trim, 0, 0.298, 0.08));
    }
    // crescent maedate crest
    head.add(mesh(BOX(0.03, 0.14, 0.022), trim, 0, 0.35, 0.115, 0.14, 0, 0));
    for (const side of [-1, 1]) head.add(mesh(CYL(0.012, 0.022, 0.13, 8), trim, side * 0.068, 0.39, 0.115, 0.1, 0, side * -0.95));
    // trailing crimson war-tails
    for (const [i, side] of [[0, -1], [1, 1]]) {
      const piv = group(head, side * 0.05, 0.14, -0.17);
      const rg = new THREE.PlaneGeometry(0.38, 0.06, 6, 1), rp = rg.attributes.position;
      for (let k = 0; k < rp.count; k++) { const f = (0.19 - rp.getX(k)) / 0.38; rp.setY(k, rp.getY(k) * (1 - 0.5 * f)); rp.setZ(k, Math.sin(f * 4.4 + i * 1.9) * 0.03 * f); }
      rg.computeVertexNormals();
      const m = mesh(rg, clothAccent, 0, 0, -0.19, 0, PI / 2, 0); m.castShadow = false;
      piv.add(m); piv.rotation.y = side * 0.14; piv.userData.baseY = side * 0.14; piv.userData.phase = i * 1.9;
      rig.headRibbons = rig.headRibbons || []; rig.headRibbons.push(piv);
    }
  } else {
    head.add(mesh(SPH(0.15, 20, 14), cloth, 0, 0.14, -0.01, 0, 0, 0, 0.98, 1.12, 1.05));
    // hood tail / pointed peak
    head.add(mesh(CONE(0.078, 0.25, 10), cloth, 0, 0.215, -0.155, -1.15, 0, 0, 1, 1, 0.82));
    // cowl / scarf wrap
    head.add(mesh(TOR(0.115, 0.045, 18, 8), clothAccent, 0, 0.045, 0, PI / 2, 0, 0, 1, 1, 0.95));
    // face mask + respirator vents
    head.add(mesh(SPH(0.132, 20, 14), armorDark, 0, 0.135, 0.048, 0, 0, 0, 0.84, 0.9, 0.82));
    head.add(mesh(BOX(0.15, 0.07, 0.11), armor, 0, 0.075, 0.075, 0.08, 0, 0));
    for (const side of [-1, 1]) {
      head.add(mesh(CYL(0.027, 0.031, 0.045, 10), trim, side * 0.074, 0.088, 0.118, PI / 2, 0, side * 0.2));
      head.add(mesh(CYL(0.016, 0.016, 0.02, 8), leather, side * 0.074, 0.088, 0.142, PI / 2, 0, side * 0.2));
    }
    // brow plate + eye slit + glowing eyes
    head.add(mesh(BOX(0.2, 0.028, 0.045), armor, 0, 0.2, 0.145));
    head.add(mesh(BOX(0.215, 0.055, 0.035), leather, 0, 0.155, 0.158, 0.03, 0, 0));
    for (const side of [-1, 1]) head.add(mesh(BOX(0.054, 0.019, 0.02), glowMat, side * 0.052, 0.158, 0.182, 0, 0, side * 0.16));
    // topknot
    head.add(mesh(SPH(0.052, 12, 10), clothAccent, 0, 0.295, -0.045));
    head.add(mesh(CYL(0.022, 0.036, 0.2, 8), clothAccent, 0, 0.38, -0.095, -0.42, 0, 0));
    head.add(mesh(CYL(0.045, 0.055, 0.06, 10), trim, 0, 0.305, -0.045));
    head.add(mesh(SPH(0.027, 8, 6), trim, 0, 0.468, -0.135));
    // forehead band + metal plate + trailing ribbons
    head.add(mesh(BOX(0.3, 0.04, 0.045), clothAccent, 0, 0.232, 0.105, -0.12, 0, 0));
    head.add(mesh(BOX(0.125, 0.052, 0.022), armor, 0, 0.235, 0.15, -0.12, 0, 0));
    head.add(mesh(OCT(0.024), trim, 0, 0.237, 0.164, -0.12, 0, 0, 1, 1, 0.4));
    for (const [i, side] of [[0, -1], [1, 1]]) {
      const piv = group(head, side * 0.04, 0.23, -0.14);
      const rg = new THREE.PlaneGeometry(0.34, 0.05, 6, 1), rp = rg.attributes.position;
      for (let k = 0; k < rp.count; k++) { const f = (0.17 - rp.getX(k)) / 0.34; rp.setY(k, rp.getY(k) * (1 - 0.5 * f)); rp.setZ(k, Math.sin(f * 4.4 + i * 1.6) * 0.028 * f); }
      rg.computeVertexNormals();
      const m = mesh(rg, clothAccent, 0, 0, -0.17, 0, PI / 2, 0); m.castShadow = false;
      piv.add(m); piv.rotation.y = side * 0.12; piv.userData.baseY = side * 0.12; piv.userData.phase = i * 1.6;
      rig.headRibbons = rig.headRibbons || []; rig.headRibbons.push(piv);
    }
  }

  // ---------------- scarf + waist sashes (velocity-driven secondary motion) ----------------
  rig.scarf = [];
  const scarfOni = oni ? 1.14 : 1.0;
  [[0.90 * scarfOni, 0.13 * scarfOni, 0.05, 0.02, 0.0], [0.70 * scarfOni, 0.1 * scarfOni, -0.02, -0.09, 1.4]].forEach(([len, wid, zoff, yoff, phase], i) => {
    const piv = group(torso, 0.03 + i * 0.03, 0.63 + yoff, -0.11 + zoff);
    const geo = new THREE.PlaneGeometry(len, wid, 10, 1);
    const pos = geo.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const f = (len / 2 - pos.getX(k)) / len; // 0 at the knot .. 1 at the trailing tip
      // taper to a ribbon point, droop under its own weight and ripple gently in the night breeze
      pos.setY(k, pos.getY(k) * (1 - 0.6 * f) - 0.11 * f * f + Math.sin(f * 3.4 + phase * 0.6 + i * 0.8) * 0.055 * f);
      pos.setZ(k, Math.sin(f * 5.2 + phase + i * 1.7) * 0.045 * f); // sideways flutter along the cloth
    }
    geo.computeVertexNormals();
    const m = mesh(geo, clothAccent, -len / 2, 0, 0, 0, PI / 2, 0);
    piv.add(m); piv.rotation.y = (i ? -0.12 : 0.1); piv.rotation.x = 0.3 + i * 0.18;
    rig.scarf.push({ piv, phase, baseY: piv.rotation.y, baseX: piv.rotation.x });
  });
  // hip sashes: short tabard tails on both flanks + a long back tail
  addSash(hips, -0.245, 0.05, -0.02, 0.44, 0.115, clothAccent, 0.7, 0.1, -0.95);
  addSash(hips, 0.245, 0.05, -0.02, 0.38, 0.105, clothAccent, 2.3, 0.12, 0.95);
  addSash(hips, 0.02, 0.06, -0.2, 0.52, 0.15, clothAccent, 3.6, 0.32, 0.04, 0.55);

  // ---------------- arms ----------------
  for (const key of ['L', 'R']) {
    const { shoulder, elbow, wrist, side } = arms[key];
    shoulder.rotation.z = side * -0.1;
    shoulder.add(mesh(SPH(0.078, 12, 10), leather, 0, 0, 0));
    shoulder.add(mesh(G(0.072, 0.3, 4, 12), cloth, 0, -0.15, 0));
    shoulder.add(mesh(TOR(0.074, 0.014, 14, 6), clothAccent, 0, -0.07, 0, PI / 2, 0, 0));
    shoulder.add(mesh(TOR(0.074, 0.014, 14, 6), clothAccent, 0, -0.14, 0, PI / 2, 0, 0));
    shoulder.add(mesh(TOR(0.068, 0.012, 14, 6), trim, 0, -0.22, 0, PI / 2, 0, 0));
    shoulder.add(mesh(BOX(0.05, 0.15, 0.115), armorDark, side * 0.048, -0.175, 0.0, 0, 0, side * -0.05));
    shoulder.add(mesh(BOX(0.056, 0.02, 0.12), trim, side * 0.05, -0.108, 0.0, 0, 0, side * -0.05));
    elbow.add(mesh(SPH(0.066, 12, 10), leather, 0, 0, 0));
    elbow.add(mesh(G(0.055, 0.28, 4, 12), cloth, 0, -0.145, 0));
    elbow.add(mesh(CYL(0.074, 0.06, 0.2, 12), armor, 0, -0.155, 0.005));
    elbow.add(mesh(BOX(0.038, 0.17, 0.06), armorDark, side * 0.062, -0.155, 0.01));
    elbow.add(mesh(BOX(0.09, 0.14, 0.026), armor, 0, -0.16, 0.056));
    elbow.add(mesh(BOX(0.1, 0.014, 0.03), trim, 0, -0.105, 0.06));
    elbow.add(mesh(TOR(0.071, 0.014, 14, 6), trim, 0, -0.065, 0, PI / 2, 0, 0));
    elbow.add(mesh(TOR(0.062, 0.013, 14, 6), trim, 0, -0.25, 0.003, PI / 2, 0, 0));
    elbow.add(mesh(CONE(0.03, 0.09, 8), trim, 0, -0.01, -0.07, -1.05, 0, 0));
    wrist.add(mesh(CYL(0.052, 0.056, 0.06, 10), clothAccent, 0, 0.015, 0));
    wrist.add(mesh(SPH(0.078, 14, 10), leather, 0, -0.035, 0.005, 0, 0, 0, 1.0, 1.05, 1.08));
    wrist.add(mesh(BOX(0.098, 0.04, 0.095), armor, 0, -0.075, 0.02));
    for (let i = -1; i <= 1; i++) wrist.add(mesh(BOX(0.026, 0.03, 0.03), armorDark, i * 0.032, -0.086, 0.072));
    wrist.add(mesh(BOX(0.07, 0.014, 0.018), glowMat, 0, -0.055, 0.093));
  }

  // ---------------- legs ----------------
  for (const key of ['L', 'R']) {
    const { thigh, knee, foot, side } = legs[key];
    thigh.add(mesh(SPH(0.1, 12, 10), cloth, 0, 0, 0));
    thigh.add(mesh(G(0.095, 0.44, 4, 12), cloth, 0, -0.22, 0, 0, 0, 0, 1, 1, 1.02));
    thigh.add(mesh(TOR(0.096, 0.017, 16, 6), clothAccent, 0, -0.16, 0, PI / 2, 0, 0));
    thigh.add(mesh(TOR(0.094, 0.014, 16, 6), leather, 0, -0.3, 0, PI / 2, 0, 0));
    thigh.add(mesh(BOX(0.046, 0.25, 0.15), armor, side * 0.094, -0.2, 0.012, 0, 0, side * 0.06));
    thigh.add(mesh(BOX(0.052, 0.022, 0.156), trim, side * 0.099, -0.105, 0.012, 0, 0, side * 0.06));
    thigh.add(mesh(BOX(0.05, 0.17, 0.11), armorDark, 0, -0.2, 0.072, 0.04, 0, 0));
    knee.add(mesh(SPH(0.084, 12, 10), leather, 0, 0, 0));
    knee.add(mesh(SPH(0.088, 14, 10), armor, 0, 0.005, 0.055, 0, 0, 0, 0.95, 1.14, 0.86));
    knee.add(mesh(CONE(0.024, 0.075, 8), trim, 0, 0.05, 0.128, 0.6, 0, 0));
    knee.add(mesh(G(0.072, 0.44, 4, 12), cloth, 0, -0.22, 0));
    knee.add(mesh(CYL(0.088, 0.068, 0.32, 12), armor, 0, -0.235, 0.028, 0, 0, 0, 0.95, 1, 0.9));
    knee.add(mesh(BOX(0.056, 0.3, 0.036), armorDark, 0, -0.235, 0.076, 0.04, 0, 0));
    knee.add(mesh(BOX(0.02, 0.27, 0.03), trim, 0, -0.235, 0.092, 0.04, 0, 0));
    knee.add(mesh(CYL(0.092, 0.092, 0.026, 12), trim, 0, -0.085, 0.025, 0, 0, 0, 0.95, 1, 0.92));
    knee.add(mesh(CYL(0.07, 0.07, 0.022, 12), trim, 0, -0.385, 0.024, 0, 0, 0, 0.95, 1, 0.92));
    knee.add(mesh(CYL(0.077, 0.077, 0.024, 12), leather, 0, -0.17, 0.0, 0, 0, 0, 0.95, 1, 0.96));
    knee.add(mesh(BOX(0.08, 0.2, 0.036), armorDark, 0, -0.245, -0.062, -0.05, 0, 0));
    foot.add(mesh(CYL(0.058, 0.066, 0.08, 10), clothAccent, 0, 0.02, 0));
    foot.add(mesh(BOX(0.125, 0.09, 0.27), leather, 0, 0.005, 0.065));
    foot.add(mesh(BOX(0.13, 0.072, 0.095), armor, 0, 0.0, 0.165, 0.08, 0, 0));
    foot.add(mesh(BOX(0.138, 0.032, 0.29), armorDark, 0, -0.048, 0.065));
    foot.add(mesh(BOX(0.14, 0.03, 0.06), trim, 0, -0.005, -0.055));
    foot.add(mesh(BOX(0.132, 0.022, 0.04), glowMat, 0, 0.035, 0.045));
    foot.add(mesh(BOX(0.07, 0.02, 0.03), trim, 0, 0.05, 0.1, 0.05, 0, 0));
  }

  mergeParts(body);
  return { body, rig, flashMats, glowMat, glowMats, kind: 'ninja' };
}

// =====================================================================
// RONIN-9 — combat android
// =====================================================================
function buildRobot(T) {
  const body = new THREE.Group();
  const rig = makeRig(body);
  const flashMats = [];
  const glowMats = [];
  const RIM = 0xff6420;
  const M = (opts, flash = true, rimK = 1, rimPow = 2.4) => {
    const physical = opts.clearcoat !== undefined || opts.sheen !== undefined;
    const m = physical ? new THREE.MeshPhysicalMaterial(opts) : new THREE.MeshStandardMaterial(opts);
    m.userData.fighter = true;
    if (flash && !(opts.emissiveIntensity > 0.2)) {
      flashMats.push({ mat: m, e: m.emissive.clone(), i: m.emissiveIntensity });
      addRim(m, RIM, rimK, rimPow);
    }
    return m;
  };
  const glow = (color, base, speed = 4, amp = 0.2) => {
    const m = new THREE.MeshStandardMaterial({ color: 0x1a0802, emissive: new THREE.Color(color), emissiveIntensity: base, roughness: 0.3, metalness: 0.2 });
    m.userData.fighter = true;
    glowMats.push({ mat: m, base, speed, amp });
    return m;
  };
  // painted / oiled android plating: panel seams, bolts and vents in a tinted PBR set
  const PL = T.plating, L = T.leather;
  const nScale = (k) => new THREE.Vector2(k, k);
  const steel = M({ color: 0x637086, map: PL.map, normalMap: PL.normalMap, normalScale: nScale(0.8), roughnessMap: PL.orm, metalnessMap: PL.orm, roughness: 0.52, metalness: 1.0, envMapIntensity: 1.2, clearcoat: 0.55, clearcoatRoughness: 0.2 }, true, 0.36, 2.9);
  const steelDark = M({ color: 0x2a303d, map: PL.map, normalMap: PL.normalMap, normalScale: nScale(0.9), roughnessMap: PL.orm, metalnessMap: PL.orm, roughness: 0.6, metalness: 1.0, envMapIntensity: 1.0, clearcoat: 0.42, clearcoatRoughness: 0.26 }, true, 0.72, 2.5);
  const steelLight = M({ color: 0xaab7ca, map: PL.map, normalMap: PL.normalMap, normalScale: nScale(0.65), roughnessMap: PL.orm, metalnessMap: PL.orm, roughness: 0.4, metalness: 1.0, envMapIntensity: 1.35, clearcoat: 0.5, clearcoatRoughness: 0.14 }, true, 0.22, 3.2);
  const rubber = M({ color: 0x1a1c22, map: L.map, normalMap: L.normalMap, normalScale: nScale(0.9), roughnessMap: L.orm, roughness: 0.96, metalness: 0.1, envMapIntensity: 0.4 }, true, 1.05, 2.2);
  const red = M({ color: 0xb62a2f, map: PL.map, normalMap: PL.normalMap, normalScale: nScale(0.6), roughnessMap: PL.orm, metalnessMap: PL.orm, roughness: 0.44, metalness: 1.0, envMapIntensity: 1.05, clearcoat: 0.85, clearcoatRoughness: 0.12 }, true, 0.5, 2.6);
  const brass = M({ color: 0xc79e5c, map: PL.map, normalMap: PL.normalMap, normalScale: nScale(0.45), roughnessMap: PL.orm, metalnessMap: PL.orm, roughness: 0.4, metalness: 1.0, envMapIntensity: 1.35, clearcoat: 0.4, clearcoatRoughness: 0.18 }, true, 0.25, 3.0);
  const ember = glow(0xff5a1c, 2.8, 5.0, 0.22);
  const hot = glow(0xffb03a, 3.4, 3.6, 0.16);
  const plasma = glow(0xffd890, 4.0, 6.4, 0.3);
  const { hips, torso, head, arms, legs } = rig;

  // ---------------- pelvis ----------------
  hips.add(mesh(BOX(0.36, 0.2, 0.26), steelDark, 0, 0.02, 0));
  hips.add(mesh(BOX(0.16, 0.23, 0.08), steel, 0, 0.0, 0.15, 0.08, 0, 0));
  hips.add(mesh(BOX(0.19, 0.05, 0.07), brass, 0, 0.115, 0.145, 0.1, 0, 0));
  hips.add(mesh(BOX(0.11, 0.05, 0.03), ember, 0, 0.035, 0.196));
  hips.add(mesh(BOX(0.26, 0.15, 0.06), steel, 0, 0.02, -0.13));
  hips.add(mesh(BOX(0.13, 0.035, 0.03), ember, 0, 0.065, -0.168));
  hips.add(mesh(CYL(0.075, 0.075, 0.42, 12), rubber, 0, 0.12, 0, 0, 0, PI / 2));
  for (const side of [-1, 1]) {
    hips.add(mesh(BOX(0.14, 0.26, 0.22), steel, side * 0.215, -0.1, 0, 0.08, 0, side * 0.14));
    hips.add(mesh(BOX(0.15, 0.055, 0.235), red, side * 0.222, -0.215, 0, 0.08, 0, side * 0.14));
    hips.add(mesh(BOX(0.11, 0.09, 0.205), steelDark, side * 0.222, 0.015, 0, 0, 0, side * 0.14));
    hips.add(mesh(CYL(0.052, 0.052, 0.075, 12), steelDark, side * 0.2, 0.04, 0.075, 0, 0, PI / 2));
    hips.add(mesh(CYL(0.032, 0.032, 0.085, 10), brass, side * 0.2, 0.04, 0.075, 0, 0, PI / 2));
    hips.add(mesh(SPH(0.024, 8, 6), ember, side * 0.236, 0.04, 0.075));
  }

  // ---------------- torso ----------------
  torso.add(mesh(CYL(0.17, 0.2, 0.3, 8), rubber, 0, 0.11, 0, 0, PI / 8, 0, 1, 1, 0.8));
  for (let i = 0; i < 3; i++) torso.add(mesh(TOR(0.175, 0.026, 18, 6), i === 1 ? red : steelDark, 0, 0.045 + i * 0.075, 0, PI / 2, 0, 0, 1, 1, 0.82));
  // spine column with vertebra rings
  torso.add(mesh(CYL(0.036, 0.036, 0.27, 8), steelLight, 0, 0.12, -0.14));
  for (let i = 0; i < 4; i++) torso.add(mesh(TOR(0.042, 0.014, 10, 5), steelDark, 0, 0.03 + i * 0.06, -0.14, PI / 2, 0, 0));
  for (const side of [-1, 1]) {
    torso.add(mesh(CYL(0.018, 0.018, 0.24, 8), steelLight, side * 0.19, 0.12, 0.02));
    for (let i = 0; i < 3; i++) torso.add(mesh(BOX(0.035, 0.045, 0.17), steelDark, side * 0.186, 0.06 + i * 0.06, 0.0, 0, 0, side * 0.12));
  }
  // chest block + layered plates
  torso.add(mesh(SPH(0.26, 18, 14), steel, 0, 0.42, 0.0, 0, 0, 0, 1.08, 0.86, 0.76));
  torso.add(mesh(BOX(0.36, 0.28, 0.12), steelDark, 0, 0.43, 0.115));
  torso.add(mesh(BOX(0.4, 0.07, 0.14), red, 0, 0.57, 0.1, -0.12, 0, 0));
  torso.add(mesh(BOX(0.075, 0.29, 0.145), brass, 0, 0.42, 0.108));
  for (const side of [-1, 1]) {
    torso.add(mesh(BOX(0.15, 0.1, 0.07), steel, side * 0.125, 0.542, 0.13, -0.25, 0, side * -0.12));
    torso.add(mesh(BOX(0.13, 0.035, 0.075), red, side * 0.125, 0.59, 0.137, -0.25, 0, side * -0.12));
    torso.add(mesh(BOX(0.12, 0.06, 0.05), steel, side * 0.142, 0.365, 0.135, 0.18, 0, side * 0.1));
    torso.add(mesh(BOX(0.045, 0.2, 0.05), brass, side * 0.208, 0.44, 0.088, 0, side * 0.45, 0));
    // reactor guard bars
    torso.add(mesh(BOX(0.04, 0.22, 0.032), steel, side * 0.142, 0.43, 0.17, 0, 0, side * 0.42));
    torso.add(mesh(SPH(0.02, 8, 6), steelLight, side * 0.168, 0.505, 0.172));
    torso.add(mesh(SPH(0.02, 8, 6), steelLight, side * 0.168, 0.355, 0.172));
  }
  // collar ring
  torso.add(mesh(CYL(0.14, 0.19, 0.09, 14, true), steelDark, 0, 0.632, 0.0, 0, 0, 0, 1.05, 1, 0.86));
  torso.add(mesh(TOR(0.146, 0.02, 18, 6), brass, 0, 0.676, 0.0, PI / 2, 0, 0, 1.05, 1, 0.86));
  // reactor core: housing, hot disc, pulsing plasma centre, ember ring, bolts
  torso.add(mesh(CYL(0.1, 0.108, 0.055, 20), steelDark, 0, 0.43, 0.185, PI / 2, 0, 0));
  torso.add(mesh(CYL(0.072, 0.072, 0.06, 20), hot, 0, 0.43, 0.192, PI / 2, 0, 0));
  torso.add(mesh(CYL(0.038, 0.038, 0.066, 16), plasma, 0, 0.43, 0.196, PI / 2, 0, 0));
  torso.add(mesh(TOR(0.082, 0.017, 20, 8), ember, 0, 0.43, 0.2, 0, 0, 0));
  for (let i = 0; i < 6; i++) { const a = i * PI / 3 + PI / 6; torso.add(mesh(CYL(0.011, 0.011, 0.045, 6), brass, Math.cos(a) * 0.103, 0.43 + Math.sin(a) * 0.103, 0.196, PI / 2, 0, 0)); }
  // shoulder thruster pods + back reactor pack
  for (const side of [-1, 1]) {
    torso.add(mesh(BOX(0.12, 0.06, 0.16), steelDark, side * 0.17, 0.64, -0.05));
    const pod = group(torso, side * 0.2, 0.575, -0.155); pod.rotation.set(0.35, 0, side * 0.2);
    pod.add(mesh(CYL(0.062, 0.07, 0.2, 12), steelDark, 0, 0.0, 0));
    pod.add(mesh(CYL(0.052, 0.052, 0.04, 12), brass, 0, 0.11, 0));
    pod.add(mesh(CYL(0.038, 0.038, 0.046, 12), ember, 0, 0.116, 0));
    pod.add(mesh(TOR(0.06, 0.013, 14, 6), steelLight, 0, -0.03, 0, PI / 2, 0, 0));
  }
  const vent = group(torso, 0, 0.36, -0.185);
  vent.add(mesh(BOX(0.3, 0.32, 0.1), steelDark, 0, 0.06, 0));
  for (let i = 0; i < 3; i++) vent.add(mesh(BOX(0.22, 0.032, 0.04), ember, 0, 0.14 - i * 0.07, -0.06));
  vent.add(mesh(BOX(0.32, 0.04, 0.11), red, 0, -0.075, 0));
  for (const side of [-1, 1]) {
    vent.add(mesh(CYL(0.05, 0.065, 0.2, 10), steel, side * 0.15, 0.14, -0.05, 0.25, 0, side * 0.18));
    vent.add(mesh(CYL(0.044, 0.044, 0.03, 10), brass, side * 0.132, 0.247, -0.074, 0.25, 0, side * 0.18));
  }
  // bulky pauldrons with layered cap, stripe, bolts and shoulder spike
  for (const side of [-1, 1]) {
    const p = group(torso, side * 0.36, 0.605, 0);
    p.add(mesh(new THREE.IcosahedronGeometry(0.185, 1), steel, 0, 0, 0, 0, 0, 0, 1.12, 0.78, 1.08));
    p.add(mesh(BOX(0.21, 0.055, 0.24), red, side * 0.035, 0.095, 0, 0, 0, side * -0.25));
    p.add(mesh(BOX(0.2, 0.075, 0.21), steelDark, side * 0.062, -0.045, 0, 0, 0, side * -0.34));
    p.add(mesh(BOX(0.1, 0.03, 0.19), steelLight, side * -0.055, 0.135, 0, 0, 0, side * -0.18));
    p.add(mesh(CYL(0.07, 0.07, 0.05, 12), steelDark, side * 0.05, -0.09, 0.0));
    p.add(mesh(CYL(0.035, 0.035, 0.065, 10), brass, side * 0.05, -0.09, 0.0));
    for (let i = 0; i < 3; i++) p.add(mesh(SPH(0.019, 8, 6), steelLight, side * 0.108, 0.02, -0.09 + i * 0.085));
    p.add(mesh(CONE(0.032, 0.11, 8), steelLight, side * 0.13, 0.12, 0.02, 0, 0, side * -0.78));
    p.add(mesh(TOR(0.055, 0.014, 12, 6), brass, side * -0.105, 0.035, 0.02, 0.2, PI / 2, 0.3));
    // under-shoulder servo block
    p.add(mesh(BOX(0.13, 0.07, 0.14), steel, 0, -0.12, 0));
  }

  // ---------------- head ----------------
  head.add(mesh(CYL(0.065, 0.08, 0.13, 10), rubber, 0, -0.03, 0));
  for (const side of [-1, 1]) head.add(mesh(CYL(0.016, 0.016, 0.125, 8), steelLight, side * 0.086, 0.04, -0.02, 0.2, 0, side * 0.25));
  head.add(mesh(TOR(0.08, 0.025, 16, 8), steelDark, 0, 0.03, 0, PI / 2, 0, 0));
  head.add(mesh(new THREE.IcosahedronGeometry(0.155, 1), steel, 0, 0.15, -0.005, 0, 0, 0, 0.96, 1.08, 1.02));
  // visor: dark housing, hot bar, twin plasma eyes, ember nose sensor
  head.add(mesh(BOX(0.2, 0.06, 0.08), rubber, 0, 0.165, 0.125, 0.02, 0, 0));
  head.add(mesh(BOX(0.158, 0.04, 0.05), hot, 0, 0.165, 0.156, 0.02, 0, 0));
  for (const side of [-1, 1]) {
    head.add(mesh(BOX(0.042, 0.026, 0.03), plasma, side * 0.046, 0.167, 0.178, 0.02, 0, side * 0.14));
    head.add(mesh(BOX(0.048, 0.032, 0.036), rubber, side * 0.078, 0.167, 0.17, 0, 0, side * 0.2));
  }
  head.add(mesh(BOX(0.062, 0.024, 0.022), ember, 0, 0.166, 0.192, 0.02, 0, 0));
  // V-shaped brow armor + gem
  for (const side of [-1, 1]) {
    head.add(mesh(BOX(0.115, 0.032, 0.05), steelLight, side * 0.06, 0.207, 0.14, 0.1, 0, side * -0.32));
    head.add(mesh(BOX(0.1, 0.027, 0.062), steelDark, side * 0.066, 0.228, 0.112, 0.3, 0, side * -0.3));
  }
  head.add(mesh(OCT(0.032), ember, 0, 0.203, 0.168, 0, 0, 0, 1, 1.3, 0.5));
  // crown plate, crest fin, fin stripe, antenna
  head.add(mesh(BOX(0.225, 0.04, 0.1), steelDark, 0, 0.245, 0.09, 0.3, 0, 0));
  head.add(mesh(BOX(0.04, 0.115, 0.25), red, 0, 0.295, -0.015, -0.12, 0, 0));
  head.add(mesh(BOX(0.024, 0.08, 0.17), steelLight, 0, 0.332, -0.03, -0.12, 0, 0));
  head.add(mesh(BOX(0.02, 0.2, 0.03), steelLight, 0.135, 0.33, -0.07, -0.25, 0, -0.2));
  head.add(mesh(SPH(0.027, 8, 6), ember, 0.17, 0.426, -0.1));
  // jaw guard, grille and cheek plates
  head.add(mesh(BOX(0.14, 0.08, 0.12), steelDark, 0, 0.07, 0.085, 0.12, 0, 0));
  for (const side of [-1, 1]) head.add(mesh(BOX(0.044, 0.036, 0.02), ember, side * 0.034, 0.074, 0.15, 0.12, 0, 0));
  head.add(mesh(BOX(0.03, 0.042, 0.026), steel, 0, 0.074, 0.148, 0.12, 0, 0));
  for (const side of [-1, 1]) head.add(mesh(BOX(0.035, 0.1, 0.11), steel, side * 0.118, 0.108, 0.045, 0, side * 0.25, side * 0.1));
  // ear discs with brass ring, ember core and axle
  for (const side of [-1, 1]) {
    head.add(mesh(CYL(0.052, 0.052, 0.055, 12), steelDark, side * 0.148, 0.16, 0, 0, 0, PI / 2));
    head.add(mesh(TOR(0.046, 0.013, 14, 6), brass, side * 0.174, 0.16, 0, 0, PI / 2, 0));
    head.add(mesh(CYL(0.03, 0.03, 0.062, 12), ember, side * 0.153, 0.16, 0, 0, 0, PI / 2));
    head.add(mesh(CYL(0.014, 0.014, 0.07, 8), steelLight, side * 0.153, 0.16, 0, 0, 0, PI / 2));
  }
  // back-of-head exhaust stacks with glowing tips
  for (const side of [-1, 1]) {
    head.add(mesh(CYL(0.022, 0.028, 0.14, 8), steelDark, side * 0.075, 0.19, -0.15, 0.5, 0, 0));
    head.add(mesh(CYL(0.017, 0.017, 0.02, 8), ember, side * 0.075, 0.252, -0.187, 0.5, 0, 0));
  }

  // ---------------- arms ----------------
  for (const key of ['L', 'R']) {
    const { shoulder, elbow, wrist, side } = arms[key];
    shoulder.rotation.z = side * -0.12;
    shoulder.add(mesh(SPH(0.088, 12, 10), rubber, 0, 0, 0));
    shoulder.add(mesh(BOX(0.135, 0.25, 0.145), steel, 0, -0.155, 0));
    shoulder.add(mesh(BOX(0.1, 0.1, 0.03), red, 0, -0.17, 0.075));
    shoulder.add(mesh(BOX(0.11, 0.07, 0.03), steelDark, 0, -0.06, 0.078));
    shoulder.add(mesh(BOX(0.03, 0.16, 0.06), steelLight, side * 0.073, -0.17, 0.0));
    shoulder.add(mesh(CYL(0.024, 0.024, 0.2, 8), steelLight, 0.06 * side, -0.16, -0.055));
    shoulder.add(mesh(CYL(0.03, 0.03, 0.07, 8), brass, 0.06 * side, -0.06, -0.055));
    shoulder.add(mesh(CYL(0.03, 0.03, 0.06, 8), brass, 0.06 * side, -0.26, -0.055));
    // elbow
    elbow.add(mesh(CYL(0.08, 0.08, 0.165, 12), rubber, 0, 0, 0, 0, 0, PI / 2));
    elbow.add(mesh(CYL(0.04, 0.04, 0.18, 8), steelLight, 0, 0, 0, 0, 0, PI / 2));
    elbow.add(mesh(CYL(0.052, 0.052, 0.03, 10), brass, side * 0.092, 0, 0, 0, 0, PI / 2));
    elbow.add(mesh(G(0.06, 0.28, 4, 10), rubber, 0, -0.14, 0));
    // heavy gauntlet: layered plates, vent slits, piston, knuckle studs
    elbow.add(mesh(BOX(0.165, 0.25, 0.175), steel, 0, -0.185, 0.008));
    elbow.add(mesh(BOX(0.175, 0.055, 0.19), red, 0, -0.09, 0.006));
    elbow.add(mesh(BOX(0.14, 0.07, 0.185), steelDark, 0, -0.14, 0.008));
    elbow.add(mesh(BOX(0.02, 0.16, 0.05), hot, side * 0.088, -0.2, 0.03));
    elbow.add(mesh(BOX(0.14, 0.05, 0.19), steelDark, 0, -0.305, 0.006));
    elbow.add(mesh(BOX(0.125, 0.1, 0.03), steel, 0, -0.2, 0.1));
    for (let i = -1; i <= 1; i++) elbow.add(mesh(BOX(0.026, 0.06, 0.03), steelDark, i * 0.04, -0.27, 0.1));
    elbow.add(mesh(CYL(0.02, 0.02, 0.16, 8), brass, side * -0.072, -0.19, -0.07));
    elbow.add(mesh(TOR(0.04, 0.012, 10, 5), steelLight, side * 0.0, -0.05, -0.06, 0, 0, 0));
    // hand + palm plasma emitter
    wrist.add(mesh(BOX(0.155, 0.15, 0.17), steelDark, 0, -0.035, 0.012));
    wrist.add(mesh(BOX(0.165, 0.07, 0.185), steel, 0, -0.095, 0.012));
    for (let i = -1; i <= 1; i++) wrist.add(mesh(BOX(0.04, 0.055, 0.04), brass, i * 0.052, -0.11, 0.108));
    wrist.add(mesh(BOX(0.045, 0.05, 0.04), brass, side * 0.085, -0.06, 0.06));
    wrist.add(mesh(BOX(0.12, 0.024, 0.025), ember, 0, -0.035, 0.102));
    wrist.add(mesh(CYL(0.036, 0.036, 0.022, 12), plasma, 0, -0.092, 0.102, PI / 2, 0, 0));
    wrist.add(mesh(TOR(0.04, 0.011, 12, 6), brass, 0, -0.092, 0.098, 0, 0, 0));
  }

  // ---------------- legs ----------------
  for (const key of ['L', 'R']) {
    const { thigh, knee, foot, side } = legs[key];
    thigh.add(mesh(CYL(0.1, 0.1, 0.19, 12), rubber, 0, 0, 0, 0, 0, PI / 2));
    thigh.add(mesh(BOX(0.17, 0.4, 0.19), steel, 0, -0.22, 0));
    thigh.add(mesh(BOX(0.13, 0.24, 0.05), steelDark, 0, -0.22, 0.1));
    thigh.add(mesh(BOX(0.045, 0.22, 0.055), red, side * 0.085, -0.22, 0.02));
    thigh.add(mesh(BOX(0.15, 0.05, 0.2), steelDark, 0, -0.37, 0));
    thigh.add(mesh(CYL(0.026, 0.026, 0.3, 8), steelLight, 0, -0.22, -0.095));
    thigh.add(mesh(CYL(0.04, 0.04, 0.07, 8), brass, 0, -0.09, -0.095));
    // hydraulic piston at the back of the thigh
    thigh.add(mesh(CYL(0.032, 0.032, 0.2, 8), brass, side * 0.06, -0.2, -0.108));
    thigh.add(mesh(CYL(0.016, 0.016, 0.18, 8), steelLight, side * 0.06, -0.35, -0.108));
    // knee
    knee.add(mesh(CYL(0.088, 0.088, 0.185, 12), rubber, 0, 0, 0, 0, 0, PI / 2));
    knee.add(mesh(BOX(0.165, 0.15, 0.1), red, 0, 0.005, 0.075, 0.18, 0, 0));
    knee.add(mesh(BOX(0.12, 0.07, 0.04), steel, 0, 0.012, 0.126, 0.18, 0, 0));
    knee.add(mesh(CYL(0.052, 0.052, 0.025, 10), brass, side * 0.1, 0, 0, 0, 0, PI / 2));
    knee.add(mesh(CYL(0.026, 0.026, 0.03, 10), ember, side * 0.1, 0, 0, 0, 0, PI / 2));
    knee.add(mesh(G(0.07, 0.44, 4, 10), rubber, 0, -0.22, 0));
    knee.add(mesh(BOX(0.16, 0.34, 0.18), steel, 0, -0.24, 0.01));
    knee.add(mesh(BOX(0.145, 0.1, 0.05), steelDark, 0, -0.12, 0.1));
    knee.add(mesh(BOX(0.05, 0.2, 0.03), hot, side * 0.03, -0.245, 0.105));
    knee.add(mesh(BOX(0.13, 0.08, 0.05), red, 0, -0.33, 0.1));
    knee.add(mesh(BOX(0.175, 0.05, 0.2), brass, 0, -0.395, 0.012));
    knee.add(mesh(BOX(0.12, 0.2, 0.04), steelDark, 0, -0.25, -0.085));
    for (const s2 of [-1, 1]) {
      knee.add(mesh(CYL(0.02, 0.02, 0.24, 8), steelLight, s2 * 0.088, -0.24, -0.03));
      knee.add(mesh(CYL(0.03, 0.03, 0.06, 8), brass, s2 * 0.088, -0.14, -0.03));
    }
    // foot with treads and heel thruster
    foot.add(mesh(CYL(0.074, 0.074, 0.17, 10), rubber, 0, 0.02, 0, 0, 0, PI / 2));
    foot.add(mesh(BOX(0.17, 0.1, 0.31), steelDark, 0, 0.005, 0.075));
    foot.add(mesh(BOX(0.175, 0.075, 0.12), steel, 0, 0.0, 0.18, 0.08, 0, 0));
    foot.add(mesh(BOX(0.14, 0.03, 0.03), brass, 0, 0.032, 0.226, 0.4, 0, 0));
    foot.add(mesh(BOX(0.185, 0.036, 0.33), rubber, 0, -0.045, 0.075));
    for (let i = 0; i < 3; i++) foot.add(mesh(BOX(0.195, 0.022, 0.04), rubber, 0, -0.064, 0.005 + i * 0.1));
    foot.add(mesh(BOX(0.13, 0.022, 0.03), ember, 0, 0.035, 0.06));
    foot.add(mesh(CYL(0.046, 0.056, 0.07, 10), steelDark, 0, 0.012, -0.105, PI / 2 - 0.3, 0, 0));
    foot.add(mesh(CYL(0.032, 0.032, 0.032, 10), ember, 0, 0.006, -0.142, PI / 2 - 0.3, 0, 0));
  }

  mergeParts(body);
  return { body, rig, flashMats, glowMat: ember, glowMats, kind: 'robot' };
}

// =====================================================================
// Palettes
// =====================================================================
const PALETTES = {
  // KAZE — charcoal shinobi with blood-red wraps and a crimson rim
  kaze: {
    cloth: 0x212531, accent: 0x9c1f2e, armor: 0xa82434, armorDark: 0x2e3340, trim: 0xd8b272,
    leather: 0x36231d, glow: 0xff3548, rim: 0xff4a38,
  },
  // ONI — azure oni-samurai: night-blue slate and steel, rimmed in cold cyan
  oni: {
    cloth: 0x46506c, accent: 0x274ea6, armor: 0x3560bc, armorDark: 0x24304c, trim: 0xdce6f6,
    leather: 0x2a3142, glow: 0x52dcff, rim: 0x3a9cff, variant: 'oni',
  },
};

export function createFighterModel(kind, textures) {
  if (kind === 'robot') return buildRobot(textures);
  return buildNinja(textures, PALETTES[kind] || PALETTES.kaze);
}
