// =====================================================================
// Shadow Clash — procedural textures (PBR maps, sprites, banners)
// =====================================================================
import * as THREE from 'three';

export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function tex(c, { srgb = true, aniso = 4, clamp = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  if (clamp) { t.wrapS = THREE.ClampToEdgeWrapping; t.wrapT = THREE.ClampToEdgeWrapping; }
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------
// Arena floor: wet carved stone, medallion, cracks
// ---------------------------------------------------------------------
export function makeFloorTextures(aniso = 8) {
  const S = 1024, c = canvas(S), x = c.getContext('2d');
  const r = rng(1337);
  const cx = S / 2, cy = S / 2;
  // deep midnight slate — the floor stays dark so lights, runes and fighters pop
  x.fillStyle = '#12151e'; x.fillRect(0, 0, S, S);

  // stone wedges in concentric rings
  const rings = [[0, 132], [132, 286], [286, 420], [420, 496]];
  rings.forEach(([r0, r1], ri) => {
    const count = [1, 10, 16, 22][ri];
    const offset = r() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a0 = offset + (i / count) * Math.PI * 2;
      const a1 = offset + ((i + 1) / count) * Math.PI * 2;
      const shade = 15 + Math.floor(r() * 8);
      const sat = 9 + Math.floor(r() * 7);
      x.beginPath();
      x.arc(cx, cy, r1 - 2, a0, a1);
      x.arc(cx, cy, Math.max(0, r0 + 2), a1, a0, true);
      x.closePath();
      x.fillStyle = `hsl(${222 + Math.floor(r() * 12)} ${sat}% ${shade + ri}%)`;
      x.fill();
      x.strokeStyle = 'rgba(3, 4, 8, 0.85)';
      x.lineWidth = ri === 0 ? 0 : 5;
      x.stroke();
    }
  });

  // soft cool moonlight pooling in the middle of the floor
  const pool = x.createRadialGradient(cx, cy, 0, cx, cy, 430);
  pool.addColorStop(0, 'rgba(120, 150, 200, 0.10)'); pool.addColorStop(0.55, 'rgba(90, 115, 165, 0.04)'); pool.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = pool; x.fillRect(0, 0, S, S);

  // fine stone mottling
  for (let i = 0; i < 16000; i++) {
    const px = r() * S, py = r() * S, rad = 0.5 + r() * 2.2;
    const a = 0.02 + r() * 0.045;
    x.fillStyle = r() > 0.5 ? `rgba(170, 190, 225, ${a})` : `rgba(0, 0, 0, ${a * 1.7})`;
    x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
  }
  // larger weather blotches
  for (let i = 0; i < 70; i++) {
    const px = cx + (r() - 0.5) * 880, py = cy + (r() - 0.5) * 880, rad = 18 + r() * 55;
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    const dark = r() > 0.45;
    g.addColorStop(0, dark ? 'rgba(2,3,8,0.22)' : 'rgba(110,130,165,0.06)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
  }

  // cracks
  for (let i = 0; i < 26; i++) {
    let px = cx + (r() - 0.5) * 860, py = cy + (r() - 0.5) * 860;
    if (Math.hypot(px - cx, py - cy) > 480) continue;
    x.beginPath(); x.moveTo(px, py);
    const segs = 3 + Math.floor(r() * 5);
    let ang = r() * Math.PI * 2;
    for (let j = 0; j < segs; j++) {
      ang += (r() - 0.5) * 1.1;
      const len = 10 + r() * 34;
      px += Math.cos(ang) * len; py += Math.sin(ang) * len;
      x.lineTo(px, py);
      if (r() > 0.6) { x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 26, py + (r() - 0.5) * 26); x.moveTo(px, py); }
    }
    x.strokeStyle = `rgba(3, 4, 8, ${0.35 + r() * 0.3})`; x.lineWidth = 0.8 + r() * 1.3; x.stroke();
  }

  // muted gold inlaid rings (aged bronze, not bright yellow)
  const ring = (rad, width, color, alpha = 0.82) => {
    x.save(); x.globalAlpha = alpha; x.strokeStyle = color; x.lineWidth = width;
    x.shadowColor = 'rgba(255, 160, 70, 0.35)'; x.shadowBlur = 6;
    x.beginPath(); x.arc(cx, cy, rad, 0, Math.PI * 2); x.stroke(); x.restore();
  };
  ring(452, 6, '#9c7a46', 0.72);
  ring(466, 2, '#5e4526', 0.7);
  ring(122, 4, '#a07c48', 0.7);
  ring(134, 1.5, '#7a1a28', 0.8);
  ring(312, 2, '#8e7042', 0.4);

  // central medallion: stylised flame / lotus crest
  x.save();
  x.translate(cx, cy);
  x.globalAlpha = 0.82;
  x.shadowColor = 'rgba(255, 120, 50, 0.45)'; x.shadowBlur = 12;
  const drawFlame = (sx) => {
    x.save(); x.scale(sx, 1);
    x.beginPath();
    x.moveTo(0, -104);
    x.bezierCurveTo(48, -58, 82, -12, 56, 40);
    x.bezierCurveTo(44, 68, 18, 84, 0, 96);
    x.bezierCurveTo(12, 62, 16, 44, 4, 26);
    x.bezierCurveTo(-4, 52, -24, 66, -40, 74);
    x.bezierCurveTo(-58, 36, -42, -18, 0, -104);
    x.closePath();
    x.fillStyle = 'rgba(104, 22, 34, 0.6)';
    x.fill();
    x.strokeStyle = '#b08a50'; x.lineWidth = 3.2; x.stroke();
    x.restore();
  };
  drawFlame(1); drawFlame(-1);
  x.beginPath(); x.arc(0, 0, 34, 0, Math.PI * 2); x.fillStyle = 'rgba(8, 10, 18, 0.78)'; x.fill();
  x.strokeStyle = '#b08a50'; x.lineWidth = 3.5; x.stroke();
  x.beginPath(); x.arc(0, 0, 12, 0, Math.PI * 2); x.fillStyle = '#9a2733'; x.fill();
  x.restore();

  // radial darkening at rim
  const vg = x.createRadialGradient(cx, cy, 320, cx, cy, 510);
  vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,0.6)');
  x.fillStyle = vg; x.fillRect(0, 0, S, S);

  // ---- roughness map (dark = wet / glossy)
  const rc = canvas(S), rx = rc.getContext('2d');
  rx.fillStyle = '#b4b4b4'; rx.fillRect(0, 0, S, S);
  for (let i = 0; i < 55; i++) {
    const px = cx + (r() - 0.5) * 860, py = cy + (r() - 0.5) * 860, rad = 24 + r() * 90;
    if (Math.hypot(px - cx, py - cy) > 470) continue;
    const g = rx.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, 'rgba(38,38,38,0.8)'); g.addColorStop(0.6, 'rgba(60,60,60,0.5)'); g.addColorStop(1, 'rgba(160,160,160,0)');
    rx.fillStyle = g; rx.beginPath(); rx.ellipse(px, py, rad * (1 + r() * 0.5), rad * (0.45 + r() * 0.3), r() * 3, 0, Math.PI * 2); rx.fill();
  }
  for (let i = 0; i < 6000; i++) {
    rx.fillStyle = `rgba(${r() > 0.5 ? 255 : 20},${r() > 0.5 ? 255 : 20},${r() > 0.5 ? 255 : 20},0.05)`;
    rx.fillRect(r() * S, r() * S, 2, 2);
  }
  // gold rings slightly glossier
  rx.save(); rx.globalAlpha = 0.55; rx.strokeStyle = '#4c4c4c'; rx.lineWidth = 7;
  rx.beginPath(); rx.arc(cx, cy, 452, 0, Math.PI * 2); rx.stroke();
  rx.beginPath(); rx.arc(cx, cy, 122, 0, Math.PI * 2); rx.stroke(); rx.restore();

  // ---- bump map
  const bc = canvas(S), bx = bc.getContext('2d');
  bx.fillStyle = '#808080'; bx.fillRect(0, 0, S, S);
  for (let i = 0; i < 26000; i++) {
    const v = 90 + Math.floor(r() * 90);
    bx.fillStyle = `rgba(${v},${v},${v},0.25)`;
    bx.fillRect(r() * S, r() * S, 1 + r() * 2.5, 1 + r() * 2.5);
  }
  bx.strokeStyle = 'rgba(20,20,20,0.75)'; bx.lineWidth = 3;
  [132, 286, 420].forEach((rad) => { bx.beginPath(); bx.arc(cx, cy, rad, 0, Math.PI * 2); bx.stroke(); });
  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2, rad = 140 + r() * 340;
    bx.beginPath(); bx.moveTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
    bx.lineTo(cx + Math.cos(a) * (rad + 48), cy + Math.sin(a) * (rad + 48));
    bx.strokeStyle = 'rgba(30,30,30,0.5)'; bx.lineWidth = 3; bx.stroke();
  }

  return {
    map: tex(c, { aniso }), roughnessMap: tex(rc, { srgb: false, aniso }), bumpMap: tex(bc, { srgb: false, aniso }),
    normalMap: heightToNormal(bc, 512, 2.8, aniso),
  };
}

