/* =====================================================================
   PadLink mobile controller - client logic
   Multi-touch virtual gamepad that streams state to the PC over WebSocket.
   ===================================================================== */
(() => {
  'use strict';

  // -------------------------------------------------------------------
  // Protocol constants (MUST match server/backends.py)
  // -------------------------------------------------------------------
  const STAGE_W = 1440, STAGE_H = 720;
  const BITS = {
    a: 1 << 0, b: 1 << 1, x: 1 << 2, y: 1 << 3,
    lb: 1 << 4, rb: 1 << 5, back: 1 << 6, start: 1 << 7,
    l3: 1 << 8, r3: 1 << 9, guide: 1 << 10, share: 1 << 11, touchpad: 1 << 12,
  };
  const DP = { up: 1, right: 2, down: 4, left: 8 };

  // Opening /pad2 turns this page into the Player 2 controller for the
  // built-in Taddow Clash game.  Player 1 keeps using the normal page.
  const PAD_SLOT = /^\/pad2(?:\/|$)/.test(location.pathname) ? 2 : 1;

  const $ = (id) => document.getElementById(id);
  const stage = $('stage');
  const topbarEl = $('topbar');
  const skins = { xbox: $('skin-xbox'), playstation: $('skin-playstation') };
  const statusEl = $('status');
  const statusText = $('statusText');
  const toastEl = $('toast');
  const helpEl = $('help');
  const helpBackendEl = $('helpBackend');
  const chkHaptics = $('chkHaptics');

  // -------------------------------------------------------------------
  // Input mode: touch phone vs desktop / mouse
  // Phones (coarse pointer) get the portrait rotate blocker and a compact
  // bar; desktop browsers (fine pointer, even on touch laptops) never see
  // the blocker and get a wider layout with desktop hints in the help sheet.
  // -------------------------------------------------------------------
  function detectTouch() {
    if (!window.matchMedia) return (navigator.maxTouchPoints || 0) > 0;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const noHover = window.matchMedia('(hover: none)').matches;
    const touchPoints = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
    return coarse || (noHover && touchPoints);
  }
  let isTouch = detectTouch();
  function applyInputMode() {
    isTouch = detectTouch();
    document.body.classList.toggle('is-touch', isTouch);
    document.body.classList.toggle('is-desktop', !isTouch);
    document.body.dataset.input = isTouch ? 'touch' : 'mouse';
  }
  applyInputMode();
  if (window.matchMedia) {
    const onModeChange = () => { applyInputMode(); layout(); };
    for (const q of ['(pointer: coarse)', '(hover: none)']) {
      const mq = window.matchMedia(q);
      if (mq.addEventListener) mq.addEventListener('change', onModeChange);
      else if (mq.addListener) mq.addListener(onModeChange);
    }
  }

  // -------------------------------------------------------------------
  // Local input state (single snapshot shared by both skins)
  // -------------------------------------------------------------------
  const state = {
    ls: { x: 0, y: 0 }, rs: { x: 0, y: 0 },
    lt: 0, rt: 0,
    buttons: 0, dpad: 0,
  };
  const resets = [];

  let haptics = true;
  try { haptics = localStorage.getItem('padlink.haptics') !== '0'; } catch (e) { /* private mode */ }
  chkHaptics.checked = haptics;

  let currentSkin = 'xbox';
  try { currentSkin = localStorage.getItem('padlink.skin') === 'playstation' ? 'playstation' : 'xbox'; } catch (e) { /* ignore */ }

  // -------------------------------------------------------------------
  // Networking
  // -------------------------------------------------------------------
  let ws = null;
  let reconnectTimer = null;
  let reconnectDelay = 400;
  let connected = false;
  let standby = false;
  let claimPending = true; // next state frame asks the PC to hand control to us
  let rtt = null;
  let pingTimer = null;
  let pingId = 0;
  let lastPongAt = 0;
  let backendLabel = '';

  function deviceName() {
    const ua = navigator.userAgent || '';
    if (/Android/i.test(ua)) {
      const m = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|\))/i);
      if (m && m[1] && !/^wv$/i.test(m[1].trim())) return m[1].trim().slice(0, 32);
      return 'Android phone';
    }
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Windows/i.test(ua)) return 'PC browser';
    if (/Macintosh/i.test(ua)) return 'Mac browser';
    return 'Phone';
  }

  function renderStatus() {
    let kind, text;
    if (!connected) { kind = 'offline'; text = 'Reconnecting…'; }
    else if (standby) { kind = 'standby'; text = 'Standby'; }
    else { kind = 'online'; text = rtt == null ? 'Connected' : `Connected · ${rtt} ms`; }
    statusEl.dataset.state = kind;
    statusText.textContent = text;
  }

  function sendRaw(obj) {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(obj)); } catch (e) { /* socket closing */ }
    }
  }

  function sendHello() {
    const name = PAD_SLOT === 2 ? `${deviceName()} · P2` : deviceName();
    sendRaw({ t: 'hello', name, skin: currentSkin, proto: 1, slot: PAD_SLOT });
  }

  function startPing() {
    stopPing();
    lastPongAt = performance.now();
    pingTimer = setInterval(() => {
      if (!ws || ws.readyState !== 1) return;
      // No answer for a while: the Wi-Fi link is probably gone even though
      // the socket was never closed. Drop it so the reconnect loop kicks in.
      // Background tabs throttle timers to about once a minute, so only judge
      // liveness while the page is actually visible (otherwise a PadLink tab
      // left open on the PC would keep reconnecting and steal control).
      if (!document.hidden && performance.now() - lastPongAt > 4500) {
        try { ws.close(); } catch (e) { /* ignore */ }
        return;
      }
      sendRaw({ t: 'ping', id: ++pingId, ts: performance.now() });
    }, 1500);
  }
  function stopPing() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(3000, reconnectDelay * 1.7);
  }

  function connect() {
    clearTimeout(reconnectTimer);
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    let socket;
    try {
      socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + (PAD_SLOT === 2 ? '/ws/pad2' : '/ws'));
    } catch (e) {
      scheduleReconnect();
      return;
    }
    ws = socket;

    socket.onopen = () => {
      if (ws !== socket) return;
      connected = true; standby = false; reconnectDelay = 400; rtt = null;
      // A page opened/reconnected in a background tab must not take control
      // away from the phone that is being used; a visible page claims it.
      claimPending = !document.hidden;
      sendHello(); startPing();
      // Claim control right away instead of waiting for the first animation
      // frame (the frame loop below streams updates from then on).
      sendState();
      renderStatus();
    };
    socket.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'welcome') {
        backendLabel = msg.backend_label || '';
        updateHelpBackend();
      } else if (msg.t === 'pong') {
        lastPongAt = performance.now();
        if (typeof msg.ts === 'number') {
          rtt = Math.max(0, Math.round(performance.now() - msg.ts));
          renderStatus();
        }
      } else if (msg.t === 'replaced') {
        if (ws === socket) {
          standby = true;
          renderStatus();
          showToast(PAD_SLOT === 2
            ? 'Another phone took Player 2 — touch any control to take it back'
            : 'Another phone took control — touch any control to take over', 2800);
        }
      } else if (msg.t === 'vibrate') {
        // Game feedback (hits, blocks, K.O.) sent by the game page.
        const ms = Math.max(0, Math.min(160, Number(msg.ms) || 0));
        if (ms) buzz(ms);
      }
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null; connected = false; standby = false; rtt = null;
      stopPing(); renderStatus(); scheduleReconnect();
    };
    socket.onerror = () => { try { socket.close(); } catch (e) { /* ignore */ } };
  }

  // Called on every local touch: wake a sleeping connection, take over from standby.
  function noteLocalInput() {
    if (standby) { standby = false; renderStatus(); hideToast(); }
    claimPending = true;
    if (!connected) { reconnectDelay = 300; connect(); }
  }

  function updateHelpBackend() {
    helpBackendEl.textContent = backendLabel ? `PC input: ${backendLabel}` : '';
  }

  // -------------------------------------------------------------------
  // Toast
  // -------------------------------------------------------------------
  let toastTimer = null;
  function showToast(text, ms = 2200) {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    if (ms) toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() { toastEl.classList.remove('show'); }

  // -------------------------------------------------------------------
  // Stage scaling (fit the 1440x720 canvas into the viewport)
  // -------------------------------------------------------------------
  function layout() {
    const vw = window.innerWidth, vh = window.innerHeight;
    // Phones use every pixel: the controller fills the full screen height and
    // the floating top bar sits over the empty space between the triggers and
    // bumpers. Desktop browsers keep the controller below the bar with air.
    const padX = isTouch ? 2 : Math.round(Math.min(28, Math.max(14, vw * 0.014)));
    const padBottom = isTouch ? 2 : 10;
    const gap = isTouch ? 0 : 8;
    const bar = topbarEl.getBoundingClientRect();
    const top = isTouch ? 0 : Math.min(vh * 0.22, Math.max(0, bar.bottom + gap));
    const availW = Math.max(100, vw - padX * 2);
    const availH = Math.max(100, vh - top - padBottom);
    const s = Math.min(availW / STAGE_W, availH / STAGE_H);
    const x = (vw - STAGE_W * s) / 2;
    const y = top + (vh - top - padBottom - STAGE_H * s) / 2;
    stage.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
  }

  function toStage(clientX, clientY) {
    const r = stage.getBoundingClientRect();
    return {
      x: (clientX - r.left) / r.width * STAGE_W,
      y: (clientY - r.top) / r.height * STAGE_H,
    };
  }

  // -------------------------------------------------------------------
  // Haptics
  // -------------------------------------------------------------------
  function buzz(ms) {
    if (!haptics || !navigator.vibrate) return;
    try { navigator.vibrate(ms); } catch (e) { /* unsupported */ }
  }

  // -------------------------------------------------------------------
  // Input reset (called on skin change, app switch, help, etc.)
  // -------------------------------------------------------------------
  function resetInputs() {
    state.ls.x = state.ls.y = 0;
    state.rs.x = state.rs.y = 0;
    state.lt = 0; state.rt = 0;
    state.buttons = 0; state.dpad = 0;
    for (const fn of resets) { try { fn(); } catch (e) { /* ignore */ } }
  }

  // -------------------------------------------------------------------
  // Control binders
  // -------------------------------------------------------------------
  function bindButton(el) {
    const mask = BITS[el.dataset.bit];
    if (!mask) return;
    let pid = null;

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch (err) { /* older browser */ }
      el.classList.add('active');
      state.buttons |= mask;
      noteLocalInput();
      buzz(8);
    });
    const release = (e) => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      el.classList.remove('active');
      state.buttons &= ~mask;
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);

    resets.push(() => {
      pid = null;
      el.classList.remove('active');
    });
  }

  function bindTrigger(el) {
    const key = el.dataset.key; // 'lt' | 'rt'
    const cx = Number(el.dataset.cx), cy = Number(el.dataset.cy);
    const h = Number(el.dataset.h);
    const rad = (Number(el.dataset.rot) || 0) * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const fill = el.querySelector('.trig-fill');
    let pid = null;

    function valueAt(e) {
      const pt = toStage(e.clientX, e.clientY);
      const dx = pt.x - cx, dy = pt.y - cy;
      // undo the pill rotation to get local coordinates
      const ly = -dx * sin + dy * cos;
      const t = Math.min(1, Math.max(0, (ly + h / 2) / h)); // 0 = top edge, 1 = bottom edge
      // The upper 30 % of the pill is full force. Sliding the finger down
      // lowers the analog value smoothly to 50 %, so racing / flying games
      // get a real analog trigger.
      const k = Math.min(1, Math.max(0, (t - 0.3) / 0.7));
      return Math.min(1, Math.max(0.5, 1 - 0.5 * Math.pow(k, 1.5)));
    }
    function render(v) {
      const H = h * v;
      fill.setAttribute('y', (h / 2 - H).toFixed(1));
      fill.setAttribute('height', Math.max(0, H).toFixed(1));
    }

    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { el.setPointerCapture(pid); } catch (err) { /* ignore */ }
      el.classList.add('active');
      const v = valueAt(e);
      state[key] = v;
      render(v);
      noteLocalInput();
      buzz(8);
    });
    el.addEventListener('pointermove', (e) => {
      if (pid === null || e.pointerId !== pid) return;
      const v = valueAt(e);
      state[key] = v;
      render(v);
    });
    const release = (e) => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      state[key] = 0;
      render(0);
      el.classList.remove('active');
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
    el.addEventListener('lostpointercapture', release);

    resets.push(() => {
      pid = null;
      el.classList.remove('active');
      state[key] = 0;
      render(0);
    });
  }

  function bindStick(el) {
    const hit = el.querySelector('.hit');
    const knob = el.querySelector('.knob');
    const key = el.dataset.key; // 'ls' | 'rs'
    const cx = Number(el.dataset.cx), cy = Number(el.dataset.cy);
    const travel = Number(el.dataset.travel) || 58;
    const pull = Number(el.dataset.pull) || 92;
    const clickBit = key === 'ls' ? BITS.l3 : BITS.r3;
    let pid = null, downT = 0, moved = 0, lastX = 0, lastY = 0, clickTimer = null;

    function update(e) {
      const pt = toStage(e.clientX, e.clientY);
      moved += Math.hypot(pt.x - lastX, pt.y - lastY);
      lastX = pt.x; lastY = pt.y;

      const dx = pt.x - cx, dy = pt.y - cy;
      const dist = Math.hypot(dx, dy);
      const mag = Math.min(1, dist / pull);
      const ux = dist > 0.0001 ? dx / dist : 0;
      const uy = dist > 0.0001 ? dy / dist : 0;

      state[key].x = ux * mag;
      state[key].y = -uy * mag; // gamepad Y is positive upwards
      knob.setAttribute('transform', `translate(${(ux * mag * travel).toFixed(2)} ${(uy * mag * travel).toFixed(2)})`);
    }

    hit.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      downT = performance.now();
      moved = 0;
      const pt = toStage(e.clientX, e.clientY);
      lastX = pt.x; lastY = pt.y;
      try { hit.setPointerCapture(pid); } catch (err) { /* ignore */ }
      el.classList.add('active');
      knob.classList.add('dragging');
      update(e);
      noteLocalInput();
      const v = Math.hypot(state[key].x, state[key].y);
      if (v > 0.75) buzz(6);
    });
    hit.addEventListener('pointermove', (e) => {
      if (pid === null || e.pointerId !== pid) return;
      update(e);
    });

    const finish = (e, cancelled) => {
      if (pid === null || e.pointerId !== pid) return;
      const dt = performance.now() - downT;
      pid = null;
      knob.classList.remove('dragging');
      state[key].x = 0; state[key].y = 0;
      knob.setAttribute('transform', 'translate(0 0)');
      el.classList.remove('active');
      if (!cancelled && dt < 230 && moved < 16) clickStick();
    };
    hit.addEventListener('pointerup', (e) => finish(e, false));
    hit.addEventListener('pointercancel', (e) => finish(e, true));
    hit.addEventListener('lostpointercapture', (e) => finish(e, true));

    function clickStick() {
      state.buttons |= clickBit;
      buzz(14);
      el.classList.add('clicked');
      clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        state.buttons &= ~clickBit;
        el.classList.remove('clicked');
      }, 150);
    }

    resets.push(() => {
      pid = null;
      clearTimeout(clickTimer);
      state.buttons &= ~clickBit;
      el.classList.remove('active', 'clicked');
      knob.classList.remove('dragging');
      knob.setAttribute('transform', 'translate(0 0)');
    });
  }

  function bindDpad(el) {
    const hit = el.querySelector('.hit');
    const cx = Number(el.dataset.cx), cy = Number(el.dataset.cy);
    const arms = {};
    el.querySelectorAll('.dp-arm').forEach((a) => { arms[a.dataset.dir] = a; });
    const DIAG = Math.cos(Math.PI / 8);
    let pid = null, mask = 0;

    function paint() {
      for (const dir in arms) arms[dir].classList.toggle('on', Boolean(mask & DP[dir]));
    }

    function apply(e) {
      const pt = toStage(e.clientX, e.clientY);
      const dx = pt.x - cx, dy = pt.y - cy;
      const dist = Math.hypot(dx, dy);
      let next = 0;
      if (dist > 36) {
        const ux = dx / dist, uy = dy / dist;
        if (ux > DIAG) next = DP.right;
        else if (ux < -DIAG) next = DP.left;
        else if (uy > DIAG) next = DP.down;
        else if (uy < -DIAG) next = DP.up;
        else next = (ux > 0 ? DP.right : DP.left) | (uy > 0 ? DP.down : DP.up);
      }
      if (next === mask) return;
      mask = next;
      state.dpad = mask;
      paint();
      if (mask) buzz(6);
    }

    hit.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (pid !== null) return;
      pid = e.pointerId;
      try { hit.setPointerCapture(pid); } catch (err) { /* ignore */ }
      el.classList.add('active');
      apply(e);
      noteLocalInput();
    });
    hit.addEventListener('pointermove', (e) => {
      if (pid !== null && e.pointerId === pid) apply(e);
    });
    const release = (e) => {
      if (pid === null || e.pointerId !== pid) return;
      pid = null;
      mask = 0;
      state.dpad = 0;
      el.classList.remove('active');
      paint();
    };
    hit.addEventListener('pointerup', release);
    hit.addEventListener('pointercancel', release);
    hit.addEventListener('lostpointercapture', release);

    resets.push(() => {
      pid = null;
      mask = 0;
      el.classList.remove('active');
      paint();
    });
  }

  function bindAll() {
    Object.values(skins).forEach((skinEl) => {
      const svg = skinEl.querySelector('svg');
      svg.querySelectorAll('[data-control="button"]').forEach(bindButton);
      svg.querySelectorAll('[data-control="trigger"]').forEach(bindTrigger);
      svg.querySelectorAll('[data-control="stick"]').forEach(bindStick);
      svg.querySelectorAll('[data-control="dpad"]').forEach(bindDpad);
    });
  }

  // -------------------------------------------------------------------
  // Skin switching
  // -------------------------------------------------------------------
  function applySkin(name, persist) {
    currentSkin = name === 'playstation' ? 'playstation' : 'xbox';
    document.body.dataset.skin = currentSkin;
    for (const key in skins) skins[key].dataset.active = key === currentSkin ? 'true' : 'false';
    document.querySelectorAll('#skinSwitch button').forEach((b) => {
      const on = b.dataset.skin === currentSkin;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (persist !== false) {
      try { localStorage.setItem('padlink.skin', currentSkin); } catch (e) { /* ignore */ }
    }
    resetInputs();
    if (connected) sendHello();
  }

  document.querySelectorAll('#skinSwitch button').forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.skin === currentSkin) return;
      applySkin(b.dataset.skin, true);
      buzz(10);
    });
  });

  // -------------------------------------------------------------------
  // Haptics toggle
  // -------------------------------------------------------------------
  chkHaptics.addEventListener('change', () => {
    haptics = chkHaptics.checked;
    try { localStorage.setItem('padlink.haptics', haptics ? '1' : '0'); } catch (e) { /* ignore */ }
    if (haptics) buzz(12);
  });

  // -------------------------------------------------------------------
  // Help sheet
  // -------------------------------------------------------------------
  function openHelp() {
    resetInputs();
    helpEl.classList.remove('hidden');
  }
  function closeHelp() { helpEl.classList.add('hidden'); }

  $('btnHelp').addEventListener('click', openHelp);
  $('btnHelpClose').addEventListener('click', closeHelp);
  helpEl.addEventListener('pointerdown', (e) => {
    if (e.target === helpEl) closeHelp();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !helpEl.classList.contains('hidden')) closeHelp();
  });

  // -------------------------------------------------------------------
  // Fullscreen
  // -------------------------------------------------------------------
  $('btnFull').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        const root = document.documentElement;
        if (!root.requestFullscreen) throw new Error('unsupported');
        await root.requestFullscreen();
        if (screen.orientation && screen.orientation.lock) {
          try { await screen.orientation.lock('landscape'); } catch (e) { /* not supported on desktop */ }
        }
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch (e) {
      showToast('Fullscreen is not available in this browser');
    }
  });

  // -------------------------------------------------------------------
  // State streaming loop (~60-90 Hz)
  // -------------------------------------------------------------------
  const round3 = (v) => Math.round(v * 1000) / 1000;

  function sendState() {
    if (!ws || ws.readyState !== 1) return;
    const msg = {
      t: 's',
      ls: [round3(state.ls.x), round3(state.ls.y)],
      rs: [round3(state.rs.x), round3(state.rs.y)],
      lt: round3(state.lt),
      rt: round3(state.rt),
      b: state.buttons,
      d: state.dpad,
    };
    if (claimPending) { msg.claim = 1; claimPending = false; }
    sendRaw(msg);
  }

  let lastSend = 0;
  function frame(now) {
    // 7 ms throttle lets 90/120 Hz phones send every frame instead of skipping one.
    if (connected && !standby && ws && ws.readyState === 1 && now - lastSend >= 7) {
      lastSend = now;
      sendState();
    }
    requestAnimationFrame(frame);
  }
  // Button / trigger touches are pushed immediately (bubble phase, after the
  // button handler has updated the state) instead of waiting for the next frame.
  function flushTouch() {
    if (connected && !standby && ws && ws.readyState === 1) {
      lastSend = performance.now();
      sendState();
    }
  }
  for (const ev of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(ev, (e) => { if (e.target && e.target.closest && e.target.closest('#stage')) flushTouch(); }, false);
  }

  // -------------------------------------------------------------------
  // Lifecycle & safety
  // -------------------------------------------------------------------
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      resetInputs();
    } else {
      layout();
      if (!ws) { reconnectDelay = 300; connect(); }
    }
  });
  window.addEventListener('blur', () => resetInputs());
  window.addEventListener('pagehide', () => { try { if (ws) ws.close(); } catch (e) { /* ignore */ } });
  window.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', () => {
    resetInputs();
    setTimeout(layout, 120);
    setTimeout(layout, 450);
  });
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', layout);
    window.visualViewport.addEventListener('scroll', layout);
  }

  // -------------------------------------------------------------------
  // Init
  // -------------------------------------------------------------------
  function init() {
    if (PAD_SLOT === 2) {
      document.body.dataset.slot = '2';
      document.title = 'PadLink — Player 2';
    }
    bindAll();
    applySkin(currentSkin, false);
    layout();
    renderStatus();
    connect();
    requestAnimationFrame(frame);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
