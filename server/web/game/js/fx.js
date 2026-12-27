// =====================================================================
// Shadow Clash — transient visual effects (sparks, arcs, shockwaves)
// =====================================================================
import * as THREE from 'three';

const easeOut = (k) => 1 - Math.pow(1 - k, 3);

export class FX {
  constructor(scene, textures) {
    this.scene = scene;
    this.tex = textures;
    this.items = [];
    this.rand = () => Math.random();
  }

  _sprite({ map = this.tex.glow, color = 0xffffff, x = 0, y = 1, z = 0, s0 = 0.4, s1 = 1.4, life = 0.25, opacity = 1, vx = 0, vy = 0, vz = 0, gravity = 0, rot = 0, vrot = 0, power = 1.5, delay = 0, additive = true }) {
    const mat = new THREE.SpriteMaterial({ map, color, transparent: true, opacity: 0, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: false });
    const sp = new THREE.Sprite(mat);
    sp.position.set(x, y, z); sp.scale.set(s0, s0, 1); sp.material.rotation = rot;
    sp.visible = delay <= 0;
    this.scene.add(sp);
    this.items.push({ obj: sp, kind: 'sprite', life: -delay, max: life, s0, s1, opacity, vx, vy, vz, gravity, vrot, power });
  }

  _arc({ color = 0xffffff, x = 0, y = 1.2, z = 0.2, r0 = 0.5, r1 = 1.2, life = 0.2, opacity = 0.95, thickness = 0.07, start = -1.3, sweep = 2.2, tilt = 0, spin = 0, sx = 1, sy = 1 }) {
    const geo = new THREE.TorusGeometry(1, thickness, 6, 28, sweep);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(tilt, 0, start); m.scale.set(r0 * sx, r0 * sy, 1);
    this.scene.add(m);
    this.items.push({ obj: m, kind: 'arc', life: 0, max: life, r0, r1, opacity, vrot: spin, sx, sy, power: 1.4 });
  }

