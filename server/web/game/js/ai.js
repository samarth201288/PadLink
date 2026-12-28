// =====================================================================
// Taddow Clash — RONIN-9 combat AI (outputs controller-like input)
// =====================================================================
import { BLAST_COST } from './fighter.js';

const RND = (a, b) => a + Math.random() * (b - a);

const PRESETS = {
  easy: {
    react: 0.30, block: 0.26, aggro: 0.55, combo: 0.32, special: 0.24, think: [0.55, 1.05],
    guardHold: 0.42, antiAir: 0.12, punish: 0.2, jump: 0.05, dash: 0.1, sweep: 0.14, heavy: 0.1, retreat: 0.1,
  },
  normal: {
    react: 0.17, block: 0.48, aggro: 0.72, combo: 0.62, special: 0.46, think: [0.32, 0.66],
    guardHold: 0.58, antiAir: 0.3, punish: 0.45, jump: 0.09, dash: 0.22, sweep: 0.14, heavy: 0.14, retreat: 0.08,
  },
  hard: {
    react: 0.09, block: 0.68, aggro: 0.86, combo: 0.88, special: 0.7, think: [0.2, 0.42],
    guardHold: 0.74, antiAir: 0.55, punish: 0.78, jump: 0.13, dash: 0.4, sweep: 0.15, heavy: 0.16, retreat: 0.06,
  },
};

const neutral = () => ({
  x: 0, up: false, down: false, guard: false,
  punch: false, kick: false, heavy: false, blast: false, dash: false, jump: false, start: false,
  source: 'cpu',
});

export class RobotAI {
  constructor(difficulty = 'normal') {
    this.P = PRESETS[difficulty] || PRESETS.normal;
    this.passive = false;
    this.homeX = 2.3;
    this.reset();
  }

  setDifficulty(d) { this.P = PRESETS[d] || PRESETS.normal; }

  setPassive(on, homeX = 2.3) {
    this.passive = !!on; this.homeX = homeX;
    this.plan = null; this.blockUntil = 0; this.wasThreat = false;
  }

  reset() {
    this.plan = null; this.planIdx = 0; this.planTimer = 0;
    this.wait = 0.4; this.wasThreat = false; this.blockRoll = false; this.blockStart = -9; this.blockUntil = -9;
    this.wasAir = false; this.airRoll = false; this.airStart = -9;
    this.retreatUntil = 0; this.strafeDir = 1; this.retreatRolled = false;
    this.threatType = 'none'; this.t = 0;
  }

  // ------------------------------------------------------------- plans
  _plan(kind, dir, self) {
    const P = this.P;
    const d = dir || self.facing;
    if (kind === 'string') {
      const finisher = Math.random() < P.combo ? (Math.random() < 0.42 ? 'heavy' : 'punch') : null;
      const steps = [
        { dt: 0.04, keys: { punch: true } },
        { dt: 0.125, keys: { punch: true } },
      ];
      if (finisher === 'punch') steps.push({ dt: 0.14, keys: { punch: true } });
      else if (finisher === 'heavy') steps.push({ dt: 0.14, keys: { heavy: true } });
      this._setPlan(steps);
    } else if (kind === 'kick') {
      const follow = Math.random() < P.combo * 0.6 ? [{ dt: 0.22, keys: { heavy: true } }] : [];
      this._setPlan([{ dt: 0.05, keys: { kick: true } }, ...follow]);
    } else if (kind === 'sweep') {
      this._setPlan([
        { dt: 0.04, keys: { down: true } },
        { dt: 0.09, keys: { kick: true, down: true } },
        { dt: 0.16, keys: { down: false } },
      ]);
    } else if (kind === 'heavy') {
      this._setPlan([{ dt: 0.06, keys: { heavy: true } }]);
    } else if (kind === 'blast') {
      this._setPlan([{ dt: 0.06, keys: { blast: true } }]);
    } else if (kind === 'dash') {
      this._setPlan([
        { dt: 0.03, keys: { dash: true, x: d } },
        { dt: 0.26, keys: { x: d } },
        { dt: 0.02, keys: { punch: true } },
        { dt: 0.13, keys: { punch: true } },
        { dt: 0.14, keys: { heavy: true } },
        { dt: 0.05, keys: { x: 0 } },
      ]);
    } else if (kind === 'jumpin') {
      const airMove = Math.random() < 0.55 ? 'kick' : 'punch';
      this._setPlan([
        { dt: 0.03, keys: { jump: true, x: d, up: true } },
        { dt: 0.2, keys: { x: d } },
        { dt: 0.14, keys: { x: d, [airMove]: true } },
        { dt: 0.2, keys: { x: 0 } },
      ]);
    } else if (kind === 'punish') {
      // quick, high-value punish
      if (self.meter >= BLAST_COST) this._setPlan([{ dt: 0.03, keys: { blast: true } }]);
      else if (Math.random() < 0.5) this._setPlan([{ dt: 0.03, keys: { kick: true } }, { dt: 0.22, keys: { heavy: true } }]);
      else this._setPlan([
        { dt: 0.03, keys: { punch: true } }, { dt: 0.125, keys: { punch: true } }, { dt: 0.14, keys: { heavy: true } },
      ]);
    }
  }