// ---------------------------------------------------------------------
// Height canvas -> tangent-space normal map (Sobel). Used for PBR surfaces.
// ---------------------------------------------------------------------
export function heightToNormal(src, size = 512, strength = 2.4, aniso = 4) {
  const tmp = canvas(size), tx = tmp.getContext('2d');
  tx.drawImage(src, 0, 0, size, size);
  const sd = tx.getImageData(0, 0, size, size).data;
  const out = canvas(size), ox = out.getContext('2d');
  const od = ox.createImageData(size, size), d = od.data;
  const H = (x, y) => {
    x = (x + size) % size; y = (y + size) % size;
    return (sd[(y * size + x) * 4] * 0.45 + sd[(y * size + x) * 4 + 1] * 0.45 + sd[(y * size + x) * 4 + 2] * 0.1) / 255;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength;
      const dy = (H(x, y + 1) - H(x, y - 1)) * strength;
      const nx = -dx, ny = dy, nz = 1;
      const l = Math.hypot(nx, ny, nz) || 1;
      const i = (y * size + x) * 4;
      d[i] = (nx / l * 0.5 + 0.5) * 255;
      d[i + 1] = (ny / l * 0.5 + 0.5) * 255;
      d[i + 2] = (nz / l * 0.5 + 0.5) * 255;
      d[i + 3] = 255;
    }
  }
  ox.putImageData(od, 0, 0);
  return tex(out, { srgb: false, aniso });
}

