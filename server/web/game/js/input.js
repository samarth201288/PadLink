// =====================================================================
// Shadow Clash — input: PadLink phone feed, keyboard and PC gamepads
// =====================================================================
export const BITS = { A: 1, B: 2, X: 4, Y: 8, LB: 16, RB: 32, BACK: 64, START: 128, L3: 256, R3: 512, GUIDE: 1024, SHARE: 2048, TOUCHPAD: 4096 };
export const DP = { UP: 1, RIGHT: 2, DOWN: 4, LEFT: 8 };

const ACTIONS = ['punch', 'kick', 'heavy', 'blast', 'dash', 'start', 'back'];
const emptyPad = () => ({ on: false, name: '', ls: [0, 0], rs: [0, 0], lt: 0, rt: 0, buttons: 0, dpad: 0 });
const emptyQueue = () => ({ punch: 0, kick: 0, heavy: 0, blast: 0, dash: 0, start: 0, back: 0, jump: 0 });

const KEYMAP = {
  1: {
    left: ['KeyA'], right: ['KeyD'], up: ['KeyW'], down: ['KeyS'], guard: ['ShiftLeft'],
    punch: ['KeyJ'], kick: ['KeyK'], heavy: ['KeyL'], blast: ['KeyI'], dash: ['Space'],
  },
  2: {
    left: ['ArrowLeft'], right: ['ArrowRight'], up: ['ArrowUp'], down: ['ArrowDown'], guard: ['ShiftRight'],
    punch: ['Comma'], kick: ['Period'], heavy: ['Slash'], blast: ['Semicolon'], dash: ['Quote'],
  },
};
const GAME_KEYS = new Set([
  'KeyA', 'KeyD', 'KeyW', 'KeyS', 'KeyJ', 'KeyK', 'KeyL', 'KeyI', 'Space', 'ShiftLeft',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Comma', 'Period', 'Slash', 'Semicolon', 'Quote', 'ShiftRight',
]);

// ------------------------------------------------------------- PC gamepads
// Standard-mapping pads (XInput / Xbox 360 + Xbox One, DualSense, most 8BitDo
// pads in XInput mode) use the W3C "standard gamepad" layout.
//
// The 2.4 GHz "Twin USB Joystick" dongle (VID 0810:0001) carries TWO
// controllers on one receiver and speaks a PS-style HID dialect that Chrome
// reports with mapping "" (12 buttons, 10 axes):
//   buttons  0 A, 1 B, 2 X, 3 Y, 4 LT, 5 RT, 6 LB, 7 RB, 8 Back, 9 Start, 10 L3, 11 R3
//   axes     0/1 left stick, 2/5 right stick, 9 D-pad hat (neutral > 1)
const padProfiles = [
  {
    id: /twin\s*usb\s*joystick|vendor:\s*0810\s+product:\s*0001/i,
    read(gp, btn, val, axes, hat) {
      return {
        ls: [stickAxis(axes[0]), stickAxis(-(axes[1] || 0))],
        rs: [stickAxis(axes[2]), stickAxis(-(axes[5] || 0))],
        lt: Math.max(val(4), btn(4) ? 1 : 0),
        rt: Math.max(val(5), btn(5) ? 1 : 0),
        buttons: (btn(0) ? BITS.A : 0) | (btn(1) ? BITS.B : 0) | (btn(2) ? BITS.X : 0) | (btn(3) ? BITS.Y : 0) |
          (btn(6) ? BITS.LB : 0) | (btn(7) ? BITS.RB : 0) | (btn(8) ? BITS.BACK : 0) | (btn(9) ? BITS.START : 0) |
          (btn(10) ? BITS.L3 : 0) | (btn(11) ? BITS.R3 : 0),
        dpad: hatDir(hat),
      };
    },
  },
];

function stickAxis(v) {
  v = +v || 0;
  return Math.abs(v) > 0.16 ? Math.max(-1, Math.min(1, v)) : 0;
}

