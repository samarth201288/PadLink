// =====================================================================
// Taddow Clash — procedural audio (Web Audio, no samples needed)
// =====================================================================
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.ambientOn = false;
    this.battleOn = false;
    this._musicTimer = null;
    this._step = 0;
    this._nextTime = 0;
    this._noise = null;
  }

  init() {
    if (this.ctx) { this.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 18; comp.ratio.value = 5;
      comp.attack.value = 0.004; comp.release.value = 0.22;
      this.master.connect(comp); comp.connect(this.ctx.destination);
      // shared noise buffer
      const len = Math.floor(this.ctx.sampleRate * 2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this._noise = buf;
      this._startAmbient();
    } catch (e) { this.ctx = null; }
  }

  resume() {
    if (this.ctx && this.ctx.state === 'suspended') { this.ctx.resume().catch(() => {}); }
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.linearRampToValueAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime + 0.08);
    }
  }

  get t() { return this.ctx ? this.ctx.currentTime : 0; }

  // ---------- primitives ----------
  _noiseSrc(dur, playbackRate = 1) {
    const src = this.ctx.createBufferSource();
    src.buffer = this._noise; src.loop = true; src.playbackRate.value = playbackRate;
    return src;
  }

  noise({ dur = 0.15, type = 'bandpass', f0 = 1200, f1 = f0, q = 1, gain = 0.3, delay = 0, attack = 0.005, rate = 1 }) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime + delay;
    const src = this._noiseSrc(dur, rate);
    const flt = c.createBiquadFilter(); flt.type = type; flt.Q.value = q;
    flt.frequency.setValueAtTime(Math.max(20, f0), t0);
    flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(flt); flt.connect(g); g.connect(this.master);
    src.start(t0, Math.random() * 1.5); src.stop(t0 + dur + 0.03);
  }

  tone({ f0 = 440, f1 = f0, dur = 0.2, type = 'sine', gain = 0.25, delay = 0, attack = 0.004, detune = 0, filter = 0 }) {
    if (!this.ctx) return;
    const c = this.ctx, t0 = c.currentTime + delay;
    const osc = c.createOscillator(); osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, f0), t0);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    if (detune) osc.detune.value = detune;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    let out = osc;
    if (filter) {
      const flt = c.createBiquadFilter(); flt.type = 'lowpass'; flt.frequency.value = filter;
      osc.connect(flt); out = flt;
    }
    out.connect(g); g.connect(this.master);
    osc.start(t0); osc.stop(t0 + dur + 0.04);
  }

  // ---------- ambience ----------
  _startAmbient() {
    if (!this.ctx || this.ambientOn) return;
    this.ambientOn = true;
    const c = this.ctx;
    // wind
    const wind = this._noiseSrc(8, 0.55);
    const wf = c.createBiquadFilter(); wf.type = 'bandpass'; wf.frequency.value = 420; wf.Q.value = 0.6;
    const wg = c.createGain(); wg.gain.value = 0.035;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.11;
    const lfoG = c.createGain(); lfoG.gain.value = 0.018;
    lfo.connect(lfoG); lfoG.connect(wg.gain);
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.07;
    const lfo2G = c.createGain(); lfo2G.gain.value = 160;
    lfo2.connect(lfo2G); lfo2G.connect(wf.frequency);
    wind.connect(wf); wf.connect(wg); wg.connect(this.master);
    wind.start(); lfo.start(); lfo2.start();
    // low drone
    for (const [f, gv, det] of [[55, 0.035, -6], [82.4, 0.022, 5], [110.3, 0.012, 3]]) {
      const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f; o.detune.value = det;
      const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = 240;
      const g2 = c.createGain(); g2.gain.value = gv;
      o.connect(f2); f2.connect(g2); g2.connect(this.master); o.start();
    }
  }

  // ---------- UI ----------
  click() { this.init(); this.tone({ f0: 620, f1: 880, dur: 0.07, type: 'triangle', gain: 0.12 }); }
  select() { this.init(); this.tone({ f0: 420, f1: 620, dur: 0.09, type: 'triangle', gain: 0.14 }); this.noise({ dur: 0.05, f0: 2400, f1: 1200, gain: 0.05 }); }
  confirm() { this.init(); this.tone({ f0: 330, f1: 660, dur: 0.16, type: 'sawtooth', gain: 0.1, filter: 1600 }); this.tone({ f0: 660, f1: 990, dur: 0.24, type: 'triangle', gain: 0.13, delay: 0.07 }); }
  back() { this.init(); this.tone({ f0: 500, f1: 280, dur: 0.12, type: 'triangle', gain: 0.11 }); }
  tick() { this.tone({ f0: 1200, f1: 900, dur: 0.04, type: 'square', gain: 0.05 }); }
  success() { this.init(); [523, 659, 784, 1046].forEach((f, i) => this.tone({ f0: f, dur: 0.22, type: 'triangle', gain: 0.12, delay: i * 0.065 })); }

  // ---------- combat foley ----------
  whoosh(heavy = false) {
    if (!this.ctx) return;
    if (heavy) {
      this.noise({ dur: 0.26, f0: 240, f1: 950, q: 1.2, gain: 0.24 });
      this.tone({ f0: 90, f1: 45, dur: 0.22, type: 'sawtooth', gain: 0.1, filter: 500 });
    } else {
      this.noise({ dur: 0.13, f0: 700, f1: 2300, q: 1.4, gain: 0.14 });
    }
  }
  hit(power = 1, crit = false) {
    if (!this.ctx) return;
    const p = Math.max(0.5, Math.min(1.6, power));
    this.tone({ f0: 150 * p, f1: 42, dur: 0.16 + 0.06 * p, type: 'sine', gain: 0.5 * p });
    this.tone({ f0: 240, f1: 70, dur: 0.07, type: 'square', gain: 0.12 * p, filter: 700 });
    this.noise({ dur: 0.07, type: 'highpass', f0: 1800, f1: 900, gain: 0.28 * p });
    this.noise({ dur: 0.12, type: 'bandpass', f0: 520, f1: 200, q: 0.8, gain: 0.24 * p, delay: 0.01 });
    if (crit) this.tone({ f0: 880, f1: 330, dur: 0.18, type: 'sawtooth', gain: 0.12, filter: 2200 });
  }
  block() {
    if (!this.ctx) return;
    this.tone({ f0: 1450, f1: 820, dur: 0.075, type: 'triangle', gain: 0.18 });
    this.tone({ f0: 2330, f1: 1400, dur: 0.06, type: 'square', gain: 0.07, filter: 4000 });
    this.noise({ dur: 0.06, type: 'highpass', f0: 3000, f1: 2000, gain: 0.16 });
  }
  guardBreak() {
    if (!this.ctx) return;
    this.noise({ dur: 0.32, f0: 1800, f1: 260, q: 0.8, gain: 0.34 });
    this.tone({ f0: 320, f1: 70, dur: 0.42, type: 'sawtooth', gain: 0.26, filter: 900 });
    this.tone({ f0: 120, f1: 45, dur: 0.35, type: 'sine', gain: 0.42 });
  }
  jump() { this.noise({ dur: 0.12, f0: 300, f1: 950, q: 1, gain: 0.1 }); }
  land() { this.tone({ f0: 110, f1: 50, dur: 0.12, type: 'sine', gain: 0.22 }); this.noise({ dur: 0.08, type: 'lowpass', f0: 500, f1: 180, gain: 0.12 }); }
  dash() { this.noise({ dur: 0.2, f0: 1700, f1: 380, q: 1.1, gain: 0.2, rate: 1.2 }); this.tone({ f0: 520, f1: 180, dur: 0.16, type: 'sine', gain: 0.07 }); }
  blast() {
    if (!this.ctx) return;
    this.tone({ f0: 240, f1: 880, dur: 0.24, type: 'sawtooth', gain: 0.16, filter: 1900 });
    this.tone({ f0: 880, f1: 190, dur: 0.3, type: 'sine', gain: 0.16, delay: 0.1 });
    this.noise({ dur: 0.3, f0: 500, f1: 2600, q: 2.2, gain: 0.16 });
  }
  blastHit() {
    if (!this.ctx) return;
    this.tone({ f0: 190, f1: 40, dur: 0.3, type: 'sawtooth', gain: 0.3, filter: 700 });
    this.noise({ dur: 0.3, type: 'lowpass', f0: 2600, f1: 260, gain: 0.34 });
  }
  fireballClash() { this.noise({ dur: 0.22, f0: 1700, f1: 280, q: 0.8, gain: 0.28 }); this.tone({ f0: 600, f1: 130, dur: 0.26, type: 'sawtooth', gain: 0.16, filter: 1400 }); }
  gong() {
    if (!this.ctx) return;
    const base = 98;
    [[1, 0.32, 1.8], [2.01, 0.15, 1.3], [2.76, 0.11, 1.1], [4.1, 0.07, 0.8], [5.43, 0.05, 0.6]].forEach(([m, g, d]) => {
      this.tone({ f0: base * m, f1: base * m * 0.995, dur: d, type: 'sine', gain: g, attack: 0.002 });
    });
    this.noise({ dur: 0.5, type: 'lowpass', f0: 900, f1: 160, gain: 0.22 });
  }
  ko() {
    if (!this.ctx) return;
    this.gong();
    this.tone({ f0: 72, f1: 28, dur: 0.9, type: 'sine', gain: 0.55, delay: 0.02 });
    this.tone({ f0: 180, f1: 40, dur: 0.5, type: 'sawtooth', gain: 0.16, filter: 500, delay: 0.02 });
    this.noise({ dur: 0.6, type: 'lowpass', f0: 1800, f1: 120, gain: 0.3, delay: 0.02 });
  }
  countdown(final = false) {
    if (!this.ctx) return;
    this.tone({ f0: final ? 660 : 440, f1: final ? 990 : 440, dur: final ? 0.45 : 0.16, type: 'triangle', gain: final ? 0.22 : 0.16 });
    if (final) this.noise({ dur: 0.3, f0: 900, f1: 3000, q: 1.2, gain: 0.16 });
  }
  heartbeat() { this.tone({ f0: 66, f1: 42, dur: 0.13, type: 'sine', gain: 0.3 }); this.tone({ f0: 60, f1: 40, dur: 0.12, type: 'sine', gain: 0.2, delay: 0.16 }); }

  // ---------- battle music ----------
  startBattle() {
    this.init();
    if (!this.ctx || this.battleOn) return;
    this.battleOn = true; this._step = 0; this._nextTime = this.ctx.currentTime + 0.12;
    this._musicTimer = setInterval(() => this._schedule(), 110);
  }
  stopBattle() {
    this.battleOn = false;
    if (this._musicTimer) { clearInterval(this._musicTimer); this._musicTimer = null; }
  }
  _schedule() {
    if (!this.ctx || !this.battleOn) return;
    const spb = 60 / 102 / 4; // 16th notes at 102 BPM
    while (this._nextTime < this.ctx.currentTime + 0.28) {
      const s = this._step % 32, t = this._nextTime;
      const delay = Math.max(0, t - this.ctx.currentTime);
      // taiko pattern
      if ([0, 3, 6, 8, 11, 14, 16, 19, 22, 24, 27, 30].includes(s)) {
        const accent = (s % 8 === 0) ? 1 : 0.65;
        this.tone({ f0: 92, f1: 42, dur: 0.22, type: 'sine', gain: 0.34 * accent, delay });
        this.noise({ dur: 0.09, type: 'lowpass', f0: 480, f1: 140, gain: 0.18 * accent, delay });
      }
      if ([4, 12, 20, 28].includes(s)) this.noise({ dur: 0.05, type: 'highpass', f0: 3200, f1: 2400, gain: 0.07, delay });
      if ([2, 10, 18, 26].includes(s)) this.tone({ f0: 1400, f1: 900, dur: 0.035, type: 'square', gain: 0.025, delay });
      // bass line (D minor)
      const bass = { 0: 73.4, 6: 73.4, 8: 87.3, 14: 65.4, 16: 73.4, 22: 98.0, 24: 87.3, 30: 65.4 }[s];
      if (bass) {
        this.tone({ f0: bass * 2, f1: bass * 2, dur: 0.34, type: 'sawtooth', gain: 0.085, filter: 330, delay, attack: 0.02 });
        this.tone({ f0: bass, dur: 0.4, type: 'triangle', gain: 0.14, delay, attack: 0.02 });
      }
      // sparse pluck melody
      const lead = { 1: 440, 5: 523.3, 9: 587.3, 13: 523.3, 17: 440, 21: 659.3, 25: 587.3, 29: 392 }[s];
      if (lead) this.tone({ f0: lead, dur: 0.3, type: 'triangle', gain: 0.055, delay, attack: 0.008, filter: 1800 });
      this._nextTime += spb; this._step++;
    }
  }
}