// ---------------------------------------------------------------------
// Carved / wet masonry PBR set for steps, lanterns, posts, walls
// ---------------------------------------------------------------------
export function makeStoneTextures(aniso = 4) {
  const S = 256, bc = canvas(S), bx = bc.getContext('2d'), r = rng(808);
  bx.fillStyle = '#808080'; bx.fillRect(0, 0, S, S);
  for (let i = 0; i < 9000; i++) {
    const v = 70 + Math.floor(r() * 120);
    bx.fillStyle = `rgba(${v},${v},${v},0.22)`;
    bx.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 2);
  }
  for (let i = 0; i < 16; i++) {
    bx.strokeStyle = `rgba(28,28,28,${0.3 + r() * 0.3})`; bx.lineWidth = 1 + r() * 1.6;
    let px = r() * S, py = r() * S;
    bx.beginPath(); bx.moveTo(px, py);
    for (let j = 0; j < 5; j++) { px += (r() - 0.5) * 46; py += (r() - 0.5) * 46; bx.lineTo(px, py); }
    bx.stroke();
  }
  for (let i = 0; i < 10; i++) { bx.fillStyle = 'rgba(22,22,22,0.5)'; bx.fillRect(r() * S, 0, 2, S); }
  for (let i = 0; i < 4; i++) { bx.fillStyle = 'rgba(22,22,22,0.45)'; bx.fillRect(0, r() * S, S, 2); }

  const rc = canvas(S), rx = rc.getContext('2d');
  rx.fillStyle = '#b2b2b2'; rx.fillRect(0, 0, S, S);
  for (let i = 0; i < 26; i++) {
    const px = r() * S, py = r() * S, rad = 16 + r() * 55;
    const g = rx.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, 'rgba(38,38,38,0.75)'); g.addColorStop(0.6, 'rgba(70,70,70,0.4)'); g.addColorStop(1, 'rgba(170,170,170,0)');
    rx.fillStyle = g; rx.beginPath(); rx.ellipse(px, py, rad, rad * 0.5, r() * 3, 0, Math.PI * 2); rx.fill();
  }

  const wrap = (t, rx2 = 2, ry2 = 2) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx2, ry2); return t; };
  const normalMap = heightToNormal(bc, 256, 2.4, aniso);
  return {
    normalMap: wrap(normalMap, 2, 2),
    bumpMap: wrap(tex(bc, { srgb: false, aniso, clamp: false }), 2, 2),
    roughnessMap: wrap(tex(rc, { srgb: false, aniso, clamp: false }), 2, 2),
  };
}

// ---------------------------------------------------------------------
// HDRI lighting: procedural equirectangular high-dynamic-range night sky
// converted to a prefiltered PMREM environment for PBR image-based lighting.
// ---------------------------------------------------------------------
export function makeNightHDRI(renderer) {
  const W = 256, H = 128, data = new Uint16Array(W * H * 4);
  const half = THREE.DataUtils.toHalfFloat;
  const moonDir = new THREE.Vector3(-7.6, 5.95, -46).normalize();
  const cityDir = new THREE.Vector3(0, 0, -1);
  const hsh = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vnoise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hsh(ix, iy), b = hsh(ix + 1, iy), c = hsh(ix, iy + 1), d = hsh(ix + 1, iy + 1);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbm = (x, y) => { let v = 0, a = 0.5; for (let i = 0; i < 4; i++) { v += a * vnoise(x, y); x = x * 2.03 + 7.1; y = y * 2.03 - 3.3; a *= 0.5; } return v; };
  // warm brazier pools around the arena (low, near the horizon)
  const fires = [[-6.15, 1.6, 2.55], [6.15, 1.6, 2.55], [-5.45, 1.6, -3.35], [5.45, 1.6, -3.35]].map((p) => new THREE.Vector3(p[0], p[1] - 2.2, p[2]).normalize());
  let o = 0;
  for (let y = 0; y < H; y++) {
    const lat = ((y + 0.5) / H - 0.5) * Math.PI, cl = Math.cos(lat), sl = Math.sin(lat);
    for (let x = 0; x < W; x++) {
      const lon = ((x + 0.5) / W - 0.5) * Math.PI * 2;
      const dx = cl * Math.cos(lon), dy = sl, dz = cl * Math.sin(lon);
      let r, g, b;
      if (dy >= 0) {
        const t = Math.min(1, dy * 2.4);
        r = 0.055 + 0.025 * (1 - t); g = 0.10 + 0.07 * (1 - t); b = 0.24 + 0.16 * (1 - t);
        // storm cloud banks on the horizon
        const cl2 = fbm(lon * 2.6 + 4.1, dy * 7.5 + 1.7);
        const bank = Math.max(0, Math.min(1, (0.62 - dy * 1.8))) * 0.55 + 0.2;
        const cloud = Math.max(0, Math.min(1, (cl2 - 0.42) * 2.6)) * bank;
        r = r * (1 - cloud * 0.6) + 0.05 * cloud; g = g * (1 - cloud * 0.6) + 0.08 * cloud; b = b * (1 - cloud * 0.6) + 0.16 * cloud;
        // aurora ribbon
        const au = Math.max(0, fbm(lon * 4.2 + 9.0, dy * 2.2) - 0.55) * Math.max(0, 1 - Math.abs(dy - 0.55) * 3.2);
        g += au * 0.42; b += au * 0.46;
      } else {
        const t = Math.min(1, -dy * 3.0);
        r = 0.018 * (1 - t * 0.4); g = 0.024 * (1 - t * 0.4); b = 0.048 * (1 - t * 0.4);
        // far city glow across the bay
        const cg = Math.max(0, -dz + 0.1) * (1 - t);
        r += cg * 0.34; g += cg * 0.22; b += cg * 0.11;
      }
      for (const f of fires) {
        const fd = dx * f.x + dy * f.y + dz * f.z;
        const fw = Math.pow(Math.max(0, fd), 26) * 0.85 + Math.pow(Math.max(0, fd), 5) * 0.12;
        r += fw * 1.35; g += fw * 0.58; b += fw * 0.2;
      }
      const md = dx * moonDir.x + dy * moonDir.y + dz * moonDir.z;
      // moon disc + layered cold halo (true HDR: the disc is far brighter than the sky)
      const disc = md > 0.99955 ? 1 : 0;
      const halo = Math.pow(Math.max(0, md), 380) * 3.2 + Math.pow(Math.max(0, md), 40) * 0.6 + Math.pow(Math.max(0, md), 7) * 0.14;
      r += disc * 15 + halo * 0.7; g += disc * 13 + halo * 0.76; b += disc * 10 + halo * 0.95;
      data[o++] = half(Math.min(64, r)); data[o++] = half(Math.min(64, g)); data[o++] = half(Math.min(64, b)); data[o++] = half(1);
    }
  }
  const equi = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.HalfFloatType);
  equi.mapping = THREE.EquirectangularReflectionMapping;
  equi.colorSpace = THREE.LinearSRGBColorSpace;
  equi.minFilter = THREE.LinearFilter; equi.magFilter = THREE.LinearFilter;
  equi.needsUpdate = true;
  const pm = new THREE.PMREMGenerator(renderer);
  pm.compileEquirectangularShader();
  const rt = pm.fromEquirectangular(equi);
  pm.dispose(); equi.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------------
