// =====================================================================
// Shadow Clash — fighter models (procedural humanoid rigs)
// =====================================================================
import * as THREE from 'three';

const G = (r, l, cs = 5, rs = 12) => new THREE.CapsuleGeometry(r, l, cs, rs);
const SPH = (r, w = 16, h = 12) => new THREE.SphereGeometry(r, w, h);
const BOX = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const CYL = (rt, rb, h, s = 12, open = false) => new THREE.CylinderGeometry(rt, rb, h, s, 1, open);
const TOR = (r, t, s = 20, ts = 8) => new THREE.TorusGeometry(r, t, ts, s);

function mesh(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz); m.scale.set(sx, sy, sz);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function group(parent, x = 0, y = 0, z = 0) { const g = new THREE.Group(); g.position.set(x, y, z); parent.add(g); return g; }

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
          totalEmissiveRadiance += uRimColor * ( rimF * 0.75 + rimF * rimF * 0.95 ) * uRimStrength; }`);
  };
  mat.customProgramCacheKey = () => 'sc-rim';
  return mat;
}

function buildNinja(T, P) {
  const body = new THREE.Group();
  const rig = makeRig(body);
  const flashMats = [];
  const rimC = P.rim;
  // physical materials whenever a PBR lobe is requested (clearcoat lacquer on plates,
  // sheen on woven cloth); plain MeshStandardMaterial otherwise keeps L2 shaders lean
  const M = (opts, flash = true, rimK = 1, rimPow = 2.3) => {
    const physical = opts.clearcoat !== undefined || opts.sheen !== undefined;
    const m = physical ? new THREE.MeshPhysicalMaterial(opts) : new THREE.MeshStandardMaterial(opts);
    if (flash && !(opts.emissiveIntensity > 0.2)) {
      flashMats.push({ mat: m, e: m.emissive.clone(), i: m.emissiveIntensity });
      addRim(m, rimC, rimK, rimPow);
    }
    return m;
  };
  const cloth = M({ color: P.cloth, roughness: 0.86, metalness: 0.04, bumpMap: T.clothBump, bumpScale: 0.025, envMapIntensity: 0.35, sheen: 0.75, sheenRoughness: 0.72, sheenColor: new THREE.Color(0.55, 0.6, 0.78) }, true, 0.92, 2.3);
  const clothAccent = M({ color: P.accent, roughness: 0.8, metalness: 0.05, bumpMap: T.clothBump, bumpScale: 0.02, envMapIntensity: 0.45, sheen: 0.9, sheenRoughness: 0.58, sheenColor: new THREE.Color(0.95, 0.62, 0.58) }, true, 0.82, 2.4);
  const armor = M({ color: P.armor, roughness: 0.34, metalness: 0.78, roughnessMap: T.metalRough, envMapIntensity: 1.0, clearcoat: 0.55, clearcoatRoughness: 0.24 }, true, 0.42, 2.8);
  const armorDark = M({ color: P.armorDark, roughness: 0.4, metalness: 0.7, roughnessMap: T.metalRough, envMapIntensity: 0.9, clearcoat: 0.45, clearcoatRoughness: 0.3 }, true, 0.6, 2.6);
  const trim = M({ color: P.trim, roughness: 0.28, metalness: 0.9, envMapIntensity: 1.2, clearcoat: 0.45, clearcoatRoughness: 0.14 }, true, 0.25, 3.0);
  const leather = M({ color: P.leather, roughness: 0.72, metalness: 0.12, bumpMap: T.clothBump, bumpScale: 0.03, clearcoat: 0.22, clearcoatRoughness: 0.48 }, true, 0.92, 2.4);
  const skin = M({ color: 0x2a1d19, roughness: 0.78, metalness: 0.05 }, true, 0.5, 2.6);
  const glowMat = M({ color: 0x1a0406, emissive: new THREE.Color(P.glow), emissiveIntensity: 3.4, roughness: 0.3, metalness: 0.2 }, false);

  const { hips, torso, head, arms, legs } = rig;

  // ---------------- hips / skirt ----------------
  hips.add(mesh(SPH(0.185), cloth, 0, -0.01, 0, 0, 0, 0, 1.14, 0.72, 0.88));
  const belt = mesh(CYL(0.2, 0.21, 0.085, 18), armor, 0, 0.085, 0, 0, 0, 0, 1.05, 1, 0.82); hips.add(belt);
  hips.add(mesh(BOX(0.1, 0.09, 0.035), trim, 0, 0.085, 0.165));
  hips.add(mesh(new THREE.OctahedronGeometry(0.035, 0), glowMat, 0, 0.085, 0.188, 0, 0, Math.PI / 4, 1, 1, 0.5));
  for (const side of [-1, 1]) {
    hips.add(mesh(BOX(0.11, 0.24, 0.17), armor, side * 0.195, -0.11, 0.0, 0.1, 0, side * 0.16));
    hips.add(mesh(BOX(0.12, 0.05, 0.18), trim, side * 0.205, -0.225, 0.0, 0.1, 0, side * 0.16));
    hips.add(mesh(CYL(0.022, 0.022, 0.09, 8), trim, side * 0.135, -0.03, 0.15, 0, 0, 0));
  }
  // front / back tabards with pointed tip
  const tab = new THREE.Shape(); tab.moveTo(-0.085, 0); tab.lineTo(0.085, 0); tab.lineTo(0.075, -0.3); tab.lineTo(0, -0.4); tab.lineTo(-0.075, -0.3); tab.closePath();
  const tabGeo = new THREE.ExtrudeGeometry(tab, { depth: 0.022, bevelEnabled: false });
  hips.add(mesh(tabGeo, clothAccent, 0, 0.02, 0.155, 0, 0, 0));
  hips.add(mesh(tabGeo, clothAccent, 0, 0.02, -0.177, 0, Math.PI, 0));
  hips.add(mesh(new THREE.OctahedronGeometry(0.045, 0), trim, 0, -0.17, 0.185, 0, 0, 0, 1, 1.25, 0.25));
  hips.add(mesh(new THREE.OctahedronGeometry(0.026, 0), glowMat, 0, -0.17, 0.196, 0, 0, 0, 1, 1.25, 0.25));

  // ---------------- torso ----------------
  torso.add(mesh(CYL(0.165, 0.185, 0.25, 14), cloth, 0, 0.13, 0, 0, 0, 0, 1, 1, 0.74));
  for (let i = 0; i < 3; i++) torso.add(mesh(TOR(0.176 - i * 0.004, 0.019, 18, 6), i === 1 ? clothAccent : leather, 0, 0.055 + i * 0.075, 0, Math.PI / 2, 0, 0, 1.02, 1, 0.76));
  torso.add(mesh(SPH(0.25), cloth, 0, 0.38, 0, 0, 0, 0, 1.02, 0.9, 0.72));
  torso.add(mesh(SPH(0.235), armor, 0, 0.415, 0.052, 0, 0, 0, 1.05, 0.78, 0.66));
  torso.add(mesh(BOX(0.05, 0.24, 0.05), armorDark, 0, 0.425, 0.185, 0.1, 0, 0));
  torso.add(mesh(new THREE.OctahedronGeometry(0.055, 0), trim, 0, 0.47, 0.196, 0, 0, 0, 1, 1.2, 0.35));
  torso.add(mesh(new THREE.OctahedronGeometry(0.03, 0), glowMat, 0, 0.47, 0.212, 0, 0, 0, 1, 1.2, 0.35));
  // collar
  torso.add(mesh(TOR(0.115, 0.042, 18, 8), clothAccent, 0, 0.645, 0.005, Math.PI / 2, 0, 0, 1.06, 1, 0.9));
  // scabbard on the back
  const sc = group(torso, 0.02, 0.35, -0.16); sc.rotation.set(0.15, 0, -0.98);
  sc.add(mesh(CYL(0.026, 0.033, 0.8, 8), armorDark, 0, -0.26, 0));
  sc.add(mesh(CYL(0.056, 0.056, 0.026, 12), trim, 0, 0.15, 0));
  sc.add(mesh(CYL(0.026, 0.026, 0.24, 8), clothAccent, 0, 0.285, 0));
  for (let i = 0; i < 4; i++) sc.add(mesh(TOR(0.027, 0.007, 10, 5), trim, 0, 0.2 + i * 0.055, 0, Math.PI / 2, 0, 0));
  sc.add(mesh(SPH(0.034, 10, 8), trim, 0, 0.42, 0));
  // pauldrons
  for (const side of [-1, 1]) {
    const dome = mesh(new THREE.SphereGeometry(0.175, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), armor, side * 0.305, 0.59, 0, 0, 0, side * 0.34, 1.06, 0.86, 1.04);
    torso.add(dome);
    torso.add(mesh(TOR(0.164, 0.017, 18, 6), trim, side * 0.325, 0.572, 0, Math.PI / 2, 0, side * 0.34, 1.04, 1, 1.02));
    torso.add(mesh(new THREE.SphereGeometry(0.13, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), armorDark, side * 0.345, 0.49, 0, 0, 0, side * 0.55, 1, 0.82, 1));
  }

  // ---------------- head ----------------
  head.add(mesh(CYL(0.06, 0.075, 0.14, 10), leather, 0, -0.03, 0));
  head.add(mesh(SPH(0.15, 20, 14), cloth, 0, 0.14, -0.01, 0, 0, 0, 0.98, 1.12, 1.05));
  // cowl / scarf wrap around neck and jaw
  head.add(mesh(TOR(0.115, 0.045, 18, 8), clothAccent, 0, 0.045, 0, Math.PI / 2, 0, 0, 1, 1, 0.95));
  // face mask
  head.add(mesh(SPH(0.132, 20, 14), armorDark, 0, 0.135, 0.048, 0, 0, 0, 0.84, 0.9, 0.82));
  head.add(mesh(BOX(0.15, 0.07, 0.11), armor, 0, 0.075, 0.075, 0.08, 0, 0));
  head.add(mesh(BOX(0.2, 0.028, 0.045), armor, 0, 0.2, 0.145));
  // glowing eyes in shadowed slit
  head.add(mesh(BOX(0.215, 0.055, 0.035), leather, 0, 0.155, 0.158, 0.03, 0, 0));
  for (const side of [-1, 1]) {
    head.add(mesh(BOX(0.052, 0.018, 0.02), glowMat, side * 0.052, 0.158, 0.182, 0, 0, side * 0.16));
  }
  // hood crest / topknot
  head.add(mesh(SPH(0.052, 12, 10), clothAccent, 0, 0.295, -0.045));
  head.add(mesh(CYL(0.022, 0.036, 0.2, 8), clothAccent, 0, 0.38, -0.095, -0.42, 0, 0));
  head.add(mesh(CYL(0.045, 0.055, 0.06, 10), trim, 0, 0.305, -0.045));
  // forehead band + trailing ribbons
  head.add(mesh(BOX(0.285, 0.032, 0.04), clothAccent, 0, 0.235, 0.11, -0.12, 0, 0));
  for (const [i, side] of [[0, -1], [1, 1]]) {
    const piv = group(head, side * 0.04, 0.23, -0.14);
    const geo = new THREE.PlaneGeometry(0.34, 0.05, 6, 1);
    const m = mesh(geo, clothAccent, 0, 0, -0.17, 0, Math.PI / 2, 0); m.castShadow = false;
    piv.add(m); piv.rotation.y = side * 0.12; piv.userData.baseY = side * 0.12; piv.userData.phase = i * 1.6;
    rig.headRibbons = rig.headRibbons || []; rig.headRibbons.push(piv);
  }

  // ---------------- scarf (profile-visible ribbons attached to torso) ----------------
  const scarf = [];
  [[0.92, 0.16, 0.05, 0.02, 0.0], [0.72, 0.125, -0.02, -0.09, 1.4]].forEach(([len, wid, zoff, yoff, phase], i) => {
    const piv = group(torso, 0.03 + i * 0.03, 0.63 + yoff, -0.11 + zoff);
    const m = mesh(new THREE.PlaneGeometry(len, wid, 8, 1), clothAccent, -len / 2, 0, 0, 0, Math.PI / 2, 0);
    m.castShadow = true; piv.add(m); piv.rotation.y = (i ? -0.12 : 0.1); piv.rotation.x = 0.3 + i * 0.18;
    scarf.push({ piv, phase, baseY: piv.rotation.y, baseX: piv.rotation.x });
  });
  rig.scarf = scarf;

  // ---------------- arms ----------------
  for (const key of ['L', 'R']) {
    const { shoulder, elbow, wrist, side } = arms[key];
    shoulder.rotation.z = side * -0.1; // wait: side -1 => +0.1 (inward), side 1 => -0.1
    shoulder.add(mesh(SPH(0.078, 12, 10), leather, 0, 0, 0));
    shoulder.add(mesh(G(0.072, 0.3, 4, 12), cloth, 0, -0.15, 0));
    shoulder.add(mesh(TOR(0.073, 0.014, 14, 6), clothAccent, 0, -0.12, 0, Math.PI / 2, 0, 0));
    elbow.add(mesh(SPH(0.066, 12, 10), leather, 0, 0, 0));
    elbow.add(mesh(G(0.055, 0.28, 4, 12), cloth, 0, -0.145, 0));
    elbow.add(mesh(CYL(0.076, 0.06, 0.2, 12), armor, 0, -0.155, 0.005));
    elbow.add(mesh(TOR(0.071, 0.014, 14, 6), trim, 0, -0.065, 0, Math.PI / 2, 0, 0));
    elbow.add(mesh(TOR(0.062, 0.013, 14, 6), trim, 0, -0.25, 0.003, Math.PI / 2, 0, 0));
    wrist.add(mesh(CYL(0.052, 0.056, 0.06, 10), clothAccent, 0, 0.015, 0));
    wrist.add(mesh(SPH(0.078, 14, 10), leather, 0, -0.035, 0.005, 0, 0, 0, 1.0, 1.05, 1.08));
    wrist.add(mesh(BOX(0.095, 0.04, 0.09), armor, 0, -0.075, 0.02));
    wrist.add(mesh(BOX(0.07, 0.014, 0.018), glowMat, 0, -0.055, 0.088, 0, 0, 0));
  }

  // ---------------- legs ----------------
  for (const key of ['L', 'R']) {
    const { thigh, knee, foot, side } = legs[key];
    thigh.add(mesh(SPH(0.1, 12, 10), cloth, 0, 0, 0));
    thigh.add(mesh(G(0.095, 0.44, 4, 12), cloth, 0, -0.22, 0, 0, 0, 0, 1, 1, 1.02));
    thigh.add(mesh(TOR(0.094, 0.017, 16, 6), clothAccent, 0, -0.2, 0, Math.PI / 2, 0, 0));
    knee.add(mesh(SPH(0.084, 12, 10), leather, 0, 0, 0));
    knee.add(mesh(SPH(0.086, 14, 10), armor, 0, 0.005, 0.055, 0, 0, 0, 0.95, 1.12, 0.85));
    knee.add(mesh(G(0.072, 0.44, 4, 12), cloth, 0, -0.22, 0));
    // shin guard
    knee.add(mesh(CYL(0.088, 0.068, 0.32, 12), armor, 0, -0.235, 0.028, 0, 0, 0, 0.95, 1, 0.9));
    knee.add(mesh(CYL(0.092, 0.092, 0.026, 12), trim, 0, -0.085, 0.025, 0, 0, 0, 0.95, 1, 0.92));
    knee.add(mesh(CYL(0.07, 0.07, 0.022, 12), trim, 0, -0.385, 0.024, 0, 0, 0, 0.95, 1, 0.92));
    foot.add(mesh(CYL(0.058, 0.066, 0.08, 10), clothAccent, 0, 0.02, 0));
    foot.add(mesh(BOX(0.125, 0.09, 0.27), leather, 0, 0.005, 0.065));
    foot.add(mesh(BOX(0.13, 0.072, 0.095), armor, 0, 0.0, 0.165, 0.08, 0, 0));
    foot.add(mesh(BOX(0.138, 0.032, 0.29), armorDark, 0, -0.048, 0.065));
    foot.add(mesh(BOX(0.132, 0.022, 0.04), glowMat, 0, 0.035, 0.045));
  }

  return { body, rig, flashMats, glowMat, kind: 'ninja' };
}

// =====================================================================
// RONIN-9 — combat android
// =====================================================================
function buildRobot(T) {
  const body = new THREE.Group();
  const rig = makeRig(body);
  const flashMats = [];
  const M = (opts, flash = true, rimK = 1, rimPow = 2.4) => {
    const physical = opts.clearcoat !== undefined || opts.sheen !== undefined;
    const m = physical ? new THREE.MeshPhysicalMaterial(opts) : new THREE.MeshStandardMaterial(opts);
    if (flash && !(opts.emissiveIntensity > 0.2)) {
      flashMats.push({ mat: m, e: m.emissive.clone(), i: m.emissiveIntensity });
      addRim(m, RIM, rimK, rimPow);
    }
    return m;
  };
  const RIM = 0xff6420;
  // painted / oiled android plating gets a clearcoat lobe over the brushed metal
  const steel = M({ color: 0x343c4a, roughness: 0.34, metalness: 0.93, roughnessMap: T.metalRough, envMapIntensity: 1.15, clearcoat: 0.62, clearcoatRoughness: 0.2 }, true, 0.36, 2.9);
  const steelDark = M({ color: 0x12151c, roughness: 0.42, metalness: 0.88, roughnessMap: T.metalRough, envMapIntensity: 0.95, clearcoat: 0.5, clearcoatRoughness: 0.26 }, true, 0.72, 2.5);
  const steelLight = M({ color: 0x6c7787, roughness: 0.25, metalness: 0.96, envMapIntensity: 1.25, clearcoat: 0.55, clearcoatRoughness: 0.14 }, true, 0.22, 3.2);
  const rubber = M({ color: 0x08090c, roughness: 0.86, metalness: 0.1, envMapIntensity: 0.3 }, true, 1.05, 2.2);
  const red = M({ color: 0x8a181b, roughness: 0.36, metalness: 0.6, envMapIntensity: 0.9, clearcoat: 0.85, clearcoatRoughness: 0.12 }, true, 0.5, 2.6);
  const brass = M({ color: 0x8a6a38, roughness: 0.3, metalness: 0.94, envMapIntensity: 1.25, clearcoat: 0.4, clearcoatRoughness: 0.18 }, true, 0.25, 3.0);
  const ember = M({ color: 0x2a0c02, emissive: new THREE.Color(0xff5a1c), emissiveIntensity: 3.8, roughness: 0.3, metalness: 0.2 }, false);
  const hot = M({ color: 0x301a02, emissive: new THREE.Color(0xffb03a), emissiveIntensity: 4.6, roughness: 0.25, metalness: 0.2 }, false);
  const { hips, torso, head, arms, legs } = rig;

  // ---------------- pelvis ----------------
  hips.add(mesh(BOX(0.36, 0.2, 0.26), steelDark, 0, 0.02, 0));
  hips.add(mesh(BOX(0.16, 0.22, 0.08), steel, 0, 0.0, 0.15, 0.08, 0, 0));
  hips.add(mesh(BOX(0.11, 0.05, 0.03), ember, 0, 0.035, 0.195));
  hips.add(mesh(CYL(0.075, 0.075, 0.4, 12), rubber, 0, 0.12, 0, 0, 0, Math.PI / 2));
  for (const side of [-1, 1]) {
    hips.add(mesh(BOX(0.14, 0.26, 0.22), steel, side * 0.215, -0.1, 0, 0.08, 0, side * 0.14));
    hips.add(mesh(BOX(0.15, 0.055, 0.235), red, side * 0.222, -0.215, 0, 0.08, 0, side * 0.14));
    hips.add(mesh(CYL(0.035, 0.035, 0.07, 8), steelLight, side * 0.19, 0.04, 0.08, Math.PI / 2, 0, 0));
  }

  // ---------------- torso ----------------
  torso.add(mesh(CYL(0.17, 0.2, 0.3, 8), rubber, 0, 0.11, 0, 0, Math.PI / 8, 0, 1, 1, 0.8));
  for (let i = 0; i < 3; i++) torso.add(mesh(TOR(0.175, 0.026, 18, 6), i === 1 ? red : steelDark, 0, 0.045 + i * 0.075, 0, Math.PI / 2, 0, 0, 1, 1, 0.82));
  for (const side of [-1, 1]) torso.add(mesh(CYL(0.018, 0.018, 0.24, 8), steelLight, side * 0.185, 0.12, 0.02));
  // chest block
  torso.add(mesh(SPH(0.26, 18, 14), steel, 0, 0.42, 0.0, 0, 0, 0, 1.08, 0.86, 0.76));
  torso.add(mesh(BOX(0.36, 0.28, 0.12), steelDark, 0, 0.43, 0.115));
  torso.add(mesh(BOX(0.4, 0.07, 0.14), red, 0, 0.57, 0.1, -0.12, 0, 0));
  torso.add(mesh(BOX(0.075, 0.29, 0.145), brass, 0, 0.42, 0.108));
  // reactor core
  torso.add(mesh(CYL(0.092, 0.1, 0.05, 20), steelDark, 0, 0.43, 0.185, Math.PI / 2, 0, 0));
  torso.add(mesh(CYL(0.064, 0.064, 0.06, 20), hot, 0, 0.43, 0.192, Math.PI / 2, 0, 0));
  torso.add(mesh(TOR(0.078, 0.017, 20, 8), ember, 0, 0.43, 0.2, 0, 0, 0));
  for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; torso.add(mesh(CYL(0.012, 0.012, 0.04, 6), brass, Math.cos(a) * 0.098, 0.43 + Math.sin(a) * 0.098, 0.196, Math.PI / 2, 0, 0)); }
  // vents on shoulders / back
  for (const side of [-1, 1]) torso.add(mesh(BOX(0.12, 0.06, 0.16), steelDark, side * 0.17, 0.64, -0.05));
  const vent = group(torso, 0, 0.36, -0.185);
  vent.add(mesh(BOX(0.3, 0.3, 0.1), steelDark, 0, 0.06, 0));
  vent.add(mesh(BOX(0.22, 0.035, 0.04), ember, 0, 0.12, -0.06));
  vent.add(mesh(BOX(0.22, 0.035, 0.04), ember, 0, 0.02, -0.06));
  for (const side of [-1, 1]) vent.add(mesh(CYL(0.055, 0.07, 0.22, 10), steel, side * 0.15, 0.13, -0.05, 0.25, 0, side * 0.18));
  // bulky pauldrons
  for (const side of [-1, 1]) {
    const p = group(torso, side * 0.36, 0.605, 0);
    p.add(mesh(new THREE.IcosahedronGeometry(0.185, 1), steel, 0, 0, 0, 0, 0, 0, 1.12, 0.78, 1.08));
    p.add(mesh(BOX(0.21, 0.055, 0.24), red, side * 0.035, 0.095, 0, 0, 0, side * -0.25));
    p.add(mesh(CYL(0.07, 0.07, 0.05, 12), steelDark, side * 0.05, -0.09, 0.0));
    p.add(mesh(CYL(0.035, 0.035, 0.065, 10), brass, side * 0.05, -0.09, 0.0));
    for (let i = 0; i < 3; i++) p.add(mesh(SPH(0.018, 8, 6), steelLight, side * 0.11, 0.015, -0.09 + i * 0.085));
  }

  // ---------------- head ----------------
  head.add(mesh(CYL(0.065, 0.08, 0.13, 10), rubber, 0, -0.03, 0));
  head.add(mesh(TOR(0.08, 0.025, 16, 8), steelDark, 0, 0.03, 0, Math.PI / 2, 0, 0));
  const skull = mesh(new THREE.IcosahedronGeometry(0.155, 1), steel, 0, 0.15, -0.005, 0, 0, 0, 0.96, 1.08, 1.02);
  head.add(skull);
  head.add(mesh(BOX(0.19, 0.055, 0.07), rubber, 0, 0.165, 0.125, 0.02, 0, 0));
  head.add(mesh(BOX(0.155, 0.04, 0.05), hot, 0, 0.165, 0.155, 0.02, 0, 0));
  head.add(mesh(BOX(0.062, 0.024, 0.02), ember, 0, 0.166, 0.186, 0.02, 0, 0));
  for (const side of [-1, 1]) head.add(mesh(BOX(0.038, 0.03, 0.03), rubber, side * 0.068, 0.167, 0.172, 0, 0, side * 0.18));
  head.add(mesh(BOX(0.225, 0.04, 0.1), steelDark, 0, 0.245, 0.09, 0.3, 0, 0));
  head.add(mesh(BOX(0.13, 0.075, 0.11), steelDark, 0, 0.075, 0.085, 0.12, 0, 0));
  head.add(mesh(BOX(0.085, 0.035, 0.02), ember, 0, 0.077, 0.146, 0.12, 0, 0));
  for (const side of [-1, 1]) {
    head.add(mesh(CYL(0.052, 0.052, 0.055, 12), steelDark, side * 0.148, 0.16, 0, 0, 0, Math.PI / 2));
    head.add(mesh(CYL(0.034, 0.034, 0.062, 12), ember, side * 0.152, 0.16, 0, 0, 0, Math.PI / 2));
  }
  // crest fin + antenna
  head.add(mesh(BOX(0.035, 0.11, 0.24), red, 0, 0.29, -0.015, -0.12, 0, 0));
  head.add(mesh(BOX(0.02, 0.19, 0.03), steelLight, 0.13, 0.32, -0.07, -0.25, 0, -0.2));
  head.add(mesh(SPH(0.024, 8, 6), ember, 0.165, 0.41, -0.095));
  // exhaust pipes on the back of the head
  for (const side of [-1, 1]) head.add(mesh(CYL(0.022, 0.028, 0.14, 8), steelDark, side * 0.075, 0.19, -0.15, 0.5, 0, 0));

  // ---------------- arms ----------------
  for (const key of ['L', 'R']) {
    const { shoulder, elbow, wrist, side } = arms[key];
    shoulder.rotation.z = side * -0.12;
    shoulder.add(mesh(SPH(0.088, 12, 10), rubber, 0, 0, 0));
    shoulder.add(mesh(BOX(0.135, 0.25, 0.145), steel, 0, -0.155, 0));
    shoulder.add(mesh(BOX(0.1, 0.1, 0.03), red, 0, -0.17, 0.075));
    shoulder.add(mesh(CYL(0.024, 0.024, 0.2, 8), steelLight, 0.06 * side, -0.16, -0.055));
    elbow.add(mesh(CYL(0.08, 0.08, 0.165, 12), rubber, 0, 0, 0, 0, 0, Math.PI / 2));
    elbow.add(mesh(CYL(0.04, 0.04, 0.18, 8), steelLight, 0, 0, 0, 0, 0, Math.PI / 2));
    elbow.add(mesh(G(0.06, 0.28, 4, 10), rubber, 0, -0.14, 0));
    // heavy gauntlet
    elbow.add(mesh(BOX(0.165, 0.25, 0.175), steel, 0, -0.185, 0.008));
    elbow.add(mesh(BOX(0.175, 0.055, 0.19), red, 0, -0.09, 0.006));
    elbow.add(mesh(BOX(0.02, 0.16, 0.05), hot, side * 0.088, -0.19, 0.03));
    elbow.add(mesh(BOX(0.14, 0.05, 0.19), steelDark, 0, -0.305, 0.006));
    wrist.add(mesh(BOX(0.155, 0.15, 0.17), steelDark, 0, -0.035, 0.012));
    wrist.add(mesh(BOX(0.165, 0.07, 0.185), steel, 0, -0.095, 0.012));
    for (let i = -1; i <= 1; i++) wrist.add(mesh(BOX(0.04, 0.055, 0.04), brass, i * 0.052, -0.11, 0.108));
    wrist.add(mesh(BOX(0.12, 0.024, 0.025), ember, 0, -0.035, 0.102));
  }

  // ---------------- legs ----------------
  for (const key of ['L', 'R']) {
    const { thigh, knee, foot, side } = legs[key];
    thigh.add(mesh(CYL(0.1, 0.1, 0.19, 12), rubber, 0, 0, 0, 0, 0, Math.PI / 2));
    thigh.add(mesh(BOX(0.17, 0.4, 0.19), steel, 0, -0.22, 0));
    thigh.add(mesh(BOX(0.13, 0.24, 0.05), steelDark, 0, -0.22, 0.1));
    thigh.add(mesh(BOX(0.045, 0.22, 0.055), red, side * 0.085, -0.22, 0.02, 0, 0, 0, 1, 1, 1));
    thigh.add(mesh(CYL(0.026, 0.026, 0.3, 8), steelLight, 0, -0.22, -0.095));
    knee.add(mesh(CYL(0.088, 0.088, 0.185, 12), rubber, 0, 0, 0, 0, 0, Math.PI / 2));
    knee.add(mesh(BOX(0.165, 0.15, 0.1), red, 0, 0.005, 0.075, 0.18, 0, 0));
    knee.add(mesh(G(0.07, 0.44, 4, 10), rubber, 0, -0.22, 0));
    knee.add(mesh(BOX(0.16, 0.34, 0.18), steel, 0, -0.24, 0.01));
    knee.add(mesh(BOX(0.145, 0.1, 0.05), steelDark, 0, -0.12, 0.1));
    knee.add(mesh(BOX(0.05, 0.2, 0.03), hot, side * 0.03, -0.245, 0.105));
    knee.add(mesh(BOX(0.175, 0.05, 0.2), brass, 0, -0.395, 0.012));
    foot.add(mesh(CYL(0.074, 0.074, 0.17, 10), rubber, 0, 0.02, 0, 0, 0, Math.PI / 2));
    foot.add(mesh(BOX(0.17, 0.1, 0.31), steelDark, 0, 0.005, 0.075));
    foot.add(mesh(BOX(0.175, 0.075, 0.12), steel, 0, 0.0, 0.18, 0.08, 0, 0));
    foot.add(mesh(BOX(0.185, 0.036, 0.33), rubber, 0, -0.045, 0.075));
    foot.add(mesh(BOX(0.13, 0.022, 0.03), ember, 0, 0.035, 0.06));
  }

  return { body, rig, flashMats, glowMat: ember, kind: 'robot' };
}

// =====================================================================
// Palettes
// =====================================================================
const PALETTES = {
  // KAZE — charcoal shinobi with blood-red wraps and a crimson rim
  kaze: {
    cloth: 0x0f1116, accent: 0x5e0f18, armor: 0x6c1420, armorDark: 0x181b23, trim: 0xa88652,
    leather: 0x17110f, glow: 0xff2a40, rim: 0xff3a26,
  },
  // ONI — night-blue slate and steel, rimmed in cold cyan
  oni: {
    cloth: 0x323848, accent: 0x16285a, armor: 0x1c3466, armorDark: 0x0f1626, trim: 0x9aa7c0,
    leather: 0x161a22, glow: 0x3fd0ff, rim: 0x2a9cff,
  },
};

export function createFighterModel(kind, textures) {
  if (kind === 'robot') return buildRobot(textures);
  return buildNinja(textures, PALETTES[kind] || PALETTES.kaze);
}
