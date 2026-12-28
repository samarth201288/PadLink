// =====================================================================
// Taddow Clash — fighter state machine, moves and procedural animation
// =====================================================================
import * as THREE from 'three';

export const BLAST_COST = 35;
export const ARENA_HALF = 4.55;
export const PUSH_DIST = 0.86;
export const GRAVITY = 18.5;
export const MAX_HEALTH = 300;

// Recoil / fairness budget:
// - light hitstun is shorter than the attacker's next attack can become active,
//   so a defender who mashes a punch can always counter-poke out of jab pressure;
// - only the intended punch1 -> punch2 -> punch3 chain (and kick -> heavy) links,
//   because chain cancels start before the defender's stun ends;
// - hits shove the defender away harder than the attacker's lunge closes in, so
//   repeated pokes push the fight apart instead of pinning one side down;
// - recovery, blockstun and hitstop stay short so both fighters return to neutral.
export const MOVES = {
  punch1: { label: 'JAB', startup: 0.065, active: 0.075, recovery: 0.10, reach: 1.34, dmg: 5, hitstun: 0.15, blockstun: 0.10, kb: 2.2, meter: 6, guardDmg: 8, hitstop: 0.022, lunge: 0.24, heavyFx: false, slash: null, next: { punch: 'punch2' } },
  punch2: { label: 'CROSS', startup: 0.07, active: 0.075, recovery: 0.11, reach: 1.4, dmg: 6, hitstun: 0.20, blockstun: 0.10, kb: 2.3, meter: 7, guardDmg: 10, hitstop: 0.028, lunge: 0.26, heavyFx: false, slash: null, next: { punch: 'punch3', heavy: 'heavy' } },
  punch3: { label: 'THREE-FANG', startup: 0.1, active: 0.09, recovery: 0.18, reach: 1.5, dmg: 9, hitstun: 0.20, blockstun: 0.13, kb: 3.8, meter: 10, guardDmg: 15, hitstop: 0.045, lunge: 0.4, heavyFx: false, slash: 'kick', slashY: 1.15, next: null },
  kick: { label: 'CRESCENT KICK', startup: 0.13, active: 0.1, recovery: 0.17, reach: 1.72, dmg: 10, hitstun: 0.22, blockstun: 0.13, kb: 3.2, meter: 10, guardDmg: 16, hitstop: 0.04, lunge: 0.4, heavyFx: true, slash: 'kick', slashY: 1.15, next: { heavy: 'heavy' } },
  sweep: { label: 'SWEEP', startup: 0.15, active: 0.1, recovery: 0.22, reach: 1.68, dmg: 8, hitstun: 0.34, blockstun: 0.14, kb: 2.4, lift: 2.7, knockdown: true, meter: 9, guardDmg: 14, hitstop: 0.045, lunge: 0.38, heavyFx: false, slash: 'kick', slashY: 0.45, next: null },
  heavy: { label: 'SHADOW BREAKER', startup: 0.27, active: 0.11, recovery: 0.28, reach: 1.86, dmg: 17, hitstun: 0.42, blockstun: 0.18, kb: 4.6, lift: 4.9, knockdown: true, meter: 16, guardDmg: 36, hitstop: 0.06, lunge: 0.62, heavyFx: true, slash: 'heavy', slashY: 1.2, next: null },
  airpunch: { label: 'AIR STRIKE', startup: 0.06, active: 0.1, recovery: 0.08, reach: 1.32, dmg: 6, hitstun: 0.18, blockstun: 0.10, kb: 2.2, meter: 7, guardDmg: 9, hitstop: 0.026, lunge: 0, air: true, heavyFx: false, slash: 'punch', slashY: 0.3, next: null },
  airkick: { label: 'DIVE KICK', startup: 0.09, active: 0.2, recovery: 0.09, reach: 1.62, dmg: 9, hitstun: 0.22, blockstun: 0.13, kb: 2.6, meter: 10, guardDmg: 14, hitstop: 0.036, lunge: 0, air: true, heavyFx: true, slash: 'kick', slashY: 0.25, next: null },
  palm: { label: 'SHADOW PALM', startup: 0.11, active: 0.08, recovery: 0.16, reach: 1.58, dmg: 5, hitstun: 0.20, blockstun: 0.11, kb: 3.4, meter: 5, guardDmg: 12, hitstop: 0.034, lunge: 0.35, heavyFx: false, slash: 'punch', slashY: 1.15, sfx: 'palm', next: null },
  blast: { label: 'SHADOW BLAST', startup: 0.24, active: 0.04, recovery: 0.26, reach: 0, dmg: 0, meter: 0, projectile: true, next: null },
};
const KNOCKDOWN_TIME = 0.48, GETUP_TIME = 0.24, GUARDBREAK_TIME = 0.78;

const NEUTRAL = {
  hipY: -0.06, hipZ: 0, torsoX: 0.08, torsoY: 0.12, torsoZ: 0, headX: -0.04, headY: -0.1,
  shLx: -0.95, shLy: 0, shLz: 0.32, elLx: -1.5, elLz: 0,
  shRx: -0.42, shRy: 0, shRz: -0.38, elRx: -1.72, elRz: 0,
  thLx: -0.34, thLz: 0.05, knLx: 0.5, ftLx: -0.14,
  thRx: 0.26, thRz: -0.07, knRx: 0.42, ftRx: -0.6,
};