// Procedural city: facade tile + emissive window tile + neon sign atlas
// ---------------------------------------------------------------------
export function makeCityTextures(aniso = 4) {
  const S = 256, body = canvas(S), bx = body.getContext('2d');
  const emit = canvas(S), ex = emit.getContext('2d');
  const r = rng(9091);
  bx.fillStyle = '#0b1220'; bx.fillRect(0, 0, S, S);
  ex.fillStyle = '#000000'; ex.fillRect(0, 0, S, S);
  for (let i = 0; i < 90; i++) {
    bx.fillStyle = `rgba(${60 + Math.floor(r() * 40)},${75 + Math.floor(r() * 40)},${105 + Math.floor(r() * 45)},0.08)`;
    bx.fillRect(r() * S, r() * S, 2 + r() * 26, 1 + r() * 2);
  }
  // vertical pipes / panel seams
  for (let i = 0; i < 8; i++) { bx.fillStyle = 'rgba(3,5,10,0.55)'; bx.fillRect(i * 32 + 1, 0, 2, S); }
  const cols = 8, rows = 8, cw = S / cols, ch = S / rows;
  for (let gy = 0; gy < rows; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * cw, y = gy * ch;
      bx.fillStyle = '#060a13'; bx.fillRect(x + 4, y + 5, cw - 8, ch - 11);
      bx.strokeStyle = 'rgba(80,100,140,0.35)'; bx.lineWidth = 1; bx.strokeRect(x + 4.5, y + 5.5, cw - 9, ch - 11);
      const q = r();
      if (q < 0.42) {
        const q2 = r(); let cr, cg, cb;
        if (q2 < 0.58) { cr = 255; cg = 188 + r() * 42; cb = 104 + r() * 48; }
        else if (q2 < 0.82) { cr = 255; cg = 224; cb = 184; }
        else if (q2 < 0.94) { cr = 148; cg = 204; cb = 255; }
        else { cr = 255; cg = 118; cb = 100; }
        const br = 0.42 + r() * 0.58;
        const g = ex.createLinearGradient(x, y + 6, x, y + ch - 6);
        g.addColorStop(0, `rgba(${cr * br | 0},${cg * br | 0},${cb * br | 0},0.96)`);
        g.addColorStop(1, `rgba(${cr * br * 0.55 | 0},${cg * br * 0.55 | 0},${cb * br * 0.55 | 0},0.86)`);
        ex.fillStyle = g; ex.fillRect(x + 6, y + 7, cw - 12, ch - 15);
        ex.fillStyle = 'rgba(0,0,0,0.72)'; ex.fillRect(x + cw / 2 - 1, y + 7, 2, ch - 15);
      } else if (q < 0.55) {
        ex.fillStyle = 'rgba(112,78,42,0.45)'; ex.fillRect(x + 7, y + 8, cw - 14, ch - 17);
      }
    }
  }
  const wrap = (c) => { const t = tex(c, { aniso, clamp: false }); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  // neon sign atlas: 4 vertical signboards
  const A = canvas(512, 128), ax = A.getContext('2d');
  ax.fillStyle = '#04060d'; ax.fillRect(0, 0, 512, 128);
  const glyphs = [['影', '#ff5a86'], ['武', '#66dcff'], ['炎', '#ffb04a'], ['雷', '#ff6a4a']];
  glyphs.forEach(([ch, col], i) => {
    const ox = i * 128;
    ax.save();
    ax.shadowColor = col; ax.shadowBlur = 14;
    ax.strokeStyle = col; ax.lineWidth = 3; ax.strokeRect(ox + 9, 7, 110, 114);
    ax.lineWidth = 1.5; ax.strokeRect(ox + 15, 13, 98, 102);
    ax.fillStyle = col; ax.textAlign = 'center'; ax.textBaseline = 'middle';
    ax.font = '900 78px "Yu Mincho", "MS Mincho", "SimSun", serif';
    ax.fillText(ch, ox + 64, 67);
    // top / bottom neon bars
    ax.fillStyle = i % 2 ? '#ffd9a0' : '#9fe8ff'; ax.fillRect(ox + 30, 20, 68, 4); ax.fillRect(ox + 30, 104, 68, 4);
    ax.restore();
  });
  const neon = tex(A, { aniso }); neon.wrapS = neon.wrapT = THREE.ClampToEdgeWrapping;
  return { bodyMap: wrap(body), emitMap: wrap(emit), neon };
}