  _setPlan(steps) {
    this.plan = steps; this.planIdx = 0; this.planTimer = steps[0].dt;
  }

  // ------------------------------------------------------------- update
  update(dt, self, opp, ctx) {
    const out = neutral();
    const P = this.P;
    this.t += dt;
    const t = this.t;

    // ---- passive sparring partner (tutorial): steps back to its mark, never attacks
    if (this.passive) {
      const dxh = this.homeX - self.x;
      if (self.state === 'idle' || self.state === 'walk') {
        if (Math.abs(dxh) > 0.14) { out.x = Math.max(-1, Math.min(1, dxh * 2.2)); }
      }
      return out;
    }

    // game frozen (shouldn't happen since caller skips), still safe
    if (dt <= 0) return out;

    const dx = opp.x - self.x, dist = Math.abs(dx), dir = dx >= 0 ? 1 : -1;
    const canAct = self.grounded && ['idle', 'walk', 'block', 'crouch'].includes(self.state);

    // ---------------- threat detection (block / anti-air / projectile)
    const oppAttack = opp.state === 'attack' && opp.move && !opp.move.projectile && !opp.invuln;
    const meleeThreat = !!(oppAttack && dist < (opp.move.reach || 1.5) + 0.8 && (opp.grounded || Math.abs(opp.y - self.y) < 1.5));
    const projectileNear = !!(ctx.projectiles && ctx.projectiles.some((p) => p.owner !== self && Math.sign(p.vx) === Math.sign(self.x - p.x) && Math.abs(p.x - self.x) < 3.6));
    const inThreat = meleeThreat || projectileNear;

    if (inThreat && !this.wasThreat) {
      this.wasThreat = true;
      const chance = projectileNear && !meleeThreat ? P.block * 0.85 : P.block;
      this.blockRoll = Math.random() < chance;
      this.blockStart = t;
      this.blockUntil = t + P.guardHold + P.react;
    } else if (!inThreat) {
      this.wasThreat = false;
      this.blockRoll = false;
    }
    const blocking = inThreat && this.blockRoll && (t - this.blockStart) >= P.react && t <= this.blockUntil;

    if (blocking) {
      if (canAct) {
        out.guard = true; this.plan = null;
        // guard is up: small chance to dash out of pressure instead of turtling forever
        if (Math.random() < 0.004 * P.aggro && self.dashCooldown <= 0) { out.dash = true; out.x = -dir; }
      }
      return out;
    }

    // anti-air: opponent jumped close by
    const oppAir = !opp.grounded && opp.state === 'jump' && dist < 2.3;
    if (oppAir && !this.wasAir) {
      this.wasAir = true; this.airRoll = Math.random() < P.antiAir; this.airStart = t;
    } else if (!oppAir) { this.wasAir = false; this.airRoll = false; }
    if (this.airRoll && canAct && (t - this.airStart) >= P.react * 0.7 && opp.y < 1.15 && dist < 1.9) {
      this.airRoll = false; this.plan = null;
      out.heavy = true; return out;
    }

    // ---------------- execute current plan
    if (this.plan) {
      this.planTimer -= dt;
      if (this.planTimer <= 0) {
        const step = this.plan[this.planIdx++];
        for (const k in step.keys) out[k] = step.keys[k];
        if (this.planIdx >= this.plan.length) { this.plan = null; this.wait = RND(P.think[0], P.think[1]); }
        else this.planTimer = this.plan[this.planIdx].dt;
      }
      return out;
    }

    // ---------------- pending attack queue? keep walking / spacing while waiting
    if (self.state === 'attack' || self.state === 'hit' || self.state === 'blockstun' || self.state === 'guardbreak' ||
      self.state === 'knockdown' || self.state === 'getup' || self.state === 'ko' || self.state === 'dash') {
      // buffer a follow-up if opponent is wide open and we are mid recovery
      if (self.state === 'attack' && self.queued && Math.random() < P.combo && dist < 1.9) {
        // allow combos by re-issuing the buffered input rarely
      }
      return out;
    }

    if (!self.grounded) return out;

    // ---------------- punish opportunities (whiffed attack, guard break, recovery)
    const oppRecovering = opp.state === 'attack' && opp.move && opp.moveTime > opp.move.startup + opp.move.active + 0.03;
    const oppOpen = opp.state === 'guardbreak' || (oppRecovering && dist < 2.0);
    if (oppOpen && dist < 2.5 && Math.random() < P.punish * dt * 26) {
      if (dist > 1.55 && self.dashCooldown <= 0) this._plan('dash', dir, self);
      else if (dist > 1.55) { this._plan('blast', dir, self); }
      else this._plan('punish', dir, self);
      return out;
    }

    // ---------------- retreat (brief)
    if (t < this.retreatUntil) {
      out.x = -dir;
      return out;
    }

    this.wait -= dt;

    // while waiting, manage spacing
    if (this.wait > 0) {
      const want = 1.28; // ideal striking distance
      if (dist > want + 0.15) { out.x = dir; if (dist < 2.0 && Math.random() < P.aggro * dt * 5) this.wait = 0; }
      else if (dist < 0.95 && t > this.retreatUntil) { out.x = -dir * 0.6; }
      // occasional pre-emptive guard when close and opponent is aggressive
      else if (dist < 1.9 && Math.random() < 0.25 * dt * P.block * 4) { out.guard = true; }
      return out;
    }

    // ---------------- decide a new action
    this.wait = RND(P.think[0], P.think[1]) * (1.25 - P.aggro * 0.5);

    // projectile at range
    if (self.meter >= BLAST_COST && dist > 2.35 && dist < 6.2 && Math.random() < P.special) {
      this._plan('blast', dir, self); return out;
    }
    // far away → close the gap (dash-in or walk)
    if (dist > 3.0) {
      if (Math.random() < P.dash && self.dashCooldown <= 0) this._plan('dash', dir, self);
      else if (Math.random() < P.jump) this._plan('jumpin', dir, self);
      else { out.x = dir; this.wait = RND(0.12, 0.3); }
      return out;
    }
    // mid range → dash-in, jump-in, projectile, or keep walking
    if (dist > 1.62) {
      const r = Math.random();
      if (self.meter >= BLAST_COST && r < P.special * 0.7) this._plan('blast', dir, self);
      else if (r < P.special * 0.7 + P.dash && self.dashCooldown <= 0) this._plan('dash', dir, self);
      else if (r < P.special * 0.7 + P.dash + P.jump) this._plan('jumpin', dir, self);
      else { out.x = dir; this.wait = RND(0.08, 0.22); }
      return out;
    }

    // in range → pick an attack
    const r = Math.random();
    const wRetreat = P.retreat * (self.health < 25 ? 1.8 : 1);
    if (r < wRetreat) {
      this.retreatUntil = t + RND(0.3, 0.55); out.x = -dir; return out;
    }
    if (r < wRetreat + 0.36 * (1.15 - P.aggro * 0.4) + 0.12) { this._plan('string', dir, self); return out; }
    if (r < wRetreat + 0.52) { this._plan('kick', dir, self); return out; }
    if (r < wRetreat + 0.52 + P.sweep + 0.06) { this._plan('sweep', dir, self); return out; }
    if (r < wRetreat + 0.72 + P.sweep + P.heavy) { this._plan('heavy', dir, self); return out; }
    if (self.meter >= BLAST_COST && r < wRetreat + 0.86 + P.sweep + P.heavy) { this._plan('blast', dir, self); return out; }
    // pressure reset: walk forward a beat
    out.x = dir; this.wait = RND(0.1, 0.24);
    return out;
  }
}