// Chrome exposes a HID hat switch (D-pad) as one axis in [-1, +1]:
// -1 = up, -0.714 = up-right, -0.429 = right, -0.143 = down-right,
// 0.143 = down, 0.429 = down-left, 0.714 = left, 1.0 = up-left.
// The centred (null) state is an out-of-range value greater than 1.
function hatDir(v) {
  if (v == null || !isFinite(v) || v > 1.05) return 0;
  if (v < -0.857) return DP.UP;
  if (v < -0.571) return DP.UP | DP.RIGHT;
  if (v < -0.286) return DP.RIGHT;
  if (v < 0) return DP.RIGHT | DP.DOWN;
  if (v < 0.286) return DP.DOWN;
  if (v < 0.571) return DP.DOWN | DP.LEFT;
  if (v < 0.857) return DP.LEFT;
  return DP.UP | DP.LEFT;
}

function padDisplayName(id) {
  const name = String(id || 'Gamepad')
    .replace(/\s*\((?:Vendor|XInput|STANDARD GAMEPAD)[^)]*\)\s*/gi, ' ')
    .replace(/\s+/g, ' ').trim();
  return (name || 'Gamepad').slice(0, 40);
}

export class InputManager {
  constructor() {
    this.phone = { 1: emptyPad(), 2: emptyPad() };
    this.queues = { 1: emptyQueue(), 2: emptyQueue() };
    this.keysDown = new Set();
    this.prevUp = { 1: false, 2: false };
    this.prevPhone = { 1: emptyPad(), 2: emptyPad() };
    this.gpPrev = new Map();     // gamepad.index -> last raw state
    this.gpAssign = new Map();   // gamepad.index -> player slot (1 or 2)
    this.hatIndex = new Map();   // gamepad.index -> hat (D-pad) axis index
    this.gamepads = { 1: null, 2: null }; // slotted PC pads for UI status
    this.gpLastKey = '';
    this.phoneHistory = { 1: [], 2: [] };
    this.statusListeners = [];
    this.onKey = null;       // (code, event) => void — menus / pause
    this.onFeed = null;      // () => void
    this.ws = null;
    this.wsOpen = false;
    this._retry = null;
    this._feedCount = 0;
    this._lastFeedAt = 0;

    window.addEventListener('keydown', (e) => this._keyDown(e));
    window.addEventListener('keyup', (e) => this.keysDown.delete(e.code));
    window.addEventListener('blur', () => { this.keysDown.clear(); });
    this._connect();
  }