// ---------------------------------------------------------------------
// Procedural foliage cards: maple-leaf clusters + grass tufts
// ---------------------------------------------------------------------
export function makeLeafTexture() {
  const S = 128, c = canvas(S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  const pts = [[0, 1.0], [28, 0.44], [60, 0.84], [88, 0.38], [122, 0.64], [158, 0.24], [180, 0.42], [202, 0.24], [238, 0.64], [272, 0.38], [300, 0.84], [332, 0.44]];
  const leaf = (cx, cy, R, rot, sh) => {
    x.save(); x.translate(cx, cy); x.rotate(rot);
    x.beginPath();
    pts.forEach(([deg, rr], i) => {
      const a = -Math.PI / 2 + (deg * Math.PI) / 180;
      const px = Math.cos(a) * rr * R, py = Math.sin(a) * rr * R;
      if (i === 0) x.moveTo(px, py); else x.lineTo(px, py);
    });
    x.closePath();
    const g = x.createLinearGradient(0, -R, 0, R);
    g.addColorStop(0, `rgb(${250 * sh | 0},${250 * sh | 0},${250 * sh | 0})`);
    g.addColorStop(1, `rgb(${178 * sh | 0},${178 * sh | 0},${178 * sh | 0})`);
    x.fillStyle = g; x.fill();
    x.strokeStyle = 'rgba(80,80,80,0.35)'; x.lineWidth = 1.2; x.stroke();
    x.beginPath(); x.moveTo(0, R * 0.4); x.lineTo(0, -R * 0.82); x.strokeStyle = `rgba(120,120,120,${0.5})`; x.lineWidth = 1.4; x.stroke();
    x.restore();
  };
  leaf(34, 74, 27, -0.55, 0.86); leaf(92, 70, 30, 0.5, 0.95); leaf(62, 44, 32, 0.05, 1.0);
  leaf(64, 98, 25, -0.12, 0.8); leaf(104, 102, 19, 0.85, 0.72); leaf(22, 38, 18, -0.9, 0.78);
  return tex(c, { aniso: 4 });
}

export function makeGrassTexture() {
  const W = 128, H = 128, c = canvas(W, H), x = c.getContext('2d');
  const r = rng(616);
  x.clearRect(0, 0, W, H);
  for (let i = 0; i < 20; i++) {
    const bx = W * 0.5 + (r() - 0.5) * 66, tipx = bx + (r() - 0.5) * 100, h = 46 + r() * 78, w = 2.5 + r() * 4.2;
    const g = x.createLinearGradient(0, H, 0, H - h);
    g.addColorStop(0, 'rgba(118,118,118,1)'); g.addColorStop(0.55, 'rgba(212,212,212,1)'); g.addColorStop(1, 'rgba(255,255,255,1)');
    x.fillStyle = g;
    x.beginPath(); x.moveTo(bx - w, H);
    x.quadraticCurveTo(bx + (tipx - bx) * 0.35 - w * 0.45, H - h * 0.55, tipx, H - h);
    x.quadraticCurveTo(bx + (tipx - bx) * 0.35 + w * 0.45, H - h * 0.55, bx + w, H);
    x.closePath(); x.fill();
  }
  return tex(c, { aniso: 2 });
}

// ---------------------------------------------------------------------
// Color-grading LUT: 16 slices (blue) of 16x16 (r,g) stored as a 256x16 strip.
// Display-referred: contrast S-curve, teal-shadow / warm-highlight split tone,
// lifted cool blacks, saturation + vibrance.
// ---------------------------------------------------------------------
export function gradeLUTColor(r, g, b) {
  // input/output in display sRGB 0..1
  let c = [r, g, b];
  // contrast S-curve around mid-grey
  c = c.map((v) => v + ((v * v * (3 - 2 * v)) - v) * 0.34);
  // saturation + vibrance
  const lum0 = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const mx = Math.max(c[0], c[1], c[2]), mn = Math.min(c[0], c[1], c[2]);
  const sat = 1.08 + (1 - (mx - mn)) * 0.06;
  const lum = Math.max(0, Math.min(1, lum0));
  c = c.map((v) => lum + (v - lum) * sat);
  // split-tone: teal shadows, warm highlights
  const sh = (1 - lum) * (1 - lum), hi = lum * lum;
  c[0] += -0.020 * sh + 0.032 * hi; c[1] += 0.010 * sh + 0.010 * hi; c[2] += 0.040 * sh - 0.022 * hi;
  // lift / gain (cool, filmic blacks)
  c[0] = (c[0] - 0.5) * 1.035 + 0.5 - 0.006; c[1] = (c[1] - 0.5) * 1.0 + 0.5 + 0.002; c[2] = (c[2] - 0.5) * 0.972 + 0.5 + 0.014;
  return [Math.max(0, Math.min(1, c[0])), Math.max(0, Math.min(1, c[1])), Math.max(0, Math.min(1, c[2]))];
}

export function makeGradeLUT() {
  const N = 16, W = N * N, H = N;
  const data = new Uint8Array(W * H * 4);
  for (let b = 0; b < N; b++) {
    for (let g = 0; g < N; g++) {
      for (let r = 0; r < N; r++) {
        const [rr, gg, bb] = gradeLUTColor(r / (N - 1), g / (N - 1), b / (N - 1));
        const i = ((g * W) + (b * N + r)) * 4;
        data[i] = Math.round(rr * 255); data[i + 1] = Math.round(gg * 255); data[i + 2] = Math.round(bb * 255); data[i + 3] = 255;
      }
    }
  }
  const t = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.minFilter = THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.colorSpace = THREE.NoColorSpace;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------
// Shared noise / bump maps for cloth and metal
// ---------------------------------------------------------------------
export function makeClothBump() {
  const S = 256, c = canvas(S), x = c.getContext('2d');
  const r = rng(77);
  x.fillStyle = '#808080'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < S; i += 2) {
    x.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.06})`; x.fillRect(0, i, S, 1);
    x.fillStyle = `rgba(0,0,0,${0.06 + r() * 0.07})`; x.fillRect(i, 0, 1, S);
  }
  for (let i = 0; i < 5000; i++) { const v = r() > 0.5 ? 255 : 0; x.fillStyle = `rgba(${v},${v},${v},0.06)`; x.fillRect(r() * S, r() * S, 2, 2); }
  const t = tex(c, { srgb: false, clamp: false }); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(3, 3);
  return t;
}

export function makeMetalRough() {
  const S = 256, c = canvas(S), x = c.getContext('2d');
  const r = rng(909);
  x.fillStyle = '#6e6e6e'; x.fillRect(0, 0, S, S);
  for (let i = 0; i < 900; i++) {
    const y = r() * S, w = 20 + r() * 150, l = 60 + Math.floor(r() * 110);
    x.fillStyle = `rgba(${l},${l},${l},${0.05 + r() * 0.12})`;
    x.fillRect(r() * S, y, w, 1 + r() * 1.4);
  }
  for (let i = 0; i < 30; i++) {
    x.fillStyle = `rgba(230,230,230,${0.05 + r() * 0.08})`;
    x.beginPath(); x.ellipse(r() * S, r() * S, 8 + r() * 30, 2 + r() * 8, r() * 3, 0, Math.PI * 2); x.fill();
  }
  const t = tex(c, { srgb: false, clamp: false }); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 2);
  return t;
}

// ---------------------------------------------------------------------
// Sprite / glow textures
// ---------------------------------------------------------------------
export function makeGlowTexture() {
  const S = 128, c = canvas(S), x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.22, 'rgba(255,255,255,0.72)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return tex(c);
}

export function makeFireTexture() {
  const S = 96, c = canvas(S), x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,235,1)'); g.addColorStop(0.25, 'rgba(255,220,120,0.95)');
  g.addColorStop(0.55, 'rgba(255,120,35,0.62)'); g.addColorStop(1, 'rgba(180,30,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return tex(c);
}

export function makePetalTexture() {
  const S = 64, c = canvas(S), x = c.getContext('2d');
  const g = x.createRadialGradient(S * 0.45, S * 0.42, 2, S / 2, S / 2, S * 0.46);
  g.addColorStop(0, 'rgba(255,235,240,1)'); g.addColorStop(0.55, 'rgba(255,175,200,0.95)'); g.addColorStop(1, 'rgba(255,120,160,0.65)');
  x.fillStyle = g;
  x.beginPath(); x.ellipse(S / 2, S / 2, S * 0.36, S * 0.2, Math.PI / 5, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.ellipse(S / 2, S / 2, S * 0.36, S * 0.2, -Math.PI / 5, 0, Math.PI * 2); x.fill();
  return tex(c);
}

export function makeShockwaveTexture() {
  const S = 256, c = canvas(S), x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, S * 0.28, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.62, 'rgba(255,255,255,0.04)');
  g.addColorStop(0.82, 'rgba(255,255,255,0.85)'); g.addColorStop(0.92, 'rgba(255,255,255,0.28)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  return tex(c);
}

// ---------------------------------------------------------------------
// Moon
// ---------------------------------------------------------------------
export function makeMoonTexture() {
  const S = 512, c = canvas(S), x = c.getContext('2d');
  const r = rng(4242);
  const g = x.createRadialGradient(S * 0.42, S * 0.42, S * 0.05, S / 2, S / 2, S / 2);
  g.addColorStop(0, '#fffaf0'); g.addColorStop(0.55, '#ffeccd'); g.addColorStop(0.86, '#f4c99a'); g.addColorStop(1, '#d79c76');
  x.fillStyle = g; x.fillRect(0, 0, S, S);
  // maria / craters
  for (let i = 0; i < 34; i++) {
    const a = r() * Math.PI * 2, d = Math.pow(r(), 0.7) * S * 0.4;
    const px = S / 2 + Math.cos(a) * d, py = S / 2 + Math.sin(a) * d, rad = 8 + r() * 46;
    const cg = x.createRadialGradient(px, py, 0, px, py, rad);
    cg.addColorStop(0, `rgba(150, 108, 78, ${0.14 + r() * 0.18})`);
    cg.addColorStop(0.7, `rgba(150, 108, 78, ${0.06 + r() * 0.08})`);
    cg.addColorStop(1, 'rgba(150, 108, 78, 0)');
    x.fillStyle = cg; x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
  }
  for (let i = 0; i < 40; i++) {
    const a = r() * Math.PI * 2, d = r() * S * 0.42;
    const px = S / 2 + Math.cos(a) * d, py = S / 2 + Math.sin(a) * d, rad = 2 + r() * 9;
    x.strokeStyle = `rgba(120, 82, 60, ${0.1 + r() * 0.12})`; x.lineWidth = 1.4;
    x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.stroke();
  }
  // limb shading
  const limb = x.createRadialGradient(S / 2, S / 2, S * 0.32, S / 2, S / 2, S * 0.505);
  limb.addColorStop(0, 'rgba(60,30,20,0)'); limb.addColorStop(1, 'rgba(40,18,12,0.5)');
  x.fillStyle = limb; x.fillRect(0, 0, S, S);
  return tex(c);
}

// ---------------------------------------------------------------------
// Cloth banners with brush kanji
// ---------------------------------------------------------------------
export function makeBannerTexture(glyph, base, edge, ink) {
  const W = 192, H = 640, c = canvas(W, H), x = c.getContext('2d');
  const r = rng(glyph.charCodeAt(0) * 97 + 3);
  const g = x.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, edge); g.addColorStop(0.16, base); g.addColorStop(0.84, base); g.addColorStop(1, edge);
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // weave shading
  for (let i = 0; i < 70; i++) {
    x.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.06})`;
    x.fillRect(r() * W, 0, 1 + r() * 3, H);
  }
  for (let i = 0; i < 40; i++) {
    x.fillStyle = `rgba(255,255,255,${0.02 + r() * 0.04})`;
    x.fillRect(0, r() * H, W, 1 + r() * 2);
  }
  // borders
  x.fillStyle = ink; x.fillRect(0, 0, W, 10); x.fillRect(0, H - 10, W, 10);
  x.fillRect(0, 0, 7, H); x.fillRect(W - 7, 0, 7, H);
  x.strokeStyle = 'rgba(255, 214, 150, 0.5)'; x.lineWidth = 2; x.strokeRect(13, 16, W - 26, H - 32);
  // crest circle
  x.beginPath(); x.arc(W / 2, 142, 54, 0, Math.PI * 2); x.strokeStyle = ink; x.lineWidth = 5; x.stroke();
  x.beginPath(); x.arc(W / 2, 142, 42, 0, Math.PI * 2); x.strokeStyle = 'rgba(255,214,150,.55)'; x.lineWidth = 2; x.stroke();
  // kanji
  x.save();
  x.fillStyle = ink; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '900 150px "Yu Mincho", "MS Mincho", "SimSun", serif';
  x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = 6; x.shadowOffsetY = 3;
  x.fillText(glyph, W / 2, 300);
  x.font = '800 96px "Yu Mincho", "MS Mincho", "SimSun", serif';
  x.globalAlpha = 0.85; x.fillText(glyph, W / 2, 492);
  x.restore();
  // tattered bottom edge
  x.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 18; i++) {
    const w = 10 + r() * 26, h = 8 + r() * 38;
    x.beginPath(); x.moveTo(i * (W / 17), H + 2); x.lineTo(i * (W / 17) + w, H + 2); x.lineTo(i * (W / 17) + w / 2, H - h); x.closePath(); x.fill();
  }
  x.globalCompositeOperation = 'source-over';
  return tex(c, { clamp: false });
}