const POSE_WIND = {
  punch1: { shLx: -0.55, shLz: 0.45, elLx: -2.05, torsoY: 0.34, hipZ: -0.04 },
  punch2: { shRx: 0.15, shRz: -0.4, elRx: -2.2, torsoY: -0.38, hipZ: -0.04 },
  punch3: { shRx: 0.3, shRz: -0.95, elRx: -1.45, torsoY: -0.55, torsoX: 0.02 },
  kick: { thRx: -0.9, knRx: 1.65, torsoY: -0.25, torsoX: -0.06, hipY: -0.03, shLx: -0.75, shRx: -0.5 },
  sweep: { hipY: -0.4, torsoX: 0.3, torsoY: -0.1, thRx: -0.7, knRx: 1.5, thLx: -1.2, knLx: 1.8, shLx: -0.9, shRx: -0.6, ftLx: -0.5, ftRx: -1.2 },
  heavy: { torsoY: -0.75, torsoX: -0.12, hipY: 0.02, thRx: 0.35, knRx: 0.55, thLx: -0.3, knLx: 0.5, shRx: 0.65, shRz: -0.9, elRx: -0.9, shLx: -1.15, shLz: 0.45, elLx: -1.3 },
  airpunch: { shLx: -0.8, shLz: 0.42, elLx: -1.95, torsoX: 0.16, torsoY: 0.3 },
  airkick: { thRx: -0.7, knRx: 1.5, thLx: -0.5, knLx: 1.4, torsoX: 0.15 },
  palm: { shLx: -0.9, shRx: -0.9, shLz: 0.6, shRz: -0.6, elLx: -1.95, elRx: -1.95, torsoY: 0.25, torsoX: 0.02, hipZ: -0.04 },
  blast: { shLx: 0.4, shLz: 0.75, elLx: -1.9, shRx: 0.4, shRz: -0.75, elRx: -1.9, torsoY: -0.45, torsoX: -0.15, hipY: -0.1, thLx: -0.3, knLx: 0.75, thRx: 0.35, knRx: 0.7, ftLx: -0.4, ftRx: -0.95 },
};
const POSE_STRIKE = {
  punch1: { shLx: -1.62, shLy: 0, shLz: -0.02, elLx: -0.06, torsoY: -0.42, torsoX: 0.22, hipZ: 0.16, shRx: -0.35, elRx: -1.8, headY: 0.15 },
  punch2: { shRx: -1.62, shRz: 0.06, elRx: -0.05, torsoY: 0.45, torsoX: 0.24, hipZ: 0.2, shLx: -0.55, elLx: -1.6, headY: -0.1 },
  punch3: { shRx: -1.5, shRz: 0.55, elRx: -0.35, torsoY: 0.62, torsoX: 0.26, hipZ: 0.24, shLx: -0.3, shLz: 0.5, elLx: -1.1 },
  kick: { thRx: -1.62, thRz: -0.12, knRx: 0.04, ftRx: 0.35, torsoX: -0.28, torsoY: 0.3, hipY: -0.02, hipZ: 0.05, thLx: -0.08, knLx: 0.22, shLx: -0.35, shLz: 0.65, elLx: -0.75, shRx: 0.55, shRz: -0.5, elRx: -0.5, headX: 0.15, ftLx: 0 },
  sweep: { hipY: -0.46, torsoX: 0.4, torsoY: 0.4, thRx: -1.22, thRz: -0.25, knRx: 0.02, ftRx: 0.4, thLx: -1.32, knLx: 1.95, ftLx: -0.55, shLx: -0.45, shLz: 0.8, elLx: -0.8, shRx: 0.4, shRz: -0.55, elRx: -0.6, headY: 0.1 },
  heavy: { thRx: -1.68, thRz: -0.16, knRx: 0.02, ftRx: 0.4, torsoX: -0.42, torsoY: 0.75, torsoZ: 0.12, hipY: 0.04, hipZ: 0.08, thLx: 0.18, knLx: 0.3, ftLx: 0.3, shLx: 0.65, shLz: 0.95, elLx: -0.35, shRx: 0.5, shRz: -0.9, elRx: -0.45, headX: 0.3 },
  airpunch: { shLx: -0.75, shLz: 0.1, elLx: -0.05, torsoX: 0.42, torsoY: -0.25, shRx: 0.3, elRx: -1.4, thLx: -0.7, knLx: 1.2, thRx: -0.1, knRx: 1.3, ftLx: 0.2, ftRx: 0.2 },
  airkick: { thRx: -1.15, knRx: 0.03, ftRx: 0.35, thLx: 0.15, knLx: 1.25, ftLx: 0.2, torsoX: 0.28, torsoY: 0.25, shLx: -0.6, shLz: 0.75, elLx: -0.7, shRx: 0.5, shRz: -0.7, elRx: -0.5, hipY: 0.02 },
  palm: { shLx: -1.5, shLz: 0.28, elLx: -0.12, shRx: -1.5, shRz: -0.28, elRx: -0.12, torsoX: 0.26, torsoY: -0.1, hipZ: 0.16, thLx: -0.55, knLx: 0.55, thRx: 0.45, knRx: 0.3, ftLx: -0.1, ftRx: -0.8 },
  blast: { shLx: -1.52, shLz: 0.2, elLx: -0.1, shRx: -1.52, shRz: -0.2, elRx: -0.1, torsoX: 0.3, torsoY: 0.15, hipZ: 0.14, thLx: -0.58, knLx: 0.62, thRx: 0.5, knRx: 0.32, ftLx: -0.1, ftRx: -0.8 },
};

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeOut = (k) => 1 - Math.pow(1 - k, 3);
const easeIn = (k) => k * k;
const smooth = (k) => k * k * (3 - 2 * k);