  update(dt) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]; it.life += dt;
      if (it.life < 0) continue;
      it.obj.visible = true;
      const k = Math.min(1, it.life / it.max);
      if (it.kind === 'sprite') {
        const s = it.s0 + (it.s1 - it.s0) * easeOut(k);
        it.obj.scale.set(s, s, 1);
        it.obj.position.x += it.vx * dt; it.obj.position.y += it.vy * dt; it.obj.position.z += it.vz * dt;
        it.vy -= it.gravity * dt;
        it.obj.material.rotation += it.vrot * dt;
        it.obj.material.opacity = it.opacity * Math.pow(1 - k, it.power);
      } else {
        const r = it.r0 + (it.r1 - it.r0) * easeOut(k);
        it.obj.scale.set(r * it.sx, r * it.sy, 1);
        it.obj.rotation.z += it.vrot * dt;
        it.obj.material.opacity = it.opacity * Math.pow(1 - k, it.power);
      }
      if (it.life >= it.max) {
        this.scene.remove(it.obj);
        it.obj.geometry.dispose(); it.obj.material.dispose();
        this.items.splice(i, 1);
      }
    }
  }

  clear() {
    for (const it of this.items) { this.scene.remove(it.obj); it.obj.geometry.dispose(); it.obj.material.dispose(); }
    this.items.length = 0;
  }

  // ------------------------------------------------------------- presets
  spawnSlash(x, y, color, facing, type = 'kick') {
    const heavy = type === 'heavy';
    const f = facing || 1;
    const start = f > 0 ? -2.0 : -1.15, start2 = f > 0 ? -1.9 : -1.25;
    const tilt = f > 0 ? 0.25 : -0.25;
    // wide soft halo behind the swipe
    this._sprite({ color, x: x + f * 0.45, y, z: 0.2, s0: 0.65, s1: heavy ? 3.7 : 2.5, life: heavy ? 0.3 : 0.22, opacity: 0.62, power: 1.9 });
    // broad translucent comet tail, then the saturated blade, then the white-hot core
    this._arc({ color, x: x + f * 0.42, y, z: 0.19, r0: heavy ? 0.5 : 0.38, r1: heavy ? 1.6 : 1.1, life: heavy ? 0.3 : 0.2, opacity: 0.42, thickness: heavy ? 0.21 : 0.15, start, sweep: 2.3 * f, tilt, spin: f * 3.2, power: 1.7 });
    this._arc({ color, x: x + f * 0.42, y, z: 0.22, r0: heavy ? 0.52 : 0.4, r1: heavy ? 1.42 : 1.0, life: heavy ? 0.27 : 0.2, opacity: 1.0, thickness: heavy ? 0.1 : 0.068, start, sweep: 2.25 * f, tilt, spin: f * 3.2 });
    this._arc({ color: 0xffffff, x: x + f * 0.45, y, z: 0.24, r0: heavy ? 0.46 : 0.35, r1: heavy ? 1.2 : 0.84, life: heavy ? 0.21 : 0.15, opacity: 0.92, thickness: heavy ? 0.04 : 0.028, start: start2, sweep: 1.95 * f, tilt, spin: f * 3.2 });
    // streak sparks thrown along the arc, plus a few slow drifting embers
    const n = heavy ? 20 : 11;
    for (let i = 0; i < n; i++) {
      const along = (this.rand() - 0.5) * 1.8, a = along + (f > 0 ? 0.4 : Math.PI - 0.4);
      const sp = 2.0 + this.rand() * (heavy ? 5.4 : 3.0);
      const spark = i % 3 !== 0;
      this._sprite({
        color: spark ? (i % 4 === 0 ? 0xffffff : color) : color, x: x + f * (0.25 + this.rand() * 0.9), y: y + (this.rand() - 0.5) * 1.2, z: 0.3,
        s0: (spark ? 0.13 + this.rand() * 0.14 : 0.09) * (heavy ? 1.35 : 1), s1: 0.015, life: (spark ? 0.2 + this.rand() * 0.2 : 0.36 + this.rand() * 0.26),
        opacity: 0.95, vx: Math.cos(a) * sp + f * 1.3, vy: Math.sin(a) * sp * 0.75 + 0.9, vz: 0.2, gravity: spark ? 4.5 : 1.2, power: 1.15,
      });
    }
  }

  spawnHit(x, y, color, heavy = false, blocked = false) {
    const c = blocked ? 0x9be4ff : color;
    const big = heavy ? 1.6 : 1;
    this._sprite({ map: this.tex.glow, color: 0xffffff, x, y, z: 0.42, s0: 0.45 * big, s1: 1.9 * big, life: 0.12, opacity: 0.95, power: 2.2 });
    this._sprite({ map: this.tex.shock, color: c, x, y, z: 0.4, s0: 0.35 * big, s1: (blocked ? 1.1 : 1.9) * big, life: 0.26, opacity: 0.9, power: 1.6, rot: this.rand() * 3 });
    this._sprite({ map: this.tex.shock, color: 0xffffff, x, y, z: 0.41, s0: 0.2 * big, s1: 1.15 * big, life: 0.18, opacity: 0.8, power: 2 });
    const n = blocked ? 7 : (heavy ? 20 : 12);
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2, sp = (1.4 + this.rand() * 5.2) * big;
      this._sprite({ color: i % 4 === 0 ? 0xffffff : c, x, y, z: 0.45, s0: (0.12 + this.rand() * 0.18) * big, s1: 0.01, life: 0.2 + this.rand() * 0.24, opacity: 0.95, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.8 + 0.8, vz: 0.5 + this.rand(), gravity: 7, power: 1.1 });
    }
    if (blocked) {
      this._sprite({ map: this.tex.shield, color: c, x, y, z: 0.35, s0: 0.75, s1: 1.45, life: 0.2, opacity: 0.85, power: 2 });
    }
    if (heavy) {
      for (let i = 0; i < 3; i++) this._sprite({ map: this.tex.shock, color: c, x, y, z: 0.38, s0: 0.5, s1: 2.9 + i * 0.5, life: 0.32 + i * 0.08, opacity: 0.5 - i * 0.12, power: 1.8 });
    }
  }

  spawnGuardBreak(x, y, color) {
    this._sprite({ map: this.tex.shock, color: 0xdff4ff, x, y, z: 0.42, s0: 0.4, s1: 3.4, life: 0.36, opacity: 0.95, power: 1.6 });
    this._sprite({ map: this.tex.shield, color, x, y, z: 0.38, s0: 1.0, s1: 2.5, life: 0.3, opacity: 0.9, power: 1.8 });
    this._sprite({ map: this.tex.glow, color: 0xffffff, x, y, z: 0.43, s0: 0.5, s1: 2.2, life: 0.14, opacity: 0.95, power: 2 });
    for (let i = 0; i < 22; i++) {
      const a = this.rand() * Math.PI * 2, sp = 2 + this.rand() * 5.5;
      this._sprite({ color: i % 3 === 0 ? 0xdff4ff : color, x, y, z: 0.45, s0: 0.14 + this.rand() * 0.2, s1: 0.01, life: 0.28 + this.rand() * 0.3, opacity: 0.95, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.85 + 1, vz: 0.6, gravity: 6, power: 1.1 });
    }
  }

  spawnBurst(x, y, color, count = 16, scale = 1) {
    this._sprite({ map: this.tex.shock, color, x, y, z: 0.4, s0: 0.35 * scale, s1: 2.1 * scale, life: 0.28, opacity: 0.9, power: 1.7 });
    this._sprite({ map: this.tex.glow, color, x, y, z: 0.42, s0: 0.5 * scale, s1: 2.4 * scale, life: 0.2, opacity: 0.9, power: 2 });
    for (let i = 0; i < count; i++) {
      const a = this.rand() * Math.PI * 2, sp = (1.5 + this.rand() * 4.6) * scale;
      this._sprite({ color: i % 3 === 0 ? 0xffffff : color, x, y, z: 0.45, s0: 0.12 + this.rand() * 0.16, s1: 0.01, life: 0.24 + this.rand() * 0.3, opacity: 0.9, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.8 + 0.6, vz: 0.4, gravity: 5, power: 1.15 });
    }
  }

  spawnDash(x, y, color, dir) {
    for (let i = 0; i < 5; i++) {
      this._sprite({ color, x: x - dir * (0.1 + i * 0.16), y: y + 0.45 + this.rand() * 1.1, z: 0.1, s0: 0.55, s1: 0.12, life: 0.24 + i * 0.02, opacity: 0.5, vx: -dir * 1.6, vy: 0.15, power: 1.3 });
    }
    this._arc({ color, x, y: y + 0.7, z: 0.18, r0: 0.4, r1: 0.9, life: 0.2, opacity: 0.55, thickness: 0.05, start: dir > 0 ? 0.6 : 2.2, sweep: 1.5 * dir, spin: dir * 2 });
  }

  spawnKO(x, y, color, heavy = true) {
    this._sprite({ map: this.tex.glow, color: 0xffffff, x, y, z: 0.5, s0: 1.0, s1: 5.5, life: 0.3, opacity: 0.95, power: 2 });
    for (let r = 0; r < 3; r++) this._sprite({ map: this.tex.shock, color: r === 1 ? 0xffffff : color, x, y, z: 0.48, s0: 0.6, s1: 4.6 + r * 1.2, life: 0.48 + r * 0.1, opacity: 0.75 - r * 0.16, power: 1.7, delay: r * 0.05 });
    for (let i = 0; i < 34; i++) {
      const a = this.rand() * Math.PI * 2, sp = 3 + this.rand() * 8;
      this._sprite({ color: i % 4 === 0 ? 0xffffff : color, x, y, z: 0.5, s0: 0.14 + this.rand() * 0.26, s1: 0.01, life: 0.35 + this.rand() * 0.42, opacity: 0.95, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp * 0.75 + 2, vz: 0.8, gravity: 8, power: 1.15 });
    }
    for (const dx of [-1, 1]) this._arc({ color, x: x + dx * 0.2, y, z: 0.3, r0: 0.6, r1: 2.6, life: 0.42, opacity: 0.85, thickness: 0.08, start: dx > 0 ? -1.2 : 1.4, sweep: 1.8 * dx, tilt: dx * 0.3, spin: dx * 2.4 });
  }

  spawnJumpDust(x, y, color = 0xa8b2c8) {
    for (let i = 0; i < 4; i++) {
      this._sprite({ map: this.tex.puff, color, x: x + (this.rand() - 0.5) * 0.5, y: y + 0.12, z: 0.15, s0: 0.5, s1: 1.15, life: 0.42, opacity: 0.34, vx: (this.rand() - 0.5) * 0.9, vy: 0.3, power: 1.8, additive: false });
    }
  }
}