// ---------------------------------------------------------------------
// Hex shield texture for guard
// ---------------------------------------------------------------------
export function makeShieldTexture() {
  const S = 256, c = canvas(S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  const rad = 26, h = Math.sqrt(3) * rad;
  x.lineWidth = 2.5;
  for (let row = -1; row < 8; row++) {
    for (let col = -1; col < 7; col++) {
      const px = col * rad * 1.5 + (row % 2 ? rad * 0.75 : 0) - 10, py = row * h * 0.5 - 8;
      const d = Math.hypot(px - S / 2, py - S / 2) / (S / 2);
      const a = Math.max(0, 1 - d * 1.15);
      x.strokeStyle = `rgba(255,255,255,${0.18 + a * 0.72})`;
      x.fillStyle = `rgba(160,220,255,${0.04 + a * 0.13})`;
      x.beginPath();
      for (let k = 0; k < 6; k++) {
        const ang = Math.PI / 6 + k * Math.PI / 3;
        const vx = px + Math.cos(ang) * rad * 0.9, vy = py + Math.sin(ang) * rad * 0.9;
        if (k === 0) x.moveTo(vx, vy); else x.lineTo(vx, vy);
      }
      x.closePath(); x.fill(); x.stroke();
    }
  }
  const g = x.createRadialGradient(S / 2, S / 2, S * 0.28, S / 2, S / 2, S * 0.5);
  g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.65)');
  x.globalCompositeOperation = 'destination-out'; x.fillStyle = g; x.fillRect(0, 0, S, S);
  x.globalCompositeOperation = 'source-over';
  return tex(c);
}