function buildPose(base, overrides, autoFeet = true) {
  const p = { ...base, ...overrides };
  if (autoFeet) {
    if (!('ftLx' in overrides)) p.ftLx = -(p.thLx + p.knLx) * 0.88;
    if (!('ftRx' in overrides)) p.ftRx = -(p.thRx + p.knRx) * 0.88;
  }
  return p;
}
function mixPose(a, b, k) {
  const out = {};
  for (const key in a) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

export class Fighter {
  constructor({ id, name, kind, x, facing, model, textures, scene, fxColor = 0xff6a45, shieldColor = 0xffc06a, tag = 'P1' }) {
    this.id = id; this.name = name; this.kind = kind; this.tag = tag;
    this.model = model; this.rig = model.rig; this.body = model.body;
    this.scene = scene; this.fxColor = fxColor; this.shieldColor = shieldColor;
    this.seed = id * 1.7;
    this.maxHealth = MAX_HEALTH;
    this._swing = { x: 0, y: 0 };
    this._wallBounceCd = 0;

    this.group = new THREE.Group();
    this.group.add(this.body);
    scene.add(this.group);
    // guard shield (billboard in front of the fighter)
    this.shieldMat = new THREE.SpriteMaterial({ map: textures.shield, color: shieldColor, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.shield = new THREE.Sprite(this.shieldMat);
    this.shield.visible = false; scene.add(this.shield);
    // shadow energy aura — lights up softly once a Shadow Blast is charged
    this.auraMat = new THREE.SpriteMaterial({ map: textures.glow, color: fxColor, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    this.aura = new THREE.Sprite(this.auraMat);
    this.aura.visible = false; scene.add(this.aura);
    // soft blob shadow under the fighter (grounds them even when real-time shadows are off)
    this.blobMat = new THREE.MeshBasicMaterial({ map: textures.puff, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false });
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1.75, 1.05), this.blobMat);
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.035;
    this.blob.renderOrder = 1;
    this.group.add(this.blob);

    // shared cache for scratch
    this._warm = { ...NEUTRAL };
    this.pose = { ...NEUTRAL };
    this.targetPose = { ...NEUTRAL };
    this.resetRound(x, facing, 20);
  }

  dispose() {
    this.scene.remove(this.group); this.scene.remove(this.shield); this.scene.remove(this.aura);
    this.shieldMat.dispose(); this.auraMat.dispose(); this.blobMat.dispose(); this.blob.geometry.dispose();
  }

  setVisible(v) {
    this.group.visible = v;
    this.shield.visible = v && this.shieldMat.opacity > 0.02;
    this.aura.visible = v && (this.state !== 'ko') && this.meter >= BLAST_COST;
  }

  resetRound(x, facing, startMeter = 20) {
    this.x = x; this.y = 0; this.velX = 0; this.velY = 0; this.facing = facing;
    this.health = this.maxHealth; this.meter = startMeter; this.guard = 100; this.guardDelay = 0;
    this.state = 'idle'; this.stateTime = 0; this.move = null; this.moveName = '';
    this.moveTime = 0; this.hitDone = false; this.whooshDone = false; this.queued = null;
    this.hitstun = 0; this.hitstunDur = 0.01; this.hitTimer = 0; this.hitPower = 1;
    this.blockstunTimer = 0; this.guardTimer = 0; this.getupTimer = 0; this.knockdownTimer = 0;
    this.dashTime = 0; this.dashDir = facing; this.dashCooldown = 0; this.invuln = 0;
    this.grounded = true; this.airAttackUsed = false; this.walkPhase = 0; this.fallAngle = 0;
    this.flash = 0; this.shieldOpacity = 0; this.koFromChip = false;
    this.input = null; this.comboHits = 0; this.comboDamage = 0; this.comboTimer = 0; this.maxCombo = 0;
    this.pose = { ...NEUTRAL }; this.targetPose = { ...NEUTRAL };
    this._swing.x = 0; this._swing.y = 0; this._wallBounceCd = 0; this._lean = 0;
    this.body.rotation.set(0, 0, 0); this.body.position.set(0, 0, 0);
    this.group.position.set(x, 0, 0); this.group.rotation.y = facing * Math.PI / 2;
    this.group.visible = true;
    this._applyPose(this.pose);
    this._updateShield(0, 0);
    if (this.aura) { this.aura.visible = false; this.auraMat.opacity = 0; }
  }

  /** Bring a knocked-out fighter back to their feet (single-player second wind). */
  revive(x, facing, healthRatio = 1) {
    const rx = clamp(x, -ARENA_HALF + 0.15, ARENA_HALF - 0.15);
    this.x = rx; this.y = 0; this.velX = 0; this.velY = 0; this.facing = facing || this.facing;
    this.health = Math.max(1, this.maxHealth * healthRatio); this.guard = 100; this.guardDelay = 0;
    this.state = 'idle'; this.stateTime = 0; this.move = null; this.moveName = '';
    this.moveTime = 0; this.hitDone = false; this.whooshDone = false; this.queued = null;
    this.hitstun = 0; this.hitstunDur = 0.01; this.hitTimer = 0; this.hitPower = 1;
    this.blockstunTimer = 0; this.guardTimer = 0; this.getupTimer = 0; this.knockdownTimer = 0;
    this.dashTime = 0; this.dashCooldown = 0; this.invuln = 1.15;
    this.grounded = true; this.airAttackUsed = false; this.fallAngle = 0; this.flash = 0;
    this.shieldOpacity = 0; this.koFromChip = false; this._landedOnce = false;
    this.comboHits = 0; this.comboDamage = 0; this.comboTimer = 0;
    this.pose = { ...NEUTRAL }; this.targetPose = { ...NEUTRAL };
    this._swing.x = 0; this._swing.y = 0; this._lean = 0;
    this.body.rotation.set(0, 0, 0); this.body.position.set(0, 0, 0);
    this.group.position.set(rx, 0, 0); this.group.rotation.y = this.facing * Math.PI / 2;
    this.group.visible = true;
    if (this.aura) { this.aura.visible = false; this.auraMat.opacity = 0; }
  }

  faceOpponent(opp) { if (this.grounded && this.state !== 'attack' && this.state !== 'dash') this.facing = opp.x >= this.x ? 1 : -1; }

  // ------------------------------------------------------------- input
  _queueFromInput(inp, allowMove = true) {
    if (inp.blast) this.queued = { action: 'blast', t: 0.3 };
    else if (inp.heavy) this.queued = { action: 'heavy', t: 0.3 };
    else if (inp.kick) this.queued = { action: 'kick', t: 0.3, down: !!inp.down };
    else if (inp.punch) this.queued = { action: 'punch', t: 0.3 };
  }

  handleInput(inp, opp, ctx) {
    this.input = inp;
    this.faceOpponent(opp);
    const st = this.state;

    if (st === 'attack') { this._queueFromInput(inp); return; }
    if (st === 'hit' || st === 'blockstun' || st === 'guardbreak' || st === 'getup') { this._queueFromInput(inp); return; }
    if (st === 'ko' || st === 'knockdown' || st === 'dash') return;

    if (!this.grounded || st === 'jump') {
      if (!this.airAttackUsed && this.state === 'jump') {
        if (inp.punch) { this.startMove('airpunch', ctx); return; }
        if (inp.kick) { this.startMove('airkick', ctx); return; }
      }
      return;
    }

    // attacks
    if (inp.blast) { this.startMove(this.meter >= BLAST_COST ? 'blast' : 'palm', ctx); return; }
    if (inp.heavy) { this.startMove('heavy', ctx); return; }
    if (inp.kick) { this.startMove(inp.down ? 'sweep' : 'kick', ctx); return; }
    if (inp.punch) { this.startMove('punch1', ctx); return; }

    // dash
    if (inp.dash && this.dashCooldown <= 0) { this.startDash(inp, ctx); return; }

    // guard
    if (inp.guard) { this.state = 'block'; this.velX = 0; return; }
    if (this.state === 'block') this.state = 'idle';

    // jump
    if (inp.jump) { this.startJump(inp.x, ctx); return; }

    if (inp.down) { this.state = 'crouch'; this.velX = 0; return; }

    if (Math.abs(inp.x) > 0.12) {
      this.state = 'walk';
      const forward = Math.sign(inp.x) === this.facing;
      this.velX = inp.x * (forward ? 3.4 : 2.7);
    } else {
      this.state = 'idle'; this.velX = 0;
    }
  }

  // ------------------------------------------------------------- actions
  startMove(name, ctx) {
    const m = MOVES[name];
    if (!m) return;
    this.state = 'attack'; this.move = m; this.moveName = name; this.moveTime = 0;
    this.hitDone = false; this.whooshDone = false; this.slashDone = false; this.queued = null;
    this.velX = 0;
    if (m.air) { this.airAttackUsed = true; this.grounded = false; if (this.y < 0.01) { this.y = 0.01; this.velY = 0.5; } }
    if (m.projectile && this.meter < BLAST_COST) { this.move = MOVES.palm; this.moveName = 'palm'; this.moveTime = 0; }
    if (ctx && ctx.onAttackStart) ctx.onAttackStart(this, this.moveName);
  }

  startDash(inp, ctx) {
    this.state = 'dash'; this.dashTime = 0;
    this.dashDir = Math.abs(inp.x) > 0.3 ? Math.sign(inp.x) : this.facing;
    this.dashCooldown = 0.62; this.invuln = Math.max(this.invuln, 0.16);
    this.velX = 0; this.queued = null;
    if (ctx && ctx.onDashStart) ctx.onDashStart(this);
    if (ctx) {
      ctx.audio.dash();
      ctx.fx.spawnDash(this.x, this.y, this.fxColor, this.dashDir);
      ctx.arena.addPuff(this.x, 0.2, 0.2, 0x8a93a8, 0.8, 0.28);
    }
  }

  startJump(ix, ctx) {
    this.state = 'jump'; this.y = 0.001; this.velY = 6.75; this.velX = ix * 2.8; this.grounded = false;
    this.airAttackUsed = false; this.queued = null;
    if (ctx && ctx.onJumpStart) ctx.onJumpStart(this);
    if (ctx) { ctx.audio.jump(); ctx.fx.spawnJumpDust(this.x, this.y); }
  }

  // ------------------------------------------------------------- combat results
  takeHit(attacker, move, dir, ctx, scale = 1) {
    const dmg = Math.max(1, move.dmg * scale);
    this.health = Math.max(0, this.health - dmg);
    this.meter = Math.min(100, this.meter + 4);
    this.move = null; this.queued = null; this.dashTime = 0; this.moveTime = 0;
    this.facing = -dir > 0 ? 1 : -1;
    this.velX = dir * move.kb;
    this.hitstunDur = move.hitstun; this.hitstun = move.hitstun; this.hitTimer = 0;
    this.hitPower = Math.min(1.8, 0.55 + move.dmg / 11);
    this.flash = 1;
    const dead = this.health <= 0;
    const launch = dead || !!move.knockdown;
    if (launch) {
      this.state = dead ? 'ko' : 'knockdown';
      this.velY = dead ? Math.max(3.6, move.lift || 0) : (move.lift || 2.8);
      this.velX = dir * (move.kb * 0.95 + (dead ? 1.1 : 0));
      this.y = Math.max(this.y, 0.02); this.grounded = false;
      this.knockdownTimer = dead ? 9999 : KNOCKDOWN_TIME;
      this.invuln = dead ? 0.05 : 0.22;
      if (dead) this.koFromChip = false;
    } else {
      this.state = 'hit'; this.grounded = true; this.y = 0; this.velY = 0;
    }
    return { dead, damage: dmg };
  }

  takeBlock(attacker, move, dir, ctx) {
    const chip = Math.max(1, Math.round(move.dmg * 0.11));
    this.health = Math.max(0, this.health - chip);
    this.guard -= move.guardDmg; this.guardDelay = 1.5;
    this.velX = dir * move.kb * 0.55;
    this.facing = -dir > 0 ? 1 : -1;
    this.move = null; this.queued = null;
    if (this.health <= 0) {
      this.state = 'ko'; this.grounded = false; this.y = 0.05; this.velY = 3.2; this.velX = dir * 3.2;
      this.fallAngle = 0; this.invuln = 0.05; this.koFromChip = true;
      return { dead: true, guardBreak: false, damage: chip };
    }
    if (this.guard <= 0) {
      this.guard = 42; this.state = 'guardbreak'; this.guardTimer = GUARDBREAK_TIME; this.velX = dir * 1.7; this.invuln = 0;
      return { dead: false, guardBreak: true, damage: chip };
    }
    this.state = 'blockstun'; this.blockstunTimer = move.blockstun; this.hitTimer = 0; this.invuln = 0;
    return { dead: false, guardBreak: false, damage: chip };
  }

  getHit(opp) {
    if (this.state !== 'attack' || !this.move || this.hitDone) return null;
    const m = this.move;
    if (m.projectile) return null;
    const t = this.moveTime;
    if (t < m.startup || t > m.startup + m.active) return null;
    if (opp.state === 'ko' || opp.state === 'knockdown' || opp.state === 'getup' || opp.invuln > 0) return null;
    const dx = (opp.x - this.x) * this.facing;
    if (dx < -0.3 || dx > m.reach + 0.22) return null;
    if (m.air) { if (Math.abs(this.y - opp.y) > 1.65) return null; }
    else if (opp.y > 1.35) return null;
    return m;
  }

  // ------------------------------------------------------------- update
  update(dt, opp, ctx) {
    this.stateTime += dt;
    if (this.invuln > 0) this.invuln = Math.max(0, this.invuln - dt);
    if (this.dashCooldown > 0) this.dashCooldown -= dt;
    if (this._wallBounceCd > 0) this._wallBounceCd -= dt;
    if (this.guardDelay > 0) this.guardDelay -= dt;
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 8.5);
    if (this.queued) { this.queued.t -= dt; if (this.queued.t <= 0) this.queued = null; }

    switch (this.state) {
      case 'attack': this._updateAttack(dt, ctx); break;
      case 'dash':
        this.dashTime += dt;
        { const k = clamp(this.dashTime / 0.22, 0, 1); this.x += this.dashDir * 14.5 * (1 - k * 0.72) * dt; }
        if (this.dashTime >= 0.22) { this.state = 'idle'; this.dashTime = 0; this.velX = 0; }
        break;
      case 'hit':
        this.hitstun -= dt; this.hitTimer += dt;
        if (this.hitstun <= 0 && this.grounded) { this.state = 'idle'; this.velX = 0; }
        break;
      case 'blockstun':
        this.blockstunTimer -= dt; this.hitTimer += dt;
        if (this.blockstunTimer <= 0) this.state = 'idle';
        break;
      case 'guardbreak':
        this.guardTimer -= dt; this.hitTimer += dt;
        if (this.guardTimer <= 0) { this.state = 'idle'; this.velX = 0; }
        break;
      case 'getup':
        this.getupTimer -= dt;
        if (this.getupTimer <= 0) { this.state = 'idle'; this.invuln = Math.max(this.invuln, 0.12); this.fallAngle = 0; }
        break;
      case 'knockdown':
        if (this.grounded) { this.knockdownTimer -= dt; if (this.knockdownTimer <= 0) { this.state = 'getup'; this.getupTimer = GETUP_TIME; this.invuln = 0.1; } }
        break;
      case 'block':
        if (!this.input || !this.input.guard) this.state = 'idle';
        break;
      case 'jump':
        // gentle air control: steering mid-air nudges horizontal speed toward the stick
        if (this.input && Math.abs(this.input.x) > 0.12 && !this.airAttackUsed) {
          const target = this.input.x * 3.3;
          this.velX += (target - this.velX) * Math.min(1, 2.8 * dt);
        }
        break;
      case 'idle':
        if (this.queued && this.grounded) this._consumeQueued(ctx);
        break;
      default: break;
    }

    // guard regeneration
    if (this.guardDelay <= 0 && this.state !== 'block' && this.state !== 'blockstun' && this.state !== 'guardbreak' && this.state !== 'ko') {
      this.guard = Math.min(100, this.guard + 19 * dt);
    }

    // vertical physics
    if (this.y > 0 || this.velY > 0) {
      this.velY -= GRAVITY * dt; this.y += this.velY * dt; this.grounded = false;
      if (this.y <= 0) { const impact = -this.velY; this.y = 0; this.velY = 0; this.grounded = true; this._onLand(ctx, impact); }
    } else { this.grounded = true; }

    // horizontal physics for non-walk states
    if (['hit', 'knockdown', 'ko', 'blockstun', 'guardbreak'].includes(this.state)) {
      this.x += this.velX * dt;
      const fr = (this.state === 'knockdown' || this.state === 'ko') ? (this.grounded ? 5.5 : 0.6) : 5.2;
      this.velX *= Math.exp(-fr * dt);
    } else if (this.state === 'attack') {
      this.x += this.velX * dt;
    } else if (this.state === 'jump' || this.state === 'walk') {
      this.x += this.velX * dt;
    }

    // arena boundary: heavy knockback bounces off the invisible wall with a dust kick
    if (Math.abs(this.x) > ARENA_HALF) {
      const side = this.x > 0 ? 1 : -1;
      const speed = Math.abs(this.velX);
      this.x = side * ARENA_HALF;
      if (speed > 2.8 && this._wallBounceCd <= 0 && ['hit', 'knockdown', 'ko', 'blockstun', 'guardbreak'].includes(this.state)) {
        this.velX = -this.velX * 0.44;
        this._wallBounceCd = 0.38;
        if (ctx) {
          if (ctx.arena) ctx.arena.addPuff(this.x - side * 0.15, Math.max(0.25, this.y + 0.35), 0.32, 0xa6b0c6, 1.25, 0.42);
          if (ctx.fx) ctx.fx.spawnJumpDust(this.x - side * 0.1, Math.max(0, this.y), 0xb8c2d8);
          if (ctx.onWallBounce) ctx.onWallBounce(this, speed);
        }
      } else this.velX = 0;
    }
    this.group.position.set(this.x, this.y, 0);
    this.group.rotation.y = this.facing * Math.PI / 2;

    // combo timers
    if (this.comboTimer > 0) { this.comboTimer -= dt; if (this.comboTimer <= 0) { this.comboHits = 0; this.comboDamage = 0; } }
  }

  _consumeQueued(ctx) {
    const q = this.queued; if (!q) return;
    this.queued = null;
    if (q.action === 'punch') this.startMove('punch1', ctx);
    else if (q.action === 'kick') this.startMove(q.down ? 'sweep' : 'kick', ctx);
    else if (q.action === 'heavy') this.startMove('heavy', ctx);
    else if (q.action === 'blast') this.startMove(this.meter >= BLAST_COST ? 'blast' : 'palm', ctx);
  }

  _updateAttack(dt, ctx) {
    const m = this.move; if (!m) { this.state = 'idle'; return; }
    this.moveTime += dt; const t = this.moveTime;

    // combo cancels / buffered follow-ups
    if (this.queued && m.next) {
      const next = m.next[this.queued.action];
      if (next && t >= m.startup + m.active * 0.55) {
        const q = this.queued; this.queued = null;
        if (next === 'heavy' || q.action !== 'blast') { this.startMove(next, ctx); return; }
      }
    }

    // forward lunge
    if (!m.air && m.lunge) {
      const span = m.startup + m.active;
      if (t < span) { const k = t / span; this.velX = this.facing * (m.lunge / (span * 0.72)) * (1.05 - k * 0.62); }
      else this.velX *= Math.exp(-12 * dt);
    }

    // active start: projectile / whoosh / slash arc
    if (!this.whooshDone && t >= m.startup) {
      this.whooshDone = true;
      if (m.projectile) {
        ctx.spawnProjectile(this, m);
      } else {
        if (m.heavyFx) ctx.audio.whoosh(true);
        else if (m.sfx !== 'palm') ctx.audio.whoosh(false);
        if (m.sfx === 'palm') { ctx.audio.whoosh(false); ctx.fx.spawnBurst(this.x + this.facing * 0.95, this.y + 1.15, this.fxColor, 6, 0.55); }
        if (m.slash) ctx.fx.spawnSlash(this.x + this.facing * 0.55, this.y + (m.slashY || 1.1), this.fxColor, this.facing, m.slash);
      }
    }

    const total = m.startup + m.active + m.recovery;
    if (t >= total) {
      if (m.air && !this.grounded) { this.state = 'jump'; this.move = null; }
      else { this.state = 'idle'; this.move = null; this.velX = 0; }
    }
  }

  _onLand(ctx, impact = 4) {
    // heavier falls kick up a bigger dust cloud (scaled by the landing speed)
    const dustK = Math.max(0.75, Math.min(1.9, impact * 0.13));
    if (this.state === 'jump') {
      this.state = 'idle'; this.velX = 0; if (ctx) { ctx.audio.land(); ctx.fx.spawnJumpDust(this.x, 0); if (ctx.arena && impact > 4.2) ctx.arena.addPuff(this.x, 0.22, 0.3, 0xaab3c6, 0.85 * dustK, 0.3); }
    } else if (this.state === 'attack' && this.move && this.move.air) {
      this.state = 'idle'; this.move = null; this.velX = 0; if (ctx) { ctx.audio.land(); ctx.fx.spawnJumpDust(this.x, 0); if (ctx.arena && impact > 4.2) ctx.arena.addPuff(this.x, 0.22, 0.3, 0xaab3c6, 0.85 * dustK, 0.3); }
    } else if (this.state === 'knockdown' || this.state === 'ko') {
      this.velX *= 0.22; if (!this._landedOnce) { this._landedOnce = true; if (ctx) { ctx.audio.land(); ctx.fx.spawnJumpDust(this.x, 0, 0x8c93a8); ctx.arena.addPuff(this.x, 0.25, 0.3, 0x8a8f9e, 1.2 * dustK, 0.38); if (impact > 6.5) ctx.arena.addPuff(this.x, 0.35, 0.34, 0x9aa4b8, 0.8 * dustK, 0.28); } }
      if (this.state === 'knockdown') this.knockdownTimer = KNOCKDOWN_TIME;
    }
  }

  clearLanding() { this._landedOnce = false; }

  // ------------------------------------------------------------- animation
  animate(dt, opp, ctx) {
    const t = ctx.time;
    const base = buildPose(NEUTRAL, {});
    let target = base;
    let rate = 14;
    let footAuto = true;
    const st = this.state;

    if (st === 'attack' && this.move) {
      const m = this.move, mt = this.moveTime;
      const wind = buildPose(NEUTRAL, POSE_WIND[this.moveName] || {});
      const strike = buildPose(NEUTRAL, POSE_STRIKE[this.moveName] || {});
      if (mt < m.startup) {
        target = mixPose(base, wind, easeOut(clamp(mt / Math.max(0.001, m.startup), 0, 1)));
      } else if (mt < m.startup + m.active + 0.035) {
        const k = clamp((mt - m.startup) / Math.max(0.04, m.active + 0.035), 0, 1);
        target = mixPose(wind, strike, easeOut(k));
      } else {
        const k = clamp((mt - m.startup - m.active - 0.035) / Math.max(0.02, m.recovery - 0.035), 0, 1);
        target = mixPose(strike, base, smooth(k));
      }
      target.ftLx = -(target.thLx + target.knLx) * 0.55; target.ftRx = -(target.thRx + target.knRx) * 0.55;
      rate = 34; footAuto = false;
    } else if (st === 'walk') {
      const dir = this.velX * this.facing >= 0 ? 1 : -1;
      const spd = Math.min(1.25, Math.abs(this.velX) / 3.0);
      this.walkPhase += dt * 9.6 * (0.65 + spd * 0.4);
      const ph = this.walkPhase, s = Math.sin(ph), c = Math.cos(ph), amp = 0.44 * spd * (dir > 0 ? 1 : 0.85);
      target = buildPose(base, {
        hipY: -0.075 + Math.abs(c) * 0.035, torsoX: 0.12 + 0.035 * dir, torsoY: 0.12 - s * 0.08 * dir, headY: -0.1 + s * 0.04,
        thLx: -0.3 + s * amp, knLx: 0.48 + Math.max(0, -c) * 0.5 + Math.max(0, -s) * 0.22,
        thRx: 0.26 - s * amp, knRx: 0.45 + Math.max(0, c) * 0.5 + Math.max(0, s) * 0.22,
        shLx: -0.95 + s * 0.1, shRx: -0.42 - s * 0.1, elLx: -1.5 + Math.abs(s) * 0.05,
      });
      rate = 18;
    } else if (st === 'crouch') {
      target = buildPose(base, {
        hipY: -0.43, hipZ: -0.02, torsoX: 0.34, torsoY: 0.14, headX: -0.26, shLx: -0.85, shLz: 0.4, elLx: -1.7,
        shRx: -0.6, shRz: -0.45, elRx: -1.8, thLx: -1.2, thLz: 0.12, knLx: 1.85, thRx: -0.55, thRz: -0.1, knRx: 2.05,
      }, false);
      target.ftLx = -0.55; target.ftRx = -1.25; rate = 22; footAuto = false;
    } else if (st === 'jump') {
      const rising = this.velY > 0.5;
      target = buildPose(base, {
        hipY: 0.01, torsoX: 0.16 + (rising ? 0.05 : -0.08), torsoY: 0.1, headX: -0.08,
        shLx: rising ? -1.15 : -0.8, shLz: 0.4, elLx: -1.3, shRx: rising ? -0.75 : -0.45, shRz: -0.5, elRx: -1.45,
        thLx: rising ? -0.72 : -0.42, thLz: 0.1, knLx: rising ? 1.25 : 0.8, thRx: rising ? -0.15 : 0.08, thRz: -0.1, knRx: rising ? 1.35 : 0.85,
        ftLx: 0.15, ftRx: 0.2,
      }, false);
      rate = 12; footAuto = false;
    } else if (st === 'dash') {
      target = buildPose(base, {
        hipY: -0.18, hipZ: 0.14, torsoX: 0.6, torsoY: 0.08, headX: -0.46,
        shLx: 0.5, shLz: 0.35, elLx: -0.35, shRx: 0.78, shRz: -0.3, elRx: -0.3,
        thLx: -0.95, thLz: 0.08, knLx: 0.3, thRx: 0.85, thRz: -0.1, knRx: 0.25, ftLx: 0.4, ftRx: 0.9,
      }, false);
      rate = 28; footAuto = false;
    } else if (st === 'block' || st === 'blockstun') {
      const recoil = st === 'blockstun' ? 1 : 0;
      target = buildPose(base, {
        hipY: -0.13 + (recoil ? Math.sin(t * 42 + this.seed) * 0.012 : 0), hipZ: -0.02 - recoil * 0.06,
        torsoX: 0.02 - recoil * 0.12, torsoY: 0.52, headX: 0.02, headY: -0.38,
        shLx: -1.35, shLz: 0.64, elLx: -2.05, shRx: -1.22, shRz: -0.72, elRx: -2.08,
        thLx: -0.46, knLx: 0.72, thRx: 0.36, knRx: 0.62,
      });
      rate = 26;
    } else if (st === 'guardbreak') {
      target = buildPose(base, {
        hipY: -0.09, hipZ: -0.05, torsoX: -0.3 + Math.sin(t * 21 + this.seed) * 0.08, torsoY: -0.2, torsoZ: Math.sin(t * 16) * 0.09,
        headX: -0.28, headY: 0.1, shLx: -0.15, shLz: 0.9, elLx: -0.45, shRx: 0.15, shRz: -0.85, elRx: -0.4,
        thLx: -0.15, knLx: 0.55, thRx: 0.3, knRx: 0.6,
      });
      rate = 22;
    } else if (st === 'hit') {
      const p = clamp(1 - this.hitTimer / Math.max(0.02, this.hitstunDur), 0, 1) * clamp(this.hitPower, 0.8, 1.5);
      target = buildPose(base, {
        hipY: -0.06 - 0.04 * p, hipZ: -0.14 * p, torsoX: 0.08 - 0.42 * p, torsoY: 0.12 - 0.35 * p, torsoZ: 0.06 * p,
        headX: -0.04 - 0.34 * p, headY: -0.1 - 0.25 * p,
        shLx: -0.95 + 0.6 * p, shLz: 0.32 + 0.35 * p, elLx: -1.5 + 0.6 * p,
        shRx: -0.42 + 0.45 * p, shRz: -0.38 - 0.3 * p, elRx: -1.72 + 0.6 * p,
        thLx: -0.34 - 0.28 * p, knLx: 0.5 + 0.2 * p, thRx: 0.26 + 0.25 * p, knRx: 0.42 + 0.25 * p,
      });
      rate = 26;
    } else if (st === 'knockdown' || st === 'ko' || st === 'getup') {
      target = buildPose(base, {
        hipY: -0.02, torsoX: -0.12, torsoY: 0.05, headX: 0.16, headY: 0.05,
        shLx: -0.4, shLz: 0.95, elLx: -0.5, shRx: -0.4, shRz: -0.95, elRx: -0.5,
        thLx: -0.55, thLz: 0.15, knLx: 0.55, thRx: -0.15, thRz: -0.15, knRx: 0.45, ftLx: 0.2, ftRx: 0.2,
      }, false);
      rate = 16; footAuto = false;
    } else {
      // idle breathing
      const robot = this.kind === 'robot';
      const bob = Math.sin(t * (robot ? 1.7 : 2.15) + this.seed) * (robot ? 0.008 : 0.017);
      const sway = Math.sin(t * 1.35 + this.seed * 0.7);
      target = buildPose(base, {
        hipY: -0.06 + bob, torsoX: 0.08 + Math.sin(t * 2.15 + this.seed) * 0.014, torsoY: 0.12 + sway * 0.04,
        headY: -0.1 + Math.sin(t * 1.2 + this.seed) * 0.05, shLx: -0.95 + bob * 0.8, shRx: -0.42 - bob * 0.5,
      });
      rate = 12;
    }

    // smooth toward target
    const k = 1 - Math.exp(-rate * dt);
    for (const key in target) {
      const fin = Number.isFinite(target[key]) ? target[key] : 0;
      this.pose[key] += (fin - this.pose[key]) * k;
    }
    this._applyPose(this.pose);

    // knockdown / fall body rotation
    let fallTarget = 0;
    if (st === 'knockdown' || st === 'ko') {
      if (this.grounded) fallTarget = -Math.PI / 2 * 0.95;
      else fallTarget = -clamp(0.5 + (0.9 - this.velY * 0.12), 0.5, 1.45);
    } else if (st === 'getup') {
      fallTarget = -Math.PI / 2 * 0.95 * clamp(this.getupTimer / GETUP_TIME, 0, 1);
    }
    const fk = 1 - Math.exp(-(this.grounded && (st === 'getup' || st === 'knockdown' || st === 'ko') ? 12 : 9) * dt);
    this.fallAngle += (fallTarget - this.fallAngle) * fk;
    if (Math.abs(this.fallAngle) < 0.002) this.fallAngle = 0;
    // body lean: sprinting / dashing pitches the torso forward, knockback throws it back,
    // rising jumps curl slightly back — gives every movement real weight.
    let leanTarget = 0;
    if (st === 'walk') leanTarget = clamp(this.velX * this.facing * 0.022, -0.1, 0.11);
    else if (st === 'dash') leanTarget = 0.16 * (this.dashDir * this.facing);
    else if (st === 'jump') leanTarget = clamp(-this.velY * 0.014, -0.09, 0.1);
    else if (st === 'hit' || st === 'blockstun' || st === 'guardbreak') leanTarget = clamp(this.velX * this.facing * 0.024, -0.22, 0.02);
    if (this._lean === undefined) this._lean = 0;
    this._lean += (leanTarget - this._lean) * (1 - Math.exp(-10 * dt));
    this.body.rotation.x = this.fallAngle + (st === 'knockdown' || st === 'ko' || st === 'getup' ? 0 : this._lean);
    this.body.position.y = Math.abs(Math.sin(this.fallAngle)) * 0.17;

    // scarf / headband ribbons with velocity-driven secondary motion
    const speedK = clamp(Math.abs(this.velX) / 5, 0, 1.6) + (st === 'dash' ? 1.2 : 0);
    if (!this._swing) this._swing = { x: 0, y: 0 };
    const swingTarget = clamp(this.velX * this.facing * 0.055 + (st === 'dash' ? 0.22 : 0) + this.velY * 0.028 + (st === 'walk' ? Math.sin(this.walkPhase * 2) * 0.06 : 0), -0.55, 0.7);
    const swK = 1 - Math.exp(-8.5 * dt);
    this._swing.x += (swingTarget - this._swing.x) * swK;
    for (const s of (this.rig.scarf || [])) {
      s.piv.rotation.y = s.baseY + Math.sin(t * 3.1 + s.phase + this.seed) * 0.28 * (0.55 + speedK * 0.5) - this.facing * 0.02;
      s.piv.rotation.x = s.baseX + Math.sin(t * 2.3 + s.phase * 0.7 + this.seed) * 0.14 + speedK * 0.12 + this._swing.x * (0.22 + s.phase * 0.08);
    }
    for (const s of (this.rig.headRibbons || [])) {
      const rd = s.userData;
      s.rotation.y = rd.baseY + Math.sin(t * 4.2 + rd.phase + this.seed) * 0.3 * (0.5 + speedK * 0.6);
      s.rotation.x = -0.1 + Math.sin(t * 3.0 + rd.phase + this.seed) * 0.12 - this._swing.x * 0.32 + clamp(this.velY * 0.03, -0.2, 0.22);
    }

    // soft blob shadow follows height (smaller + fainter when airborne, hidden when KO'd flat)
    if (this.blob) {
      const airK = Math.max(0, 1 - this.y * 0.45);
      this.blobMat.opacity = (this.state === 'ko' ? 0.26 : 0.42) * airK;
      this.blob.scale.setScalar(1 + this.y * 0.16);
    }

    // charged shadow aura — a soft pulsing glow once Shadow Blast is ready
    if (this.aura) {
      const ready = this.group.visible && this.meter >= BLAST_COST && st !== 'ko';
      const aTarget = ready ? 0.2 + 0.06 * Math.sin(t * 5.2 + this.seed) : 0;
      this.auraMat.opacity += (aTarget - this.auraMat.opacity) * (1 - Math.exp(-8 * dt));
      const vis = this.auraMat.opacity > 0.02;
      if (this.aura.visible !== vis) this.aura.visible = vis;
      if (vis) {
        this.aura.position.set(this.x, this.y + 1.05, 0.18);
        const sc = 2.5 + Math.sin(t * 4.1 + this.seed) * 0.12;
        this.aura.scale.set(sc, sc * 1.25, 1);
      }
    }

    // glowing eyes / vents / reactor coil pulse gently, and flare on hit
    for (const gm of (this.model.glowMats || [])) {
      gm.mat.emissiveIntensity = gm.base * (st === 'ko' ? 0.3 : (1 + Math.sin(t * gm.speed + this.seed) * gm.amp) * (1 + this.flash * 1.6));
    }

    // flash on hit
    for (const fm of this.model.flashMats) {
      if (this.flash > 0.01) {
        const f = this.flash * this.flash * 0.55;
        fm.mat.emissive.setRGB(fm.e.r + f, fm.e.g + f * 0.72, fm.e.b + f * 0.5);
        fm.mat.emissiveIntensity = fm.i + f * 1.1;
      } else {
        fm.mat.emissive.copy(fm.e); fm.mat.emissiveIntensity = fm.i;
      }
    }

    this._updateShield(dt, t);
  }

  _updateShield(dt, t) {
    const active = this.state === 'block' || this.state === 'blockstun';
    let target = active ? 0.8 + Math.sin(t * 16 + this.seed) * 0.06 : 0;
    if (this.state === 'block' && this.guard < 30) target *= 0.72 + 0.25 * Math.abs(Math.sin(t * 20));
    const k = 1 - Math.exp(-24 * dt);
    this.shieldOpacity += (target - this.shieldOpacity) * k;
    if (this.shieldOpacity < 0.02) { this.shield.visible = false; this.shieldMat.opacity = 0; return; }
    this.shield.visible = this.group.visible;
    this.shieldMat.opacity = this.shieldOpacity;
    const fx = this.x + this.facing * 0.5, fy = this.y + 1.02;
    this.shield.position.set(fx, fy, 0.78);
    const pulse = 1 + Math.sin(t * 11) * 0.03;
    this.shield.scale.set(1.62 * pulse, 2.05 * pulse, 1);
  }

  _applyPose(P) {
    const r = this.rig;
    r.hips.position.set(0, 0.98 + P.hipY, P.hipZ);
    r.torso.rotation.set(P.torsoX, P.torsoY, P.torsoZ);
    r.head.rotation.set(P.headX, P.headY, 0);
    for (const key of ['L', 'R']) {
      const a = r.arms[key], l = r.legs[key];
      a.shoulder.rotation.set(P['sh' + key + 'x'], P['sh' + key + 'y'] || 0, P['sh' + key + 'z']);
      a.elbow.rotation.set(P['el' + key + 'x'], 0, P['el' + key + 'z'] || 0);
      a.wrist.rotation.x = 0;
      l.thigh.rotation.set(P['th' + key + 'x'], 0, P['th' + key + 'z']);
      l.knee.rotation.set(P['kn' + key + 'x'], 0, 0);
      l.foot.rotation.set(P['ft' + key + 'x'], 0, 0);
    }
  }
}

// =====================================================================
// Shadow Blast projectile
// =====================================================================
export class Projectile {
  constructor({ owner, x, y, dir, color, scene, textures, speed = 13.5 }) {
    this.owner = owner; this.dir = dir; this.x = x; this.y = y; this.vx = dir * speed;
    this.color = new THREE.Color(color); this.scene = scene; this.textures = textures;
    this.radius = 0.55; this.dead = false; this.age = 0; this.damage = 13; this.trailTimer = 0; this.trail = [];
    this.group = new THREE.Group();
    const coreMat = new THREE.MeshBasicMaterial({ color: this.color.clone().multiplyScalar(4.0) });
    this.core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1), coreMat); this.group.add(this.core);
    const whiteMat = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(3.5, 3.2, 2.8) });
    this.inner = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), whiteMat); this.group.add(this.inner);
    const ringMat = new THREE.MeshBasicMaterial({ color: this.color.clone().multiplyScalar(2.4), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.035, 8, 26), ringMat); this.group.add(this.ring);
    this.ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.022, 6, 26), ringMat); this.ring2.rotation.x = 1.1; this.group.add(this.ring2);
    const mkSprite = (s, o) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.glow, color, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false })); sp.scale.set(s, s, 1); return sp; };
    this.glow = mkSprite(2.7, 0.75); this.group.add(this.glow);
    this.group.position.set(x, y, 0.35);
    scene.add(this.group);
  }

  update(dt, fx) {
    this.age += dt; this.x += this.vx * dt; this.y += Math.sin(this.age * 15) * 0.05 * dt;
    this.group.position.set(this.x, this.y, 0.35);
    this.core.rotation.x += dt * 8; this.core.rotation.y += dt * 10;
    this.ring.rotation.z += dt * 5; this.ring.rotation.y += dt * 2.3; this.ring2.rotation.z -= dt * 7;
    this.glow.material.opacity = 0.62 + Math.sin(this.age * 24) * 0.15;
    this.trailTimer -= dt;
    if (this.trailTimer <= 0) {
      this.trailTimer = 0.028;
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.textures.glow, color: this.color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
      sp.position.set(this.x - this.dir * 0.25 + (Math.random() - 0.5) * 0.2, this.y + (Math.random() - 0.5) * 0.25, 0.3);
      sp.scale.set(1.0, 1.0, 1); this.scene.add(sp);
      this.trail.push({ sp, life: 0, max: 0.34, dir: -this.dir });
    }
    for (let i = this.trail.length - 1; i >= 0; i--) {
      const tr = this.trail[i]; tr.life += dt; const k = tr.life / tr.max;
      if (k >= 1) { this.scene.remove(tr.sp); tr.sp.material.dispose(); this.trail.splice(i, 1); continue; }
      tr.sp.position.x += tr.dir * 0.8 * dt; const s = (1 - k) * 1.15; tr.sp.scale.set(s, s, 1); tr.sp.material.opacity = 0.5 * (1 - k);
    }
    if (this.age > 2.4 || Math.abs(this.x) > 7.6) this.dead = true;
    return !this.dead;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    for (const tr of this.trail) { this.scene.remove(tr.sp); tr.sp.material.dispose(); }
    this.trail.length = 0;
  }
}