  // ------------------------------------------------------------- phone feed
  _connect() {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    let ws;
    try {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws/game');
    } catch (e) { this._schedule(); return; }
    this.ws = ws;
    ws.onopen = () => { this.wsOpen = true; };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (msg && msg.t === 'in') {
        this._feedCount++; this._lastFeedAt = performance.now();
        this._applyFeed(1, msg.p1); this._applyFeed(2, msg.p2);
      }
    };
    ws.onclose = () => { if (this.ws === ws) { this.ws = null; this.wsOpen = false; this._phoneOffline(1); this._phoneOffline(2); this._schedule(); } };
    ws.onerror = () => { try { ws.close(); } catch (e) { /* ignore */ } };
  }
  _schedule() { clearTimeout(this._retry); this._retry = setTimeout(() => this._connect(), 900); }

  _phoneOffline(p) {
    const pad = this.phone[p];
    if (pad.on || pad.name) {
      this.phone[p] = emptyPad();
      this._emitStatus();
    }
  }

  _applyFeed(p, data) {
    if (!data) return;
    const old = this.phone[p];
    const next = {
      on: !!data.on, name: data.name || '',
      ls: Array.isArray(data.ls) ? data.ls : [0, 0],
      rs: Array.isArray(data.rs) ? data.rs : [0, 0],
      lt: +data.lt || 0, rt: +data.rt || 0,
      buttons: data.buttons | 0, dpad: data.dpad | 0,
    };
    const changed = old.on !== next.on || old.name !== next.name || old.buttons !== next.buttons || old.dpad !== next.dpad ||
      old.lt !== next.lt || old.rt !== next.rt || old.ls[0] !== next.ls[0] || old.ls[1] !== next.ls[1];
    if (next.on && old.on) {
      const rise = next.buttons & ~old.buttons;
      const dRise = next.dpad & ~old.dpad;
      const q = this.queues[p];
      if (rise & BITS.A) q.punch++;
      if (rise & BITS.B) q.kick++;
      if (rise & BITS.X) q.heavy++;
      if (rise & BITS.Y) q.blast++;
      if ((next.rt > 0.3 && old.rt <= 0.3) || (rise & BITS.RB)) q.dash++;
      if (rise & BITS.START) q.start++;
      if (rise & BITS.BACK) q.back++;
      const upNow = next.ls[1] > 0.55 || (next.dpad & DP.UP);
      const upOld = old.ls[1] > 0.55 || (old.dpad & DP.UP);
      if (upNow && !upOld) q.jump++;
    }
    // short history so PadLink's own virtual pad (which mirrors the phone) can be recognised
    const hist = this.phoneHistory[p];
    hist.push({ t: performance.now(), buttons: next.buttons, dpad: next.dpad, lt: next.lt, rt: next.rt, ls: next.ls });
    if (hist.length > 64) hist.shift();
    this.phone[p] = next;
    if (changed) { this._emitStatus(); if (this.onFeed) this.onFeed(); }
  }

  _emitStatus() { for (const fn of this.statusListeners) { try { fn(); } catch (e) { /* ignore */ } } }
  onStatus(fn) { this.statusListeners.push(fn); }
  get feedCount() { return this._feedCount; }

  // ------------------------------------------------------------- keyboard
  _keyDown(e) {
    const code = e.code;
    if (GAME_KEYS.has(code)) e.preventDefault();
    if (e.repeat) return;
    this.keysDown.add(code);
    if (this.onKey) { try { this.onKey(code, e); } catch (err) { /* ignore */ } }
    for (const p of [1, 2]) {
      if (this.phone[p].on) continue; // phone has priority for this player
      const km = KEYMAP[p], q = this.queues[p];
      if (km.punch.includes(code)) q.punch++;
      else if (km.kick.includes(code)) q.kick++;
      else if (km.heavy.includes(code)) q.heavy++;
      else if (km.blast.includes(code)) q.blast++;
      else if (km.dash.includes(code)) q.dash++;
      else if (km.up.includes(code)) q.jump++;
    }
  }
  _keyHeld(p, action) {
    const km = KEYMAP[p];
    for (const c of km[action]) if (this.keysDown.has(c)) return true;
    return false;
  }

  // ------------------------------------------------------------- gamepads
  _readGamepad(gp) {
    const btn = (i) => !!(gp.buttons[i] && (gp.buttons[i].pressed || (gp.buttons[i].value || 0) > 0.5));
    const val = (i) => { const b = gp.buttons[i]; return b ? Math.max(b.value || 0, b.pressed ? 1 : 0) : 0; };
    const axes = gp.axes || [];
    // Locate a HID hat switch: its centred value is reported above +1.
    let hat = null;
    if (this.hatIndex.has(gp.index)) hat = axes[this.hatIndex.get(gp.index)];
    if (hat == null) {
      for (let i = 0; i < axes.length; i++) {
        if (axes[i] > 1.05) { this.hatIndex.set(gp.index, i); hat = axes[i]; break; }
      }
    }
    const profile = gp.mapping === 'standard' ? null : padProfiles.find((pr) => pr.id.test(gp.id || ''));
    let st;
    if (profile) {
      const r = profile.read(gp, btn, val, axes, hat);
      st = { ls: r.ls, rs: r.rs, lt: r.lt, rt: r.rt, buttons: r.buttons, dpad: r.dpad };
    } else {
      // W3C standard layout, also used as-is for unknown non-standard pads.
      let dpad = (btn(12) ? DP.UP : 0) | (btn(13) ? DP.DOWN : 0) | (btn(14) ? DP.LEFT : 0) | (btn(15) ? DP.RIGHT : 0);
      if (!dpad && hat != null) dpad = hatDir(hat);
      st = {
        ls: [stickAxis(axes[0]), stickAxis(-(axes[1] || 0))],
        rs: [stickAxis(axes[2]), stickAxis(-(axes[3] || 0))],
        lt: Math.max(val(6), btn(4) ? 1 : 0), rt: Math.max(val(7), btn(5) ? 1 : 0),
        buttons: (btn(0) ? BITS.A : 0) | (btn(1) ? BITS.B : 0) | (btn(2) ? BITS.X : 0) | (btn(3) ? BITS.Y : 0) |
          (btn(4) ? BITS.LB : 0) | (btn(5) ? BITS.RB : 0) | (btn(8) ? BITS.BACK : 0) | (btn(9) ? BITS.START : 0) |
          (btn(10) ? BITS.L3 : 0) | (btn(11) ? BITS.R3 : 0),
        dpad,
      };
    }
    return { on: true, name: padDisplayName(gp.id), ls: st.ls, rs: st.rs, lt: st.lt, rt: st.rt, buttons: st.buttons, dpad: st.dpad };
  }

  _padActive(st) {
    return !!(st.buttons || st.dpad || st.lt > 0.5 || st.rt > 0.5 ||
      Math.abs((st.ls && st.ls[0]) || 0) > 0.5 || Math.abs((st.ls && st.ls[1]) || 0) > 0.5);
  }

  // PadLink's virtual Xbox 360 pad repeats whatever the phone sends. It must
  // never be assigned to a player, otherwise a phone would echo into the other
  // fighter and an idle virtual pad would block the keyboard fallback.
  _isPhoneEcho(st, now) {
    for (const p of [1, 2]) {
      if (!this.phone[p].on) continue;
      const hist = this.phoneHistory[p];
      for (let i = hist.length - 1; i >= 0 && now - hist[i].t < 700; i--) {
        const h = hist[i];
        if ((st.buttons & 1023) === (h.buttons & 1023) && st.dpad === (h.dpad & 15) &&
          Math.abs(st.lt - h.lt) < 0.12 && Math.abs(st.rt - h.rt) < 0.12 &&
          Math.abs(st.ls[0] - h.ls[0]) < 0.12 && Math.abs(st.ls[1] - h.ls[1]) < 0.12) return true;
      }
    }
    return false;
  }

  _pollGamepads(now) {
    const out = {};
    if (!navigator.getGamepads) return out;
    let pads;
    try { pads = navigator.getGamepads(); } catch (e) { return out; }
    const list = [];
    for (const gp of pads) if (gp && gp.connected) list.push(gp);
    const present = new Set(list.map((gp) => gp.index));
    for (const idx of [...this.gpAssign.keys()]) if (!present.has(idx)) this.gpAssign.delete(idx);
    for (const idx of [...this.gpPrev.keys()]) if (!present.has(idx)) this.gpPrev.delete(idx);
    for (const idx of [...this.hatIndex.keys()]) if (!present.has(idx)) this.hatIndex.delete(idx);

    const states = new Map();
    for (const gp of list) states.set(gp.index, this._readGamepad(gp));

    // Slots go to the first two pads that are actually used (in index order),
    // so idle or mirrored pads can never steal Player 1 / Player 2.
    const taken = new Set(this.gpAssign.values());
    for (const gp of list) {
      if (taken.has(1) && taken.has(2)) break;
      if (this.gpAssign.has(gp.index)) continue;
      const st = states.get(gp.index);
      if (!this._padActive(st)) continue;
      if (this._isPhoneEcho(st, now)) continue;
      const slot = !taken.has(1) ? 1 : 2;
      this.gpAssign.set(gp.index, slot);
      taken.add(slot);
    }

    const snap = { 1: null, 2: null };
    for (const gp of list) {
      const slot = this.gpAssign.get(gp.index);
      if (!slot) continue;
      const cur = states.get(gp.index);
      snap[slot] = { on: true, name: cur.name };
      const old = this.gpPrev.get(gp.index) || emptyPad();
      const rise = cur.buttons & ~old.buttons;
      const q = this.queues[slot];
      if (rise & BITS.A) q.punch++;
      if (rise & BITS.B) q.kick++;
      if (rise & BITS.X) q.heavy++;
      if (rise & BITS.Y) q.blast++;
      if ((cur.rt > 0.3 && old.rt <= 0.3) || (rise & BITS.RB)) q.dash++;
      if (rise & BITS.START) q.start++;
      if (rise & BITS.BACK) q.back++;
      const upNow = (cur.ls[1] || 0) > 0.55 || !!(cur.dpad & DP.UP);
      const upOld = (old.ls[1] || 0) > 0.55 || !!(old.dpad & DP.UP);
      if (upNow && !upOld) q.jump++;
      this.gpPrev.set(gp.index, cur);
      out[slot] = cur;
    }
    this.gamepads = snap;
    const key = `${snap[1] ? snap[1].name : ''}|${snap[2] ? snap[2].name : ''}`;
    if (key !== this.gpLastKey) { this.gpLastKey = key; this._emitStatus(); }
    return out;
  }

  clearQueues() {
    for (const p of [1, 2]) {
      const q = this.queues[p];
      for (const a of Object.keys(q)) q[a] = 0;
    }
  }

  // ------------------------------------------------------------- per-frame snapshot
  buildInputs() {
    const gps = this._pollGamepads(performance.now());
    const out = {};
    for (const p of [1, 2]) {
      const phone = this.phone[p];
      const gp = gps[p];
      const src = phone.on ? phone : gp; // phone keeps priority over a PC pad
      let x = 0, up = false, down = false, guard = false;
      if (src) {
        x = src.ls[0] || 0; if (Math.abs(x) < 0.18) x = 0;
        if (src.dpad & DP.LEFT) x = -Math.max(1, Math.abs(x));
        if (src.dpad & DP.RIGHT) x = Math.max(1, Math.abs(x));
        up = (src.ls[1] || 0) > 0.55 || !!(src.dpad & DP.UP);
        down = (src.ls[1] || 0) < -0.55 || !!(src.dpad & DP.DOWN);
        guard = (src.lt || 0) > 0.3 || !!(src.buttons & BITS.LB);
      }
      if (!phone.on && !gp) {
        const l = this._keyHeld(p, 'left'), r = this._keyHeld(p, 'right');
        x = (r ? 1 : 0) - (l ? 1 : 0);
        up = this._keyHeld(p, 'up');
        down = this._keyHeld(p, 'down');
        guard = this._keyHeld(p, 'guard');
      }
      const q = this.queues[p];
      const inp = {
        x: Math.max(-1, Math.min(1, x)), up, down, guard,
        punch: q.punch > 0, kick: q.kick > 0, heavy: q.heavy > 0, blast: q.blast > 0,
        dash: q.dash > 0, start: q.start > 0, back: q.back > 0, jump: q.jump > 0 || (up && !this.prevUp[p]),
        source: phone.on ? 'phone' : gp ? 'gamepad' : 'keyboard',
      };
      for (const a of ACTIONS) if (q[a] > 0) q[a]--;
      if (q.jump > 0) q.jump--;
      this.prevUp[p] = up;
      out[p] = inp;
    }
    return out;
  }
}