// ---------------------------------------------------------------------
// Soft smoke / dust puff
// ---------------------------------------------------------------------
export function makePuffTexture() {
  const S = 128, c = canvas(S), x = c.getContext('2d');
  const r = rng(31);
  for (let i = 0; i < 9; i++) {
    const px = 40 + r() * 48, py = 40 + r() * 48, rad = 22 + r() * 26;
    const g = x.createRadialGradient(px, py, 0, px, py, rad);
    g.addColorStop(0, 'rgba(255,255,255,0.22)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, rad, 0, Math.PI * 2); x.fill();
  }
  return tex(c);
}

// ---------------------------------------------------------------------
// Glowing rune circle inlaid in the arena floor (additive ring, drawn on a plane)
// ---------------------------------------------------------------------
export function makeRuneRingTexture() {
  const S = 1024, c = canvas(S), x = c.getContext('2d');
  x.clearRect(0, 0, S, S);
  x.save(); x.translate(S / 2, S / 2);
  x.shadowColor = 'rgba(255, 130, 60, 0.85)';
  // outer double ring + fine outer hairline — warm ember-gold, not white
  x.strokeStyle = 'rgba(255, 178, 108, 0.9)'; x.lineWidth = 3; x.shadowBlur = 14;
  x.beginPath(); x.arc(0, 0, 486, 0, Math.PI * 2); x.stroke();
  x.lineWidth = 8; x.beginPath(); x.arc(0, 0, 458, 0, Math.PI * 2); x.stroke();
  x.strokeStyle = 'rgba(225, 86, 58, 0.7)'; x.lineWidth = 2;
  x.beginPath(); x.arc(0, 0, 500, 0, Math.PI * 2); x.stroke();
  // tick marks between the rings
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2, long = i % 5 === 0;
    x.strokeStyle = long ? 'rgba(255, 196, 128, 0.8)' : 'rgba(255, 150, 90, 0.4)';
    x.lineWidth = long ? 4 : 2;
    x.beginPath(); x.moveTo(Math.cos(a) * 462, Math.sin(a) * 462); x.lineTo(Math.cos(a) * (long ? 480 : 474), Math.sin(a) * (long ? 480 : 474)); x.stroke();
  }
  // diamond glyphs on the rune circle
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, R = 436;
    x.save(); x.translate(Math.cos(a) * R, Math.sin(a) * R); x.rotate(a);
    x.fillStyle = i % 3 === 0 ? 'rgba(235, 84, 72, 0.9)' : 'rgba(255, 184, 112, 0.82)';
    x.shadowBlur = 16;
    x.beginPath(); x.moveTo(13, 0); x.lineTo(0, 7); x.lineTo(-13, 0); x.lineTo(0, -7); x.closePath(); x.fill();
    x.restore();
  }
  // inner faint circle + radial spokes with little glyph bars
  x.shadowBlur = 8;
  x.strokeStyle = 'rgba(255, 160, 96, 0.3)'; x.lineWidth = 2;
  x.beginPath(); x.arc(0, 0, 408, 0, Math.PI * 2); x.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    x.strokeStyle = 'rgba(255, 150, 86, 0.2)'; x.lineWidth = 3;
    x.beginPath(); x.moveTo(Math.cos(a) * 300, Math.sin(a) * 300); x.lineTo(Math.cos(a) * 408, Math.sin(a) * 408); x.stroke();
    x.save(); x.translate(Math.cos(a) * 354, Math.sin(a) * 354); x.rotate(a + Math.PI / 2);
    x.fillStyle = 'rgba(255, 196, 132, 0.5)';
    for (let k = 0; k < 3; k++) x.fillRect(-17, -21 + k * 16, 34, 4);
    x.restore();
  }
  x.restore();
  return tex(c);
}

// ---------------------------------------------------------------------
// Paper lantern / shoji window panes (warm glowing lattice for the pagoda)
// ---------------------------------------------------------------------
export function makeWindowTexture() {
  const W = 64, H = 88, c = canvas(W, H), x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#ffd58a'); g.addColorStop(0.55, '#ffb052'); g.addColorStop(1, '#d9762c');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  // warm hotspot in the paper
  const rg = x.createRadialGradient(W * 0.5, H * 0.46, 2, W * 0.5, H * 0.5, H * 0.55);
  rg.addColorStop(0, 'rgba(255, 246, 214, 0.85)'); rg.addColorStop(1, 'rgba(255, 200, 120, 0)');
  x.fillStyle = rg; x.fillRect(0, 0, W, H);
  // dark wooden lattice
  x.strokeStyle = 'rgba(26, 14, 12, 0.92)'; x.lineCap = 'square';
  x.lineWidth = 5; x.strokeRect(2.5, 2.5, W - 5, H - 5);
  x.lineWidth = 3;
  for (let i = 1; i <= 2; i++) { x.beginPath(); x.moveTo((W * i) / 3, 0); x.lineTo((W * i) / 3, H); x.stroke(); }
  for (let i = 1; i <= 3; i++) { x.beginPath(); x.moveTo(0, (H * i) / 4); x.lineTo(W, (H * i) / 4); x.stroke(); }
  return tex(c);
}
