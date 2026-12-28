// =====================================================================
// Taddow Clash — game orchestrator (modes, tutorial, rounds, HUD, camera)
// =====================================================================
import * as THREE from 'three';
import { Arena } from './arena.js';
import { FX } from './fx.js';
import { createFighterModel } from './models.js';
import { Fighter, Projectile, ARENA_HALF, BLAST_COST } from './fighter.js';
import { RobotAI } from './ai.js';
import { InputManager } from './input.js';
import { AudioEngine } from './audio.js';

// ---------------------------------------------------------------------
// constants & helpers
// ---------------------------------------------------------------------
const ROUND_TIME = 120;       // every round lasts at least two minutes
const OVERTIME_STEP = 60;     // single-player overtime extension (RONIN-9 must fall)
const ROUNDS_TO_WIN = 2;      // multiplayer only: best of three
const TUT_TIME = 30;
const TRAIN_FLOOR = 0.08;     // endless training dummy never drops below 8% health

const DIFF = {
  easy: { label: 'NOVICE', note: 'Slower reactions and gentle pressure. Learn the pace of the fight.' },
  normal: { label: 'WARRIOR', note: 'Balanced reactions and combos. A fair first fight.' },
  hard: { label: 'MASTER', note: 'Lightning punishes, heavy combos and smart guarding. Master the dash.' },
};

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const pad2 = (n) => String(n).padStart(2, '0');
const fmtClock = (sec) => {
  const t = Math.max(0, Math.ceil(Number.isFinite(sec) ? sec : 0));
  return Math.floor(t / 60) + ':' + pad2(t % 60);
};
const easeOut = (k) => 1 - Math.pow(1 - k, 3);
const NEUTRAL_INPUT = Object.freeze({
  x: 0, up: false, down: false, guard: false, punch: false, kick: false, heavy: false, blast: false, dash: false, jump: false, start: false, source: 'neutral',
});

const TUT_STEPS = [
  { key: 'move', hold: 0.22, prompt: '<kbd>A</kbd><kbd>D</kbd> MOVE', hint: 'Tilt the left stick left / right on your phone — or press A / D on the keyboard.' },
  { key: 'jump', hold: 0, prompt: '<kbd>W</kbd> JUMP', hint: 'Push the left stick up on your phone — or press W.' },
  { key: 'punch', hold: 0, prompt: '<kbd>A</kbd> PUNCH', hint: 'Phone: A button · Keyboard: J. Tap it three times for the Three-Fang combo!' },
  { key: 'kick', hold: 0, prompt: '<kbd>B</kbd> KICK', hint: 'Phone: B button · Keyboard: K. Hold ↓ + B to sweep the legs.' },
  { key: 'heavy', hold: 0, prompt: '<kbd>X</kbd> SHADOW BREAKER', hint: 'Phone: X button · Keyboard: L. A slow launcher that crushes guard.' },
  { key: 'guard', hold: 0.35, prompt: '<kbd>LT</kbd> GUARD', hint: 'Hold LT or LB on your phone — or Left Shift on the keyboard.' },
  { key: 'blast', hold: 0, prompt: '<kbd>Y</kbd> SHADOW BLAST', hint: 'Phone: Y button · Keyboard: I. Costs 35 shadow energy — you are charged up!' },
  { key: 'dash', hold: 0, prompt: '<kbd>RT</kbd> SHADOW DASH', hint: 'Phone: RT or RB · Keyboard: Space. Hold a direction to choose where you dash.' },
];

// ---------------------------------------------------------------------
// module state
// ---------------------------------------------------------------------
let arena, fx, input, audio, robotAI;
let F1, ROBOT, ONI, F2;            // F2 = active opponent (ROBOT or ONI)
let projectiles = [];
let selectedMode = 'single';
let bannerUntil = 0, calloutUntil = 0, flashTimer = 0, toastTimer = 0;
let last = 0;
const hudCache = {};
const camPos = new THREE.Vector3(0.3, 2.0, 11.2);
const camLook = new THREE.Vector3(0, 1.5, 0);
const _look = new THREE.Vector3();
const lastRumbleAt = { 1: 0, 2: 0 };
const perf = { warm: 0, t: 0, frames: 0, level: 0 };
// Graphics override chosen from the menu. "auto" keeps the adaptive tier
// (and lets the frame-rate governor step between Full / Reduced / Light);
// the other modes lock a tier so all 16 rendering systems can be forced on.
const QUALITY_MODES = ['auto', 'full', 'reduced', 'light'];
const QUALITY_LEVEL = { full: 0, reduced: 1, light: 2 };
const QUALITY_LABEL = { auto: 'AUTO', full: 'FULL', reduced: 'REDUCED', light: 'LIGHT' };
const QUALITY_NOTES = {
  auto: 'Graphics: automatic — adapts between Full, Reduced and Light.',
  full: 'Graphics: FULL — PBR, HDRI, soft shadows, SSR, planar reflections, full clouds, fog, god rays, vapor, anamorphic lens and LUT grade.',
  reduced: 'Graphics: REDUCED — post-processing pipeline at lower resolution with fewer cloud slices and ocean waves.',
  light: 'Graphics: LIGHT — direct render without post-processing for weak integrated GPUs.',
};
let qualityMode = 'auto';

const G = {
  state: 'loading', mode: 'single', difficulty: 'normal',
  real: 0, paused: false, howtoOpen: false, howtoFromPause: false, info: null,
  round: 1, roundTime: ROUND_TIME, wins: [0, 0], matchWinner: 0,
  hitstop: 0, slowTimer: 0, timeScale: 1, shake: 0, zoom: 0,
  revives: 0, overtime: 0, matchTime: 0, trainLastHit: -99,
  combo: { 1: { hits: 0, dmg: 0, timer: 0 }, 2: { hits: 0, dmg: 0, timer: 0 } },
  stats: { combo: { 1: 0, 2: 0 }, dmg: { 1: 0, 2: 0 }, hits: { 1: 0, 2: 0 } },
  intro: { t: 0, phase: 0 }, ko: null, me: { t: 0, winner: 0, training: false },
  tut: { active: false, training: false, t: TUT_TIME, step: 0, hold: 0, done: false, finishing: false, completed: false, finishAt: 0, delay: 0 },
  prevPhoneOn: { 1: false, 2: false }, prevGamepad: { 1: '', 2: '' }, lastPadKey: '',
  feedOk: false,
};

const el = {};

function cacheEls() {
  const ids = [
    'stage3d', 'fightHud', 'panel1', 'panel2', 'name1', 'name2', 'sub1', 'sub2', 'port2', 'hp1', 'hp2', 'ghost1', 'ghost2',
    'meter1', 'meter2', 'sf1', 'sf2', 'roundLabel', 'timer', 'combo1', 'combo2', 'pips1', 'pips2', 'tutorialCard', 'tutTime',
    'tutDots', 'tutPrompt', 'tutHint', 'tutBar', 'callout', 'calloutText', 'btnPause', 'banner', 'bannerSmall', 'bannerBig',
    'bannerSub', 'hitFlash', 'menu', 'btnQuality', 'btnSound', 'btnFull', 'diffChips', 'diffNote', 'startSingle', 'startMulti', 'startTraining',
    'joinDot1', 'joinDot2', 'joinName1', 'joinName2', 'joinUrl1', 'joinUrl2', 'menuPadStatus', 'menuPadText', 'loading', 'pause',
    'qrSingle', 'qrTrain', 'qrPad1', 'qrPad2', 'singleDot', 'singleName', 'singleUrl', 'trainDot', 'trainName', 'trainUrl',
    'qrPause', 'pauseDot', 'pauseName', 'pauseUrl',
    'btnResume', 'btnRestart', 'btnPauseHelp', 'btnQuit', 'results', 'resultTag', 'resultTitle', 'resultSub', 'resultStats',
    'btnRematch', 'btnResultsMenu', 'howto', 'btnHowClose', 'btnHowDone', 'toast', 'hudKeys',
    'pauseTag', 'pauseTitle',
  ];
  for (const id of ids) el[id] = $(id);
  el.hp = { 1: el.hp1, 2: el.hp2 };
  el.ghost = { 1: el.ghost1, 2: el.ghost2 };
  el.sf = { 1: el.sf1, 2: el.sf2 };
  el.meters = { 1: el.meter1, 2: el.meter2 };
  el.shells = { 1: el.hp1.closest('.health-shell'), 2: el.hp2.closest('.health-shell') };
  el.combo = { 1: el.combo1, 2: el.combo2 };
  el.pips = { 1: el.pips1, 2: el.pips2 };
  el.bestof = document.querySelector('.bestof');
  el.menuDot = el.menuPadStatus.querySelector('.dot');
  el.port2b = el.panel2.querySelectorAll('.portrait span')[1];
}

// ---------------------------------------------------------------------
// small UI helpers
// ---------------------------------------------------------------------
function setText(node, text, key) {
  if (hudCache[key] !== text) { hudCache[key] = text; node.textContent = text; }
}

function toast(msg, ms = 2300) {
  if (!el.toast) return;
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}

function flashHit() {
  el.hitFlash.classList.add('on');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.hitFlash.classList.remove('on'), 75);
}

function callout(text, dur = 0.95) {
  el.calloutText.textContent = text;
  el.callout.classList.add('show');
  calloutUntil = G.real + dur;
}

function showBanner(small, big, sub = '', cls = '', hold = 1.0) {
  el.bannerSmall.textContent = small || '';
  el.bannerBig.textContent = big || '';
  el.bannerSub.textContent = sub || '';
  el.banner.classList.remove('hidden', 'show', 'ko', 'win', 'lose');
  if (cls) el.banner.classList.add(cls);
  void el.banner.offsetWidth;
  el.banner.classList.add('show');
  bannerUntil = G.real + hold;
}

function hideBanner() {
  bannerUntil = 0;
  el.banner.classList.remove('show');
  el.banner.classList.add('hidden');
}

function resetCombo() {
  for (const id of [1, 2]) {
    G.combo[id] = { hits: 0, dmg: 0, timer: 0 };
    const node = el.combo[id];
    node.classList.remove('show');
    node.classList.add('hidden');
    hudCache['combo' + id] = '';
  }
}

function clearProjectiles() {
  for (const p of projectiles) { try { p.dispose(); } catch (e) { /* ignore */ } }
  projectiles.length = 0;
}

function resetStats() {
  G.stats = { combo: { 1: 0, 2: 0 }, dmg: { 1: 0, 2: 0 }, hits: { 1: 0, 2: 0 } };
}

function cleanPadName(p) { return (p.name || 'Controller').replace(/\s*·\s*P2\s*$/, ''); }

// ---------------------------------------------------------------------
// audio-safe helpers
// ---------------------------------------------------------------------
function soundInit() {
  if (!audio) return;
  audio.init();
  audio.resume();
}

function syncSoundBtn() {
  if (!el.btnSound) return;
  el.btnSound.textContent = audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
  el.btnSound.setAttribute('aria-pressed', audio.muted ? 'true' : 'false');
}

function toggleSound() {
  soundInit();
  const muted = !audio.muted;
  audio.setMuted(muted);
  try { localStorage.setItem('taddowclash.muted', muted ? '1' : '0'); } catch (e) { /* ignore */ }
  syncSoundBtn();
  if (!muted) audio.click();
  toast(muted ? 'Sound muted' : 'Sound on', 1200);
}

function toggleFullscreen() {
  const d = document.documentElement;
  try {
    if (!document.fullscreenElement) {
      const req = d.requestFullscreen || d.webkitRequestFullscreen;
      if (req) { const r = req.call(d); if (r && r.catch) r.catch(() => {}); }
      else toast('Fullscreen is not available in this browser', 1600);
    } else {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) { const r = ex.call(document); if (r && r.catch) r.catch(() => {}); }
    }
  } catch (e) { /* ignore */ }
}

// ---------------------------------------------------------------------
// lobby info + phone status
// ---------------------------------------------------------------------
function qrSrc(url) { return '/api/game/qr.svg?u=' + encodeURIComponent(url); }

// QR tiles load a server-drawn SVG; if the generator is unavailable the IP text stays usable.
function setQr(img, url) {
  if (!img || img.dataset.url === url) return;
  img.dataset.url = url;
  const tile = img.closest('.qr-tile');
  img.onload = () => { if (tile) tile.classList.remove('failed'); };
  img.onerror = () => { if (tile) tile.classList.add('failed'); };
  img.src = qrSrc(url);
}

function applyInfo(info) {
  const u1 = (info && info.urls && info.urls[0]) || location.origin;
  const u2 = (info && info.pad2_urls && info.pad2_urls[0]) || (u1 + '/pad2');
  const short = (u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const addresses = [[el.joinUrl1, u1], [el.joinUrl2, u2], [el.singleUrl, u1], [el.trainUrl, u1], [el.pauseUrl, u1]];
  for (const [node, url] of addresses) {
    if (!node) continue;
    node.textContent = short(url); node.title = url;
  }
  setQr(el.qrPad1, u1); setQr(el.qrPad2, u2); setQr(el.qrSingle, u1); setQr(el.qrTrain, u1); setQr(el.qrPause, u1);
}

async function refreshInfo() {
  try {
    const res = await fetch('/api/game/info', { cache: 'no-store' });
    if (res.ok) G.info = await res.json();
  } catch (e) { /* offline fallback below */ }
  if (!G.info) {
    const base = location.origin && location.origin !== 'null' ? location.origin : 'http://127.0.0.1:8765';
    G.info = { urls: [base], pad2_urls: [base + '/pad2'] };
  }
  applyInfo(G.info);
}

function updatePadStatus() {
  if (!input) return;
  const p1 = input.phone[1], p2 = input.phone[2];
  const g1 = input.gamepads && input.gamepads[1];
  const g2 = input.gamepads && input.gamepads[2];
  const solo = selectedMode !== 'multi';
  const key = `${p1.on}|${p1.name}|${p2.on}|${p2.name}|${selectedMode}|${g1 ? g1.name : ''}|${g2 ? g2.name : ''}`;
  if (key === G.lastPadKey) return;
  G.lastPadKey = key;
  const p1Ready = p1.on || !!g1;
  const p2Ready = p2.on || !!g2;
  const allReady = solo ? p1Ready : (p1Ready && p2Ready);
  const someReady = solo ? p1Ready : (p1Ready || p2Ready);
  el.menuDot.className = 'dot' + (allReady ? ' on' : (someReady ? ' warn' : ''));
  // PC controllers (USB pads / 2.4 GHz dongle receivers): listed next to the phones.
  const padBits = [];
  if (solo) { if (g1) padBits.push(`PC controller ready (${g1.name})`); }
  else if (g1 && g2) padBits.push(`PC controllers 1 & 2 ready (${g1.name})`);
  else if (g1) padBits.push(`PC controller 1 ready (${g1.name})`);
  else if (g2) padBits.push(`PC controller 2 ready (${g2.name})`);
  const anyPhone = p1.on || p2.on;
  let text;
  if (p1.on && p2.on) text = `Phone 1: ${cleanPadName(p1)} · Phone 2: ${cleanPadName(p2)} — both ready`;
  else if (p1.on) text = solo ? `Phone 1 connected (${cleanPadName(p1)}) — phone controller ready, keyboard still works` : `Phone 1 connected (${cleanPadName(p1)}) — Player 2 can join with /pad2 or the keyboard`;
  else if (p2.on) text = solo ? `Phone 2 connected (${cleanPadName(p2)}) — scan the Player 1 QR code above to play with a phone` : `Phone 2 connected (${cleanPadName(p2)}) — Player 1 can use the normal PadLink page or the keyboard`;
  else if (solo && g1) text = `PC controller ready (${g1.name}) — Player 1 · scan a QR code above to use a phone instead`;
  else if (!solo && g1 && g2) text = `PC controllers 1 & 2 ready (${g1.name}) — Player 1 and Player 2 · phones can still join with the QR codes above`;
  else if (!solo && (g1 || g2)) text = `PC controller ${g1 ? 1 : 2} ready (${(g1 || g2).name}) — join with a second PC controller, the /pad2 phone QR or the keyboard`;
  else text = 'No phone connected — scan a QR code above with your phone, or play with the keyboard';
  if (anyPhone && padBits.length) text += ' · ' + padBits.join(' · ');
  el.menuPadText.textContent = text;
  el.joinDot1.classList.toggle('on', p1.on);
  el.joinDot2.classList.toggle('on', p2.on);
  el.joinName1.textContent = p1.on ? cleanPadName(p1) : 'No phone';
  el.joinName2.textContent = p2.on ? cleanPadName(p2) : 'No phone';
  for (const [dot, name] of [[el.singleDot, el.singleName], [el.trainDot, el.trainName], [el.pauseDot, el.pauseName]]) {
    if (!dot || !name) continue;
    dot.classList.toggle('on', p1.on);
    name.textContent = p1.on ? `${cleanPadName(p1)} · connected` : 'No phone';
  }
}

function onPhoneStatus() {
  updatePadStatus();
  for (const p of [1, 2]) {
    const on = !!(input.phone[p] && input.phone[p].on);
    if (on !== G.prevPhoneOn[p]) {
      G.prevPhoneOn[p] = on;
      if (['tutorial', 'roundIntro', 'fight', 'ko'].includes(G.state) && !G.paused) {
        if (p === 1) toast(on ? `Player 1 phone connected — ${cleanPadName(input.phone[1])}` : 'Player 1 phone disconnected — keyboard fallback active');
        else toast(on ? (G.mode === 'multi' ? `Player 2 phone connected — ${cleanPadName(input.phone[2])}` : `Second phone connected — ${cleanPadName(input.phone[2])}`) : 'Second phone disconnected');
      }
    }
    // PC controllers (USB / 2.4 GHz dongle) joining or dropping mid-fight
    const gp = input.gamepads && input.gamepads[p];
    const gpName = gp && gp.on ? gp.name : '';
    if (gpName !== G.prevGamepad[p]) {
      G.prevGamepad[p] = gpName;
      if (['tutorial', 'roundIntro', 'fight', 'ko'].includes(G.state) && !G.paused && (p === 1 || G.mode === 'multi')) {
        toast(gpName ? `Player ${p} PC controller connected — ${gpName}` : `Player ${p} PC controller disconnected — keyboard fallback active`, 1900);
      }
    }
  }
}

// ---------------------------------------------------------------------
// menu: modes, difficulty, how-to modal
// ---------------------------------------------------------------------
function selectMode(mode, opts = {}) {
  if (mode === 'howto') { openHowto(false); return; }
  if (!['single', 'multi', 'training'].includes(mode)) return;
  selectedMode = mode;
  document.querySelectorAll('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  document.querySelectorAll('.pane').forEach((p) => p.classList.toggle('active', p.id === 'pane-' + mode));
  updatePadStatus();
  if (!opts.silent) soundInit(), audio.select();
}

function cycleMode(dir) {
  const modes = ['single', 'multi', 'training'];
  const i = modes.indexOf(selectedMode);
  selectMode(modes[(i + dir + modes.length) % modes.length]);
}

function setDifficulty(d, silent = false) {
  if (!DIFF[d]) return;
  G.difficulty = d;
  document.querySelectorAll('#diffChips button').forEach((b) => b.classList.toggle('active', b.dataset.diff === d));
  el.diffNote.textContent = DIFF[d].note;
  if (!silent) { if (!audio.ctx) soundInit(); audio.select(); }
}

function openHowto(fromPause = false) {
  G.howtoOpen = true; G.howtoFromPause = !!fromPause;
  if (fromPause) el.pause.classList.add('hidden');
  el.howto.classList.remove('hidden');
  soundInit(); audio.select();
}

function closeHowto() {
  if (!G.howtoOpen) return;
  G.howtoOpen = false;
  el.howto.classList.add('hidden');
  if (G.howtoFromPause) { G.howtoFromPause = false; if (G.paused) el.pause.classList.remove('hidden'); }
  audio.back();
}

// ---------------------------------------------------------------------
// tutorial
// ---------------------------------------------------------------------
function setDots() {
  el.tutDots.innerHTML = TUT_STEPS.map(() => '<i></i>').join('');
  hudCache.tutStep = -1; hudCache.tutDone = null;
}

function applyTutStep() {
  const tut = G.tut;
  const step = TUT_STEPS[tut.step];
  if (!step) return;
  el.tutPrompt.innerHTML = step.prompt;
  el.tutHint.textContent = step.hint;
  hudCache.tutStep = -1;
}

function tutAction(kind, name) {
  const tut = G.tut;
  if (G.state !== 'tutorial' || !tut.active || tut.done || tut.finishing) return;
  const step = TUT_STEPS[tut.step];
  if (!step) return;
  let hit = false;
  if (kind === 'jump') hit = step.key === 'jump';
  else if (kind === 'dash') hit = step.key === 'dash';
  else if (kind === 'attack') {
    if (step.key === 'punch') hit = ['punch1', 'punch2', 'punch3', 'airpunch'].includes(name);
    else if (step.key === 'kick') hit = ['kick', 'sweep', 'airkick'].includes(name);
    else if (step.key === 'heavy') hit = name === 'heavy';
    else if (step.key === 'blast') hit = name === 'blast';
  }
  if (hit) completeTutStep();
}

function completeTutStep() {
  const tut = G.tut;
  if (tut.done || G.state !== 'tutorial' || tut.finishing) return;
  tut.step++; tut.hold = 0;
  soundInit(); audio.tick();
  fx.spawnBurst(F1.x, F1.y + 1.75, 0xffd08a, 7, 0.55);
  if (tut.step >= TUT_STEPS.length) {
    tut.done = true; tut.finishAt = G.real + 1.05;
    el.tutPrompt.innerHTML = '<kbd>✓</kbd> ALL CONTROLS MASTERED';
    el.tutHint.textContent = G.mode === 'training' ? 'Drill complete — endless free training unlocked!' : 'RONIN-9 has seen enough. Get ready to fight!';
    el.tutorialCard.classList.add('done');
    audio.success();
    return;
  }
  const next = TUT_STEPS[tut.step];
  if (next.key === 'blast' && F1.meter < 60) F1.meter = 80;
  if (next.key === 'dash') F1.dashCooldown = 0;
  applyTutStep();
}

function startTutorial(training) {
  G.state = 'tutorial';
  G.wins = [0, 0]; updatePips();
  resetStats(); resetCombo();
  clearProjectiles(); fx.clear(); hideBanner();
  F1.resetRound(-2.1, 1, 40);
  F2.resetRound(2.35, -1, 30);
  robotAI.setPassive(true, 2.35);
  robotAI.reset();
  G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1; G.shake = 0; G.zoom = 0;
  G.trainLastHit = -99;
  const tut = G.tut;
  tut.active = true; tut.training = !!training; tut.t = TUT_TIME; tut.step = 0; tut.hold = 0;
  tut.done = false; tut.finishing = false; tut.completed = false; tut.finishAt = 0; tut.delay = 0.75;
  G.roundTime = TUT_TIME;
  el.roundLabel.textContent = training ? 'TRAINING' : 'WARM-UP';
  el.bestof.textContent = training ? '30-SECOND GUIDED DRILL' : '30-SECOND WARM-UP';
  el.tutorialCard.classList.remove('hidden', 'done');
  applyTutStep(); updateTutorialUi();
  input.clearQueues();
  soundInit(); audio.startBattle();
  showBanner(training ? 'TRAINING MODE' : 'SINGLE PLAYER · WARM-UP', training ? 'TRAINING' : 'WARM-UP', '30-SECOND CONTROL DRILL · 8 ACTIONS', '', 1.35);
}

// After the guided 30-second drill, Training becomes an endless free-practice dojo:
// RONIN-9 stays a passive sparring partner that recovers, the clock disappears and
// the only way out is the pause menu (Esc).
function startFreeTraining(completed) {
  const tut = G.tut;
  tut.active = false; tut.finishing = true; tut.completed = !!completed; tut.done = !!completed;
  if (G.paused) G.paused = false;
  hideModals();
  G.state = 'fight'; G.mode = 'training';
  G.round = 1; G.wins = [0, 0]; G.matchWinner = 0; updatePips();
  G.roundTime = Infinity; G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1; G.shake = 0; G.zoom = 0;
  G.trainLastHit = -99;
  clearProjectiles(); hideBanner(); resetCombo();
  el.tutorialCard.classList.add('hidden');
  el.bestof.textContent = 'ENDLESS · ESC TO EXIT';
  el.roundLabel.textContent = 'FREE TRAINING';
  robotAI.setPassive(true, 2.05);
  // keep both fighters where they stand, but refresh them for practice
  if (F1.grounded) F1.state = 'idle';
  F1.move = null; F1.queued = null; F1.velX = 0; F1.hitstun = 0; F1.invuln = 0.25;
  F1.health = F1.maxHealth; F1.guard = 100; F1.flash = 0; F1.meter = Math.max(F1.meter, 45);
  F2.health = F2.maxHealth; F2.state = 'idle'; F2.stateTime = 0; F2.move = null; F2.queued = null;
  F2.velX = 0; F2.velY = 0; F2.y = 0; F2.hitstun = 0; F2.invuln = 0; F2.grounded = true; F2.flash = 0;
  F2.fallAngle = 0; F2.body.rotation.x = 0; F2.body.position.y = 0;
  F2.meter = Math.min(100, Math.max(F2.meter, 35));
  input.clearQueues();
  soundInit(); audio.startBattle(); audio.success();
  showBanner('FREE TRAINING', completed ? 'ALL CONTROLS MASTERED' : 'ENDLESS DOJO', 'INFINITE TIME · RONIN-9 IS YOUR SPARRING PARTNER · ESC TO EXIT', completed ? 'win' : '', 1.9);
  callout(completed ? 'FREE TRAINING UNLOCKED' : 'FREE TRAINING', 1.3);
}

function finishTutorial(completed) {
  const tut = G.tut;
  if (tut.finishing) return;
  tut.finishing = true; tut.active = false; tut.completed = !!completed;
  el.tutorialCard.classList.add('hidden');
  audio.stopBattle();
  G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1;
  if (G.mode === 'training') {
    startFreeTraining(completed);
  } else {
    robotAI.setPassive(false);
    startRound(1);
  }
}

function updateTutorialUi() {
  if (el.tutorialCard.classList.contains('hidden')) return;
  const tut = G.tut;
  const tShow = Math.max(0, Math.ceil(tut.t));
  setText(el.tutTime, '0:' + pad2(tShow), 'tutTime');
  const urgent = !tut.done && tut.t <= 10;
  if (hudCache.tutUrgent !== urgent) { hudCache.tutUrgent = urgent; el.tutTime.classList.toggle('urgent', urgent); }
  const w = clamp((tut.t / TUT_TIME) * 100, 0, 100).toFixed(1) + '%';
  if (hudCache.tutBar !== w) { hudCache.tutBar = w; el.tutBar.style.width = w; }
  if (hudCache.tutStep !== tut.step || hudCache.tutDone !== tut.done) {
    hudCache.tutStep = tut.step; hudCache.tutDone = tut.done;
    [...el.tutDots.children].forEach((dot, i) => {
      dot.className = (i < tut.step || tut.done) ? 'done' : (i === tut.step ? 'now' : '');
    });
  }
}

function stepTutorial(realDt, gdt, inputs) {
  const tut = G.tut;
  if (!tut.active) return;
  if (tut.delay > 0) tut.delay -= realDt;
  else if (!tut.done) tut.t = Math.max(0, tut.t - realDt);

  if (gdt > 0) {
    F1.handleInput(inputs[1], F2, ctx);
    const aiInp = robotAI.update(gdt, F2, F1, ctx);
    F2.handleInput(aiInp, F1, ctx);
    F1.update(gdt, F2, ctx);
    F2.update(gdt, F1, ctx);
    if (G.state === 'tutorial') resolveCombat();
    if (G.state === 'tutorial') updateProjectiles(gdt);
    if (G.state === 'tutorial') separateBodies();
    F1.animate(gdt, F2, ctx);
    F2.animate(gdt, F1, ctx);
    if (G.state === 'tutorial') F2.health = F2.maxHealth; // sparring partner never goes down
  }

  if (G.state !== 'tutorial' || !tut.active || tut.finishing) return;
  if (tut.done) {
    if (G.real >= tut.finishAt) finishTutorial(true);
    return;
  }
  const step = TUT_STEPS[tut.step];
  if (step && step.hold) {
    let cond = false;
    if (step.key === 'move') cond = F1.grounded && F1.state === 'walk' && Math.abs(F1.velX) > 0.4;
    else if (step.key === 'guard') cond = F1.state === 'block';
    if (cond) {
      tut.hold += realDt;
      if (tut.hold >= step.hold) { completeTutStep(); return; }
    } else tut.hold = Math.max(0, tut.hold - realDt * 2);
  }

  if (tut.t <= 0) finishTutorial(false);
}

// ---------------------------------------------------------------------
// rounds
// ---------------------------------------------------------------------
function updatePips() {
  for (const id of [1, 2]) {
    const pips = el.pips[id].children;
    for (let i = 0; i < pips.length; i++) pips[i].classList.toggle('won', i < G.wins[id - 1]);
  }
}

function startRound(n) {
  G.round = n; G.state = 'roundIntro';
  G.intro = { t: 0, phase: 0 };
  G.roundTime = ROUND_TIME;
  G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1; G.shake = 0; G.zoom = 0;
  clearProjectiles(); fx.clear(); hideBanner(); resetCombo();
  F1.resetRound(-2.0, 1, G.mode === 'single' ? 35 : 20);
  F2.resetRound(2.0, -1, 20);
  robotAI.reset();
  robotAI.setPassive(false);
  el.tutorialCard.classList.add('hidden');
  updatePips();
  input.clearQueues();
  audio.startBattle();
  if (G.mode === 'single') {
    // Single player is one continuous duel: 2:00 on the clock, and the only way
    // to win is to eliminate RONIN-9. KAZE gets back up if he falls.
    el.bestof.textContent = 'ELIMINATE RONIN-9';
    showBanner(`SINGLE PLAYER · ${DIFF[G.difficulty].label}`, 'FINAL DUEL', `${F1.name} vs ${F2.name} · 2:00 ROUND · KEEP FIGHTING UNTIL RONIN-9 FALLS`, '', 0.95);
  } else {
    el.bestof.textContent = 'FIRST TO 2';
    const finalRound = G.round >= 3;
    const sub = `${F1.name}  vs  ${F2.name}`;
    showBanner('BEST OF THREE', finalRound ? 'FINAL ROUND' : `ROUND ${n}`, sub, '', 0.95);
  }
}

function stepRoundIntro(realDt, gdt, inputs) {
  const intro = G.intro;
  intro.t += realDt;
  if (gdt > 0) {
    F1.handleInput(NEUTRAL_INPUT, F2, ctx);
    F2.handleInput(NEUTRAL_INPUT, F1, ctx);
    F1.update(gdt, F2, ctx);
    F2.update(gdt, F1, ctx);
    F1.animate(gdt, F2, ctx);
    F2.animate(gdt, F1, ctx);
  }
  if (intro.phase === 0 && intro.t >= 0.95) {
    intro.phase = 1;
    const sub = G.mode === 'multi' ? 'PLAYER 1  VS  PLAYER 2' : G.mode === 'single' ? `${F2.name} · ${DIFF[G.difficulty].label} · ELIMINATE THE ANDROID` : `${F2.name} · SPARRING PARTNER`;
    showBanner('', 'FIGHT!', sub, '', 0.8);
    audio.countdown(true);
  }
  if (intro.t >= 1.72) {
    hideBanner();
    G.state = 'fight';
    G.roundTime = ROUND_TIME;
    G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1;
    F1.queued = null; F2.queued = null;
    input.clearQueues();
  }
}

// ---------------------------------------------------------------------
// combat glue
// ---------------------------------------------------------------------
function rumble(player, ms) {
  if (G.mode !== 'multi' && player === 2) return; // P2 is the CPU outside multiplayer
  const now = performance.now();
  if (now - lastRumbleAt[player] < 55) return;
  if (!['fight', 'ko', 'tutorial'].includes(G.state)) return;
  if (!input.phone[player] || !input.phone[player].on) return;
  lastRumbleAt[player] = now;
  try {
    if (input.ws && input.ws.readyState === 1) input.ws.send(JSON.stringify({ t: 'rumble', p: player, ms: Math.round(ms) }));
  } catch (e) { /* ignore */ }
}

function spawnProjectile(owner, move) {
  if (owner.meter < BLAST_COST) return;
  owner.meter -= BLAST_COST;
  const px = owner.x + owner.facing * 0.95, py = owner.y + 1.15;
  const p = new Projectile({ owner, x: px, y: py, dir: owner.facing, color: owner.fxColor, scene: arena.scene, textures: arena.tex, speed: 13.5 });
  projectiles.push(p);
  audio.blast();
  fx.spawnBurst(px, py, owner.fxColor, 12, 0.85);
  arena.addPuff(owner.x + owner.facing * 0.5, 0.3, 0.3, 0x8a93a8, 1.0, 0.22);
  G.shake = Math.max(G.shake, 0.16);
}

function shakeBar(id) {
  const shell = el.shells[id];
  if (!shell) return;
  shell.classList.remove('hurt');
  void shell.offsetWidth;
  shell.classList.add('hurt');
}

function registerHit(att, def, move, dir, opts = {}) {
  const blocked = !!opts.blocked;
  const hx = opts.x !== undefined ? opts.x : def.x - dir * 0.15;
  const hy = opts.y !== undefined ? opts.y : def.y + (opts.slashY || 1.15);
  const heavy = !!opts.blast || move.dmg >= 14 || !!move.heavyFx;

  // sparring bot: full health lock during the guided drill, recovering practice
  // dummy (never KO'd) during endless free training
  const freeTraining = G.mode === 'training' && G.state === 'fight';
  const sparBot = def !== F1 && (G.state === 'tutorial' || freeTraining);
  if (G.state === 'tutorial' && def !== F1) { def.health = def.maxHealth; def.koFromChip = false; }
  const holdDummy = (res) => {
    if (!sparBot || !freeTraining) return;
    G.trainLastHit = G.real;
    const floor = def.maxHealth * TRAIN_FLOOR;
    if (def.health < floor) def.health = floor;
    if (res.dead) {
      res.dead = false;
      if (def.state === 'ko') {
        def.state = 'hit'; def.hitstun = Math.max(0.25, def.hitstun || 0.3); def.hitTimer = 0;
        def.hitstunDur = Math.max(0.25, def.hitstunDur || 0.3);
        def.y = 0; def.velY = 0; def.grounded = true; def.koFromChip = false;
        def.fallAngle = 0; def.body.rotation.x = 0; def.body.position.y = 0; def.invuln = 0;
      }
    }
  };

  if (blocked) {
    const res = def.takeBlock(att, move, dir, ctx);
    holdDummy(res);
    G.hitstop = Math.max(G.hitstop, opts.blast ? 0.04 : 0.022);
    shakeBar(def.id);
    if (res.guardBreak) {
      fx.spawnGuardBreak(hx, hy, def.shieldColor);
      audio.guardBreak();
      G.shake = Math.max(G.shake, 0.45); G.zoom = Math.max(G.zoom, 0.3);
      callout('GUARD BREAK!', 1.1);
      rumble(def.id, 90);
    } else {
      fx.spawnHit(hx, hy, att.fxColor, heavy, true);
      audio.block();
      G.shake = Math.max(G.shake, 0.1 + (heavy ? 0.08 : 0));
      rumble(def.id, 20 + Math.min(36, move.dmg * 2));
    }
    if (res.dead) onDeath(att, def, opts);
    return { block: true, dead: !!res.dead, guardBreak: !!res.guardBreak, dmg: res.damage || 0 };
  }

  const res = def.takeHit(att, move, dir, ctx);
  holdDummy(res);
  const dealt = res.damage || 0;

  // shadow energy for the attacker
  att.meter = Math.min(100, att.meter + (move.meter || 0));

  // stats & combo
  G.stats.dmg[att.id] += dealt;
  G.stats.hits[att.id]++;
  const c = G.combo[att.id];
  c.hits++; c.dmg += dealt; c.timer = 1.5;
  if (c.hits > G.stats.combo[att.id]) G.stats.combo[att.id] = c.hits;

  G.hitstop = Math.max(G.hitstop, (move.hitstop || 0.04) + (res.dead ? 0.05 : 0));
  fx.spawnHit(hx, hy, att.fxColor, heavy, false);
  if (opts.blast) { fx.spawnBurst(hx, hy, att.fxColor, 16, 1.2); audio.blastHit(); }
  else audio.hit(Math.min(1.6, 0.55 + dealt / 12), heavy);
  G.shake = Math.max(G.shake, 0.11 + dealt * 0.017 + (res.dead ? 0.32 : 0));
  if (heavy) G.zoom = Math.max(G.zoom, res.dead ? 0.85 : 0.42);
  shakeBar(def.id);
  flashHit();
  rumble(def.id, Math.min(120, 18 + dealt * 3));
  if (opts.callout) callout(opts.callout, 1.0);
  if (res.dead) onDeath(att, def, opts);
  return { block: false, dead: !!res.dead, dmg: dealt };
}

function onDeath(att, def, opts) {
  if (G.state !== 'fight') return;
  if (G.mode === 'training') return; // practice dummy can never end the session
  if (G.mode === 'single' && def === F1) { beginSecondWind(def); return; }
  beginKO(att.id, def, false, opts && opts.blast);
}

function resolveCombat() {
  const pairs = [[F1, F2], [F2, F1]];
  // Evaluate both fighters' active attacks before applying anything. If both
  // connect on the same frame they trade damage evenly, instead of one fighter
  // (always F1) landing first and cancelling the other's hit.
  const hits = [];
  for (const [att, def] of pairs) {
    if (G.state !== 'fight' && G.state !== 'tutorial') return;
    if (att.state !== 'attack' || !att.move || att.move.projectile) continue;
    const m = att.getHit(def);
    if (!m) continue;
    hits.push({ att, def, m, blocked: (def.state === 'block' || def.state === 'blockstun') && def.grounded });
  }
  for (const h of hits) h.att.hitDone = true;
  for (const { att, def, m, blocked } of hits) {
    const dir = att.facing || 1;
    registerHit(att, def, m, dir, {
      blocked,
      x: def.x - dir * 0.15,
      y: def.y + (m.slashY || 1.15),
      slashY: m.slashY,
      callout: att.moveName === 'heavy' ? 'SHADOW BREAKER!' : '',
    });
  }
}

const BLAST_MOVE = { label: 'SHADOW BLAST', dmg: 13, kb: 4.4, hitstun: 0.30, blockstun: 0.16, guardDmg: 34, lift: 3.2, knockdown: true, meter: 0, hitstop: 0.05, heavyFx: true };
const BLAST_BLOCKED = { label: 'SHADOW BLAST', dmg: 13, kb: 4.0, hitstun: 0.20, blockstun: 0.16, guardDmg: 34, lift: 0, knockdown: false, meter: 0, hitstop: 0.04, heavyFx: true };

function updateProjectiles(dt) {
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    const alive = p.update(dt, fx);
    if (!alive || p.dead) { p.dispose(); projectiles.splice(i, 1); continue; }

    // projectile vs projectile clash
    let clashed = false;
    for (let j = i - 1; j >= 0; j--) {
      const o = projectiles[j];
      if (o.owner === p.owner) continue;
      if (Math.abs(o.x - p.x) < 0.85 && Math.abs(o.y - p.y) < 0.95) {
        const mx = (o.x + p.x) / 2, my = (o.y + p.y) / 2;
        fx.spawnBurst(mx, my, 0xffffff, 18, 1.35);
        fx.spawnBurst(mx, my, p.color.getHex(), 14, 1.05);
        audio.fireballClash();
        G.shake = Math.max(G.shake, 0.32);
        o.dispose(); projectiles.splice(j, 1); i--;
        p.dispose(); projectiles.splice(i, 1);
        clashed = true; break;
      }
    }
    if (clashed) continue;

    // projectile vs fighter
    const target = p.owner === F1 ? F2 : F1;
    if (!target || !target.group.visible) continue;
    if (target.invuln > 0 || ['ko', 'knockdown', 'getup'].includes(target.state)) continue;
    if (Math.abs(p.x - target.x) > 0.62) continue;
    if (p.y < target.y + 0.45) continue; // cleanly jumped over
    const dir = p.vx >= 0 ? 1 : -1;
    const blocked = (target.state === 'block' || target.state === 'blockstun') && target.grounded;
    const hx = target.x - dir * 0.05, hy = target.y + 1.12;
    p.dispose(); projectiles.splice(i, 1);
    registerHit(p.owner, target, blocked ? BLAST_BLOCKED : BLAST_MOVE, dir, {
      blocked, x: hx, y: hy, blast: true, callout: blocked ? '' : 'SHADOW BLAST!',
    });
  }
}

function separateBodies() {
  if (!F1 || !F2) return;
  if (F1.state === 'ko' || F2.state === 'ko') return;
  const min = 0.74;
  const dx = F2.x - F1.x;
  if (Math.abs(dx) >= min) return;
  const sign = dx > 0.0001 ? 1 : (dx < -0.0001 ? -1 : (F1.x <= 0 ? 1 : -1));
  const overlap = min - Math.abs(dx);
  F1.x -= sign * overlap * 0.5; F2.x += sign * overlap * 0.5;
  if (F1.x < -ARENA_HALF) { F2.x += (-ARENA_HALF - F1.x); F1.x = -ARENA_HALF; }
  if (F2.x > ARENA_HALF) { F1.x -= (F2.x - ARENA_HALF); F2.x = ARENA_HALF; }
  if (F2.x < -ARENA_HALF) { F2.x = -ARENA_HALF; }
  if (F1.x > ARENA_HALF) { F1.x = ARENA_HALF; }
  F1.group.position.x = F1.x; F2.group.position.x = F2.x;
}

// ---------------------------------------------------------------------
// fight / KO / match end
// ---------------------------------------------------------------------
function triggerTimeUp() {
  if (G.state !== 'fight') return;
  let winner = 0;
  if (F1.health > F2.health + 0.01) winner = 1;
  else if (F2.health > F1.health + 0.01) winner = 2;
  beginKO(winner, winner === 1 ? F2 : winner === 2 ? F1 : null, true, false);
}

// Single player: KAZE falling never ends the duel. He gets back up at full
// health while RONIN-9 keeps all the damage it has taken.
function beginSecondWind(loser) {
  if (G.state !== 'fight' || G.mode !== 'single') return;
  G.state = 'ko';
  G.ko = { t: 0, winner: 0, loser: 1, timedOut: false, revive: true, awarded: false, phase: 0 };
  G.hitstop = 0; G.slowTimer = 1.15; G.timeScale = 0.3;
  audio.stopBattle(); audio.ko();
  fx.spawnKO(loser.x, Math.max(0.85, loser.y + 0.95), loser.fxColor, false);
  G.shake = Math.max(G.shake, 0.6); G.zoom = Math.max(G.zoom, 0.7);
  flashHit();
  showBanner('KAZE IS DOWN', 'SECOND WIND', 'THE DUEL IS NOT OVER YET', 'ko', 1.1);
  rumble(1, 150);
  input.clearQueues();
}

function beginKO(winnerId, loser, timedOut, fromBlast) {
  if (G.state !== 'fight') return;
  if (G.mode === 'single' && loser === F1 && !timedOut) { beginSecondWind(loser); return; }
  G.state = 'ko';
  G.ko = { t: 0, winner: winnerId, loser: loser ? loser.id : 0, timedOut: !!timedOut, awarded: false, phase: 0 };
  G.hitstop = 0; G.slowTimer = timedOut ? 0 : 1.05; G.timeScale = timedOut ? 1 : 0.3;
  audio.stopBattle();
  if (!timedOut && loser) {
    audio.ko();
    fx.spawnKO(loser.x, Math.max(0.85, loser.y + 0.95), loser.fxColor, true);
    G.shake = Math.max(G.shake, 0.65);
    flashHit();
    showBanner('', 'K.O.', fromBlast ? 'SHADOW BLAST FINISH' : '', 'ko', 1.0);
    rumble(loser.id, 150);
  } else {
    audio.gong();
    showBanner(`ROUND ${G.round}`, winnerId ? 'TIME UP' : 'DRAW', winnerId ? 'The clock decides it' : 'Scores are level', '', 1.0);
  }
  input.clearQueues();
}

function stepKO(realDt, gdt, inputs) {
  const ko = G.ko;
  if (!ko) return;
  ko.t += realDt;
  if (gdt > 0) {
    F1.handleInput(NEUTRAL_INPUT, F2, ctx);
    F2.handleInput(NEUTRAL_INPUT, F1, ctx);
    F1.update(gdt, F2, ctx);
    F2.update(gdt, F1, ctx);
    updateProjectiles(gdt);
    F1.animate(gdt, F2, ctx);
    F2.animate(gdt, F1, ctx);
  }
  if (ko.revive) {
    // single-player second wind: KAZE rises again, RONIN-9's damage stays
    if (ko.t >= 1.25) {
      const f = F1;
      const rx = clamp(f.x, -ARENA_HALF + 0.55, ARENA_HALF - 0.55);
      f.revive(rx, F2.x >= rx ? 1 : -1, 1);
      G.revives++;
      clearProjectiles();
      G.ko = null; G.state = 'fight';
      G.slowTimer = 0; G.timeScale = 1; G.hitstop = 0.08; G.shake = 0.25;
      robotAI.reset(); input.clearQueues();
      fx.spawnBurst(f.x, f.y + 1.2, f.fxColor, 22, 1.3);
      fx.spawnBurst(f.x, f.y + 1.3, 0xffe0a0, 14, 0.9);
      audio.startBattle(); audio.success();
      const extra = G.revives === 1 ? 'SECOND WIND' : `SECOND WIND ×${G.revives}`;
      showBanner(extra, 'KAZE RISES', 'FULL HEALTH RESTORED · RONIN-9 KEEPS ITS DAMAGE', 'win', 1.45);
      callout('SECOND WIND!', 1.1);
    }
    return;
  }
  if (!ko.awarded && ko.t >= 1.05) {
    ko.awarded = true;
    if (ko.winner) {
      G.wins[ko.winner - 1]++;
      updatePips();
      const wf = ko.winner === 1 ? F1 : F2;
      let cls = ko.winner === 1 ? 'win' : 'lose';
      let small = ko.timedOut ? `TIME UP · ROUND ${G.round}` : `ROUND ${G.round}`;
      if (G.mode === 'single') small = ko.timedOut ? 'TIME UP' : 'RONIN-9 ELIMINATED';
      showBanner(small, `${wf.name} WINS`, `${F1.name} ${G.wins[0]} — ${G.wins[1]} ${F2.name}`, cls, 1.85);
      audio.success();
    } else {
      showBanner('EVENLY MATCHED', 'DRAW', 'The round will be replayed', '', 1.2);
      audio.back();
    }
  }
  if (ko.t >= (ko.winner ? 2.95 : 2.3)) {
    const needed = G.mode === 'single' ? 1 : ROUNDS_TO_WIN;
    if (ko.winner && G.wins[ko.winner - 1] >= needed) endMatch(ko.winner);
    else startRound(ko.winner ? G.round + 1 : G.round);
  }
}

function endMatch(winnerId) {
  G.state = 'matchEnd';
  G.matchWinner = winnerId;
  G.me = { t: 0, winner: winnerId, training: false };
  G.slowTimer = 0; G.timeScale = 1; G.hitstop = 0; G.zoom = 0;
  audio.stopBattle();
  input.clearQueues();
  let small = 'MATCH COMPLETE', big, sub, cls = '';
  const wf = winnerId === 1 ? F1 : F2;
  if (G.mode === 'single') {
    if (winnerId === 1) {
      const survived = G.revives > 0 ? ` after ${G.revives} second wind${G.revives > 1 ? 's' : ''}` : ' without falling';
      big = 'VICTORY'; cls = 'win'; sub = `KAZE eliminated RONIN-9${survived} · ${fmtClock(G.matchTime)}`;
      audio.success();
    } else {
      big = 'VICTORY'; cls = 'win'; sub = `KAZE defeated RONIN-9 · ${fmtClock(G.matchTime)}`;
      audio.success();
    }
  } else {
    small = 'LOCAL VERSUS';
    big = `${wf.name} WINS`; cls = winnerId === 1 ? 'win' : 'lose';
    sub = `${F1.name} ${G.wins[0]} — ${G.wins[1]} ${F2.name}`;
    audio.success();
  }
  showBanner(small, big, sub, cls, 1.6);
}

function showResults() {
  let tag, title, sub, stats, rematchLabel = 'REMATCH', lose = false;
  const st = G.stats;
  if (G.mode === 'training') {
    // Training never ends on its own — this screen is only reachable via debug hooks.
    const tut = G.tut, doneCount = tut.completed ? TUT_STEPS.length : tut.step;
    tag = 'TRAINING REPORT';
    title = tut.completed ? 'ALL CONTROLS MASTERED' : 'FREE TRAINING';
    sub = 'Training is endless — keep practising as long as you like.';
    stats = [['STEPS CLEARED', `${doneCount}/${TUT_STEPS.length}`], ['BEST COMBO', `${st.combo[1]}`], ['HITS LANDED', `${st.hits[1]}`]];
    rematchLabel = 'TRAIN AGAIN';
  } else if (G.mode === 'single') {
    const survived = G.revives > 0 ? ` after ${G.revives} second wind${G.revives > 1 ? 's' : ''}` : ' without falling';
    tag = 'MATCH COMPLETE · ' + DIFF[G.difficulty].label;
    title = 'VICTORY';
    sub = `KAZE eliminated RONIN-9${survived}. The arena is yours.`;
    stats = [['FIGHT TIME', fmtClock(G.matchTime)], ['BEST COMBO', `${st.combo[1]}`], ['DAMAGE DEALT', `${Math.round(st.dmg[1])}`]];
  } else {
    const wf = G.matchWinner === 1 ? F1 : F2;
    tag = 'LOCAL VERSUS · COMPLETE';
    title = `${wf.name} WINS`;
    sub = `${F1.name} ${G.wins[0]} — ${G.wins[1]} ${F2.name}. Run it back?`;
    stats = [['ROUNDS', `${G.wins[0]} – ${G.wins[1]}`], ['P1 DAMAGE', `${Math.round(st.dmg[1])}`], ['P2 DAMAGE', `${Math.round(st.dmg[2])}`]];
  }
  el.resultTag.textContent = tag;
  el.resultTitle.textContent = title;
  el.resultTitle.classList.toggle('lose', lose);
  el.resultSub.textContent = sub;
  el.resultStats.innerHTML = stats.map(([label, val]) => `<div><b>${val}</b><span>${label}</span></div>`).join('');
  el.btnRematch.querySelector('span').textContent = rematchLabel;
  el.results.classList.remove('hidden');
}

function idleStep(gdt) {
  if (gdt <= 0) return;
  F1.handleInput(NEUTRAL_INPUT, F2, ctx);
  F2.handleInput(NEUTRAL_INPUT, F1, ctx);
  F1.update(gdt, F2, ctx);
  F2.update(gdt, F1, ctx);
  updateProjectiles(gdt);
  F1.animate(gdt, F2, ctx);
  F2.animate(gdt, F1, ctx);
}

function stepMatchEnd(realDt, gdt) {
  G.me.t += realDt;
  idleStep(gdt);
  if (G.me.t >= 1.55) {
    hideBanner();
    showResults();
    G.state = 'results';
  }
}

function stepResults(realDt) {
  idleStep(realDt);
}

function stepFight(realDt, gdt, inputs) {
  const freeTraining = G.mode === 'training';
  if (gdt > 0) {
    F1.handleInput(inputs[1], F2, ctx);
    let p2in;
    if (G.mode === 'multi') p2in = inputs[2];
    else p2in = robotAI.update(gdt, F2, F1, ctx);
    F2.handleInput(p2in, F1, ctx);
    F1.update(gdt, F2, ctx);
    F2.update(gdt, F1, ctx);
    if (G.state === 'fight') resolveCombat();
    if (G.state === 'fight') updateProjectiles(gdt);
    if (G.state === 'fight') separateBodies();
    F1.animate(gdt, F2, ctx);
    F2.animate(gdt, F1, ctx);
    // Endless training: after a short breather the sparring partner (and KAZE) recover,
    // so practice can continue forever without ever leaving the dojo.
    if (freeTraining && G.state === 'fight') {
      if (G.real - G.trainLastHit > 1.35) {
        F2.health = Math.min(F2.maxHealth, F2.health + 85 * gdt);
        F1.health = Math.min(F1.maxHealth, F1.health + 45 * gdt);
        F1.meter = Math.min(100, F1.meter + 5 * gdt);
        F1.guard = Math.min(100, F1.guard + 30 * gdt);
      }
      if (F2.health < 1) F2.health = 1;
    }
  }
  if (G.state !== 'fight') return;
  if (freeTraining) return; // no clock, no time-up, no results — leave with Esc / pause
  G.matchTime += realDt;
  G.roundTime -= realDt;
  if (G.roundTime <= 0) {
    if (G.mode === 'single') {
      // RONIN-9 is still standing, so the duel goes on: add a minute of overtime
      // and keep every point of damage the android has already taken.
      G.roundTime = OVERTIME_STEP;
      G.overtime++;
      audio.gong();
      showBanner(`OVERTIME ${G.overtime}`, 'EXTRA TIME', 'RONIN-9 STILL STANDS · +1:00 TO FINISH THE FIGHT', '', 1.65);
      callout('OVERTIME!', 1.2);
    } else {
      G.roundTime = 0;
      triggerTimeUp();
    }
  }
}

function stepMenu(realDt, inputs) {
  setActiveF2(ROBOT);
  F1.handleInput(NEUTRAL_INPUT, F2, ctx);
  F2.handleInput(NEUTRAL_INPUT, F1, ctx);
  F1.update(realDt, F2, ctx);
  F2.update(realDt, F1, ctx);
  F1.animate(realDt, F2, ctx);
  F2.animate(realDt, F1, ctx);
  const k = 1 - Math.exp(-5 * realDt);
  for (const [f, home] of [[F1, -1.18], [ROBOT, 1.18]]) {
    if (Math.abs(f.x - home) > 0.002) { f.x += (home - f.x) * k; f.group.position.x = f.x; }
  }
}

// ---------------------------------------------------------------------
// HUD, combos, camera
// ---------------------------------------------------------------------
function tickCombos(realDt) {
  for (const id of [1, 2]) {
    const c = G.combo[id];
    if (c.timer > 0) {
      c.timer -= realDt;
      if (c.timer <= 0) { c.hits = 0; c.dmg = 0; }
    }
    const node = el.combo[id];
    const show = c.hits > 0 && c.timer > 0 && ['fight', 'tutorial', 'ko'].includes(G.state) && !G.paused;
    if (show) {
      const key = c.hits + '|' + Math.round(c.dmg);
      if (hudCache['combo' + id] !== key) {
        hudCache['combo' + id] = key;
        node.querySelector('.combo-num').textContent = c.hits;
        node.querySelector('.combo-word').textContent = c.hits > 1 ? 'HITS' : 'HIT';
        node.querySelector('.combo-dmg').textContent = Math.round(c.dmg) + ' DMG';
      }
      if (!node.classList.contains('show')) { node.classList.remove('hidden'); node.classList.add('show'); }
    } else if (node.classList.contains('show')) {
      node.classList.remove('show');
      node.classList.add('hidden');
      hudCache['combo' + id] = '';
    }
  }
}

function updateHud() {
  for (const f of [F1, F2]) {
    if (!f) continue;
    const i = f.id;
    const hp = Math.round(clamp(f.health / Math.max(1, f.maxHealth), 0, 1) * 1000) / 1000;
    if (hudCache['hp' + i] !== hp) {
      hudCache['hp' + i] = hp;
      el.hp[i].style.transform = `scaleX(${hp})`;
      el.ghost[i].style.transform = `scaleX(${hp})`;
    }
    const low = f.health > 0 && f.health < f.maxHealth * 0.26;
    if (hudCache['low' + i] !== low) { hudCache['low' + i] = low; el.shells[i].classList.toggle('low', low); }
    const m = Math.round(clamp(f.meter, 0, 100) * 10) / 10;
    if (hudCache['m' + i] !== m) { hudCache['m' + i] = m; el.sf[i].style.width = m + '%'; }
    const full = m >= BLAST_COST;
    if (hudCache['full' + i] !== full) { hudCache['full' + i] = full; el.meters[i].classList.toggle('full', full); }
  }

  let timerText, lowTimer = false, label;
  if (G.state === 'tutorial' || (G.tut.active && G.state !== 'menu')) {
    const tv = Math.max(0, Math.ceil(G.tut.t));
    timerText = fmtClock(tv); lowTimer = tv <= 10 && !G.tut.done; label = G.tut.training ? 'TRAINING' : 'WARM-UP';
  } else if (G.mode === 'training' && G.state !== 'menu') {
    timerText = '∞'; lowTimer = false; label = 'FREE TRAINING';
  } else {
    const tv = Math.max(0, Math.ceil(G.roundTime));
    timerText = fmtClock(tv); lowTimer = tv <= 10 && G.state === 'fight';
    if (G.mode === 'single') label = G.overtime > 0 ? 'OVERTIME' : 'FINAL DUEL';
    else label = G.round >= 3 ? 'FINAL ROUND' : `ROUND ${G.round}`;
  }
  setText(el.timer, timerText, 'timer');
  if (hudCache.lowTimer !== lowTimer) { hudCache.lowTimer = lowTimer; el.timer.classList.toggle('low', lowTimer); }
  setText(el.roundLabel, label, 'roundLabel');
}

function tickTimers() {
  if (bannerUntil && G.real >= bannerUntil) {
    bannerUntil = 0;
    el.banner.classList.remove('show');
    el.banner.classList.add('hidden');
  }
  if (calloutUntil && G.real >= calloutUntil) {
    calloutUntil = 0;
    el.callout.classList.remove('show');
  }
}

function updateCamera(realDt) {
  const t = G.real;
  if (!F1 || !F2) return;
  const mid = (F1.x + F2.x) / 2, sep = Math.abs(F1.x - F2.x);
  let px, py, pz, lx, ly, lz, k = 3;
  switch (G.state) {
    case 'menu': {
      const a = Math.sin(t * 0.085) * 0.3;
      px = Math.sin(a) * 9.9; py = 1.82 + Math.sin(t * 0.13) * 0.1; pz = Math.cos(a) * 9.9;
      lx = 0; ly = 1.32; lz = 0; k = 1.9; break;
    }
    case 'tutorial': {
      px = mid * 0.8; py = 1.74; pz = clamp(6.8 + sep * 0.4, 7.0, 10.2);
      lx = mid * 0.86; ly = 1.16; lz = 0; k = 2.8; break;
    }
    case 'roundIntro': {
      const p = clamp(G.intro.t / 0.92, 0, 1), e = easeOut(p);
      px = lerp(mid + 5.6, mid * 0.9, e); py = lerp(1.0, 1.8, e); pz = lerp(4.9, clamp(6.7 + sep * 0.46, 7.0, 10.8), e);
      lx = lerp(mid, mid * 0.9, e); ly = lerp(1.16, 1.16, e); lz = 0; k = 3.6; break;
    }
    case 'ko': case 'matchEnd': {
      let fx0 = mid * 0.9, fz = 6.4, fy = 1.45, lyy = 1.0;
      if (G.ko && G.ko.loser) {
        const lf = G.ko.loser === 1 ? F1 : F2;
        fx0 = clamp(lf.x * 0.8, -3.4, 3.4); fz = 6.1; lyy = 0.96;
      }
      px = fx0; py = fy; pz = fz; lx = fx0; ly = lyy; lz = 0; k = G.state === 'ko' ? 2.8 : 2.0; break;
    }
    case 'results': {
      const a = Math.sin(t * 0.16) * 0.42;
      px = mid * 0.5 + Math.sin(a) * 8.8; py = 1.85; pz = Math.cos(a) * 8.8;
      lx = mid * 0.5; ly = 1.18; lz = 0; k = 1.7; break;
    }
    case 'loading': {
      px = 0; py = 1.9; pz = 10.2; lx = 0; ly = 1.35; lz = 0; k = 2;
      px = lerp(px, camPos.x, 1); py = lerp(py, camPos.y, 1); pz = lerp(pz, camPos.z, 1);
      lx = lerp(lx, camLook.x, 1); ly = lerp(ly, camLook.y, 1); lz = lerp(lz, camLook.z, 1);
      break;
    }
    default: { // fight — closer framing so the modelled detail carries the scene
      px = mid * 0.9; py = 1.8; pz = clamp(6.7 + sep * 0.46, 7.0, 10.8);
      lx = mid * 0.9; ly = 1.16; lz = 0; k = 3.0;
    }
  }
  const a = 1 - Math.exp(-k * realDt);
  camPos.x += (px - camPos.x) * a; camPos.y += (py - camPos.y) * a; camPos.z += (pz - camPos.z) * a;
  camLook.x += (lx - camLook.x) * a; camLook.y += (ly - camLook.y) * a; camLook.z += (lz - camLook.z) * a;

  G.shake *= Math.exp(-6.2 * realDt);
  if (G.shake < 0.002) G.shake = 0;
  G.zoom *= Math.exp(-5.5 * realDt);
  if (G.zoom < 0.002) G.zoom = 0;
  let sx = 0, sy = 0, sz = 0;
  if (G.shake > 0) {
    const s = G.shake * 0.62;
    sx = (Math.random() * 2 - 1) * s; sy = (Math.random() * 2 - 1) * s; sz = (Math.random() * 2 - 1) * s * 0.5;
  }
  arena.camera.position.set(
    camPos.x + sx + Math.sin(t * 0.7) * 0.025,
    camPos.y + sy + Math.sin(t * 1.1) * 0.018,
    camPos.z + sz - (G.state === 'menu' || G.state === 'loading' ? 0 : G.zoom),
  );
  _look.set(camLook.x + sx * 0.22, camLook.y + sy * 0.22, camLook.z);
  arena.camera.lookAt(_look);
}

function qualityTargetLevel() {
  if (qualityMode === 'auto') return arena && arena.weakGpu ? 2 : 0;
  return QUALITY_LEVEL[qualityMode] ?? 0;
}

function syncQualityButton() {
  if (!el.btnQuality) return;
  const tier = arena ? Math.max(0, Math.min(2, arena._perfLevel | 0)) : qualityTargetLevel();
  const auto = qualityMode === 'auto';
  const label = `GRAPHICS: ${auto ? 'AUTO · ' + QUALITY_LABEL[['full', 'reduced', 'light'][tier]] : QUALITY_LABEL[qualityMode]}`;
  if (el.btnQuality.textContent !== label) el.btnQuality.textContent = label;
  const title = `${QUALITY_NOTES[qualityMode]} Click to cycle Auto → Full → Reduced → Light (G).`;
  if (el.btnQuality.title !== title) el.btnQuality.title = title;
  el.btnQuality.setAttribute('aria-label', title);
}

function setQualityMode(mode, opts = {}) {
  if (!QUALITY_MODES.includes(mode)) mode = 'auto';
  qualityMode = mode;
  try {
    if (mode === 'auto') localStorage.removeItem('taddowclash.quality');
    else localStorage.setItem('taddowclash.quality', mode);
  } catch (e) { /* storage can be blocked on file:// or private mode */ }
  const level = qualityTargetLevel();
  if (arena) {
    G.__lockPerf = mode !== 'auto';
    perf.level = level; perf.good = 0; perf.warm = 0; perf.t = 0; perf.frames = 0;
    arena.setPerfLevel(level, true);
  }
  syncQualityButton();
  if (!opts.silent) {
    const tier = QUALITY_LABEL[['full', 'reduced', 'light'][level]];
    toast(mode === 'auto' ? `GRAPHICS: AUTO (${tier})` : QUALITY_NOTES[mode], 3200);
  }
}

function cycleQualityMode() {
  const i = QUALITY_MODES.indexOf(qualityMode);
  setQualityMode(QUALITY_MODES[(i + 1) % QUALITY_MODES.length]);
  try { if (audio && audio.click) audio.click(); } catch (e) { /* ignore */ }
}

function trackPerf(realDt, tick = true) {
  if (G.__lockPerf || G.manual || !tick) return;
  const raw = perf.raw || realDt;
  if (raw > 0.3 || raw <= 0) return; // tab hidden or a long stall — ignore the sample
  perf.warm += raw;
  if (perf.warm < 1.0) return;
  perf.t += raw; perf.frames++;
  if (perf.t >= 0.9) {
    const fps = perf.frames / perf.t;
    perf.t = 0; perf.frames = 0; perf.fps = Math.round(fps);
    const stepTo = (lvl) => {
      perf.level = lvl; arena.setPerfLevel(lvl); perf.warm = 0.35; perf.good = 0; syncQualityButton();
    };
    // weak-GPU path: tune the render resolution toward a steady frame rate instead of
    // sitting at a fixed blurry scale (climbs when there is headroom, backs off under load)
    if (perf.level === 2) {
      const cur = arena._l2Scale || 0.58;
      if (fps < 27 && cur > 0.43) { arena.setL2Sharpness(cur - 0.05); perf.good = 0; }
      else if (fps > 42 && cur < 0.82) {
        perf.good = (perf.good || 0) + 1;
        if (perf.good >= 3) { arena.setL2Sharpness(cur + 0.04); perf.good = 0; }
      } else if (fps > 57 && cur >= 0.82) {
        perf.good = (perf.good || 0) + 1;
        if (perf.good >= 4) stepTo(1);
      } else perf.good = 0;
      return;
    }
    if (fps < 16 && perf.level < 2) stepTo(2);
    else if (fps < 29 && perf.level < 2) stepTo(perf.level + 1);
    else if (fps < 45 && perf.level < 1) stepTo(1);
    else if (fps > 57 && perf.level > 0) {
      perf.good = (perf.good || 0) + 1;
      if (perf.good >= 4) stepTo(perf.level - 1);
    } else perf.good = 0;
  }
}

// ---------------------------------------------------------------------
// game flow: start / menu / pause
// ---------------------------------------------------------------------
function setActiveF2(which) {
  F2 = which;
  F1.setVisible(true);
  ROBOT.setVisible(which === ROBOT);
  ONI.setVisible(which === ONI);
}

function applyModeLabels() {
  if (!F1 || !F2) return;
  el.name1.textContent = F1.name || 'KAZE';
  el.name2.textContent = F2.name || (G.mode === 'multi' ? 'ONI' : 'RONIN-9');
  if (G.mode === 'multi') {
    el.sub1.textContent = 'PLAYER 1'; el.sub2.textContent = 'PLAYER 2';
    el.port2.textContent = '鬼'; el.port2b.textContent = '鬼';
  } else if (G.mode === 'training') {
    el.sub1.textContent = 'TRAINEE'; el.sub2.textContent = 'SPARRING PARTNER';
    el.port2.textContent = '機'; el.port2b.textContent = '機';
  } else {
    el.sub1.textContent = 'PLAYER 1'; el.sub2.textContent = 'CPU · ' + DIFF[G.difficulty].label;
    el.port2.textContent = '機'; el.port2b.textContent = '機';
  }
}

function hideModals() {
  el.results.classList.add('hidden');
  el.pause.classList.add('hidden');
  el.howto.classList.add('hidden');
  G.howtoOpen = false; G.howtoFromPause = false;
}

function startGame(mode, opts = {}) {
  soundInit(); audio.confirm();
  G.paused = false;
  hideModals();
  el.menu.classList.add('hidden'); el.menu.classList.remove('menu-out');
  document.body.classList.add('cinema');
  el.fightHud.classList.remove('hidden');
  el.fightHud.classList.toggle('solo', mode === 'single');
  el.fightHud.classList.toggle('training', mode === 'training');
  clearProjectiles(); fx.clear(); hideBanner();
  G.mode = mode; G.round = 1; G.wins = [0, 0]; G.matchWinner = 0;
  G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1; G.shake = 0; G.zoom = 0;
  G.revives = 0; G.overtime = 0; G.matchTime = 0; G.trainLastHit = -99;
  G.ko = null; G.me = { t: 0, winner: 0, training: false };
  G.tut.active = false; G.tut.finishing = false; G.tut.done = false; G.tut.completed = false;
  resetStats(); resetCombo(); updatePips();
  // reset HUD caches so the new match paints cleanly
  hudCache.hp1 = hudCache.hp2 = hudCache.lowTimer = hudCache.tutTime = hudCache.tutUrgent = hudCache.tutBar = undefined;
  robotAI.setDifficulty(G.difficulty);
  robotAI.setPassive(false);
  if (mode === 'multi') { setActiveF2(ONI); ONI.name = 'ONI'; F2.name = 'ONI'; }
  else { setActiveF2(ROBOT); ROBOT.name = 'RONIN-9'; F2.name = 'RONIN-9'; }
  F1.name = 'KAZE';
  applyModeLabels();
  input.clearQueues();
  perf.warm = 0; perf.t = 0; perf.frames = 0;
  if (mode === 'multi') startRound(1);
  else if (mode === 'single' && opts.skipTutorial) { robotAI.reset(); startRound(1); }
  else if (mode === 'training' && opts.skipTutorial) startFreeTraining(true);
  else startTutorial(mode === 'training');
}

function showMenu() {
  G.state = 'menu'; G.paused = false;
  G.tut.active = false; G.tut.finishing = false; G.tut.done = false;
  hideModals();
  clearProjectiles(); fx.clear(); resetCombo(); hideBanner();
  audio.stopBattle();
  try { if (audio.ctx && audio.ctx.state === 'suspended') audio.resume(); } catch (e) { /* ignore */ }
  el.fightHud.classList.add('hidden');
  el.tutorialCard.classList.add('hidden');
  document.body.classList.remove('cinema');
  el.menu.classList.remove('hidden', 'menu-out');
  setActiveF2(ROBOT);
  F1.name = 'KAZE'; ROBOT.name = 'RONIN-9';
  F1.resetRound(-1.18, 1, 0);
  ROBOT.resetRound(1.18, -1, 0);
  F1.queued = null; ROBOT.queued = null;
  G.hitstop = 0; G.slowTimer = 0; G.timeScale = 1; G.shake = 0; G.zoom = 0;
  input.clearQueues();
  updatePadStatus();
  refreshInfo();
}

function togglePause(force) {
  const canPause = ['tutorial', 'roundIntro', 'fight', 'ko'];
  const want = force === undefined ? !G.paused : !!force;
  if (want === G.paused) return;
  if (want) {
    if (!canPause.includes(G.state)) return;
    G.paused = true;
    // context-aware pause copy (training = endless, single = one duel, multi = match)
    if (G.mode === 'training' && G.state === 'fight') {
      el.pauseTag.textContent = 'FREE TRAINING PAUSED';
      el.pauseTitle.textContent = 'Endless drill on hold.';
      el.btnRestart.textContent = 'RESTART DRILL';
    } else if (G.mode === 'single' && G.state === 'fight') {
      el.pauseTag.textContent = 'DUEL PAUSED';
      el.pauseTitle.textContent = 'The arena waits.';
      el.btnRestart.textContent = 'RESTART DUEL';
    } else {
      el.pauseTag.textContent = 'MATCH PAUSED';
      el.pauseTitle.textContent = 'Take a breath.';
      el.btnRestart.textContent = 'RESTART MATCH';
    }
    el.pause.classList.remove('hidden');
    audio.stopBattle();
    try {
      if (audio.ctx && audio.ctx.state === 'running') { const pr = audio.ctx.suspend(); if (pr && pr.catch) pr.catch(() => {}); }
    } catch (e) { /* ignore */ }
    input.clearQueues();
  } else {
    G.paused = false;
    hideModals();
    try { if (audio.ctx && audio.ctx.state === 'suspended') audio.resume(); } catch (e) { /* ignore */ }
    if (['tutorial', 'roundIntro', 'fight'].includes(G.state)) audio.startBattle();
    last = performance.now();
    input.clearQueues();
  }
}

function startChosen(mode) {
  if (G.state !== 'menu') return;
  selectedMode = mode;
  startGame(mode);
}

function startRematch() {
  const mode = G.mode || 'single';
  startGame(mode, { skipTutorial: mode === 'single' });
}

function restartFromPause() {
  const mode = G.mode || 'single';
  const freeTraining = mode === 'training' && G.state === 'fight';
  G.paused = false;
  hideModals();
  try { if (audio.ctx && audio.ctx.state === 'suspended') audio.resume(); } catch (e) { /* ignore */ }
  last = performance.now();
  // Single duels restart straight into the fight; free training restarts as endless
  // practice; a paused guided drill starts the 30-second lesson again.
  startGame(mode, { skipTutorial: mode === 'single' || freeTraining });
}

function quitToMenu() {
  G.paused = false;
  hideModals();
  showMenu();
}

// ---------------------------------------------------------------------
// Start / Back buttons on PC controllers and phone pads
// ---------------------------------------------------------------------
function handleSystemButtons(inputs) {
  const start = !!(inputs[1].start || inputs[2].start);
  const back = !!(inputs[1].back || inputs[2].back);
  if (!start && !back) return;
  if (G.howtoOpen) { closeHowto(); return; }
  if (G.state === 'menu') {
    if (start) { soundInit(); audio.confirm(); startChosen(selectedMode); }
    return;
  }
  if (G.paused) { togglePause(false); return; }
  if (G.state === 'results') {
    if (start) { soundInit(); audio.confirm(); startRematch(); }
    else if (back) { audio.back(); showMenu(); }
    return;
  }
  if (['tutorial', 'roundIntro', 'fight', 'ko'].includes(G.state)) togglePause(true);
}

// ---------------------------------------------------------------------
// keyboard shortcuts (menus, pause, results)
// ---------------------------------------------------------------------
function onKey(code) {
  soundInit();
  if (G.howtoOpen) {
    if (code === 'Escape' || code === 'Enter' || code === 'NumpadEnter') closeHowto();
    return;
  }
  if (G.state === 'menu') {
    if (code === 'Digit1') selectMode('single');
    else if (code === 'Digit2') selectMode('multi');
    else if (code === 'Digit3') selectMode('training');
    else if (code === 'Digit4') openHowto(false);
    else if (code === 'ArrowDown') cycleMode(1);
    else if (code === 'ArrowUp') cycleMode(-1);
    else if (code === 'Enter' || code === 'NumpadEnter') { audio.confirm(); startChosen(selectedMode); }
    else if (code === 'KeyM') toggleSound();
    else if (code === 'KeyG') cycleQualityMode();
    return;
  }
  if (G.paused) {
    if (code === 'Escape' || code === 'KeyP' || code === 'Enter' || code === 'NumpadEnter') togglePause(false);
    return;
  }
  if (G.state === 'results') {
    if (code === 'Enter' || code === 'NumpadEnter') { audio.confirm(); startRematch(); }
    else if (code === 'Escape') { audio.back(); showMenu(); }
    return;
  }
  if (['tutorial', 'roundIntro', 'fight', 'ko', 'matchEnd'].includes(G.state)) {
    if (code === 'Escape' || code === 'KeyP') togglePause(true);
  }
}

// ---------------------------------------------------------------------
// DOM wiring
// ---------------------------------------------------------------------
function wireUi() {
  document.querySelectorAll('.mode-btn').forEach((btn) => btn.addEventListener('click', () => {
    soundInit();
    if (btn.dataset.mode === 'howto') openHowto(false); else selectMode(btn.dataset.mode);
  }));
  document.querySelectorAll('#diffChips button').forEach((b) => b.addEventListener('click', () => setDifficulty(b.dataset.diff)));
  el.startSingle.addEventListener('click', () => { soundInit(); startChosen('single'); });
  el.startMulti.addEventListener('click', () => { soundInit(); startChosen('multi'); });
  el.startTraining.addEventListener('click', () => { soundInit(); startChosen('training'); });
  el.btnQuality.addEventListener('click', () => { soundInit(); cycleQualityMode(); });
  el.btnSound.addEventListener('click', toggleSound);
  el.btnFull.addEventListener('click', () => { soundInit(); audio.click(); toggleFullscreen(); });
  el.btnResume.addEventListener('click', () => { try { audio.click(); } catch (e) { /* ignore */ } togglePause(false); });
  el.btnRestart.addEventListener('click', () => { soundInit(); audio.click(); restartFromPause(); });
  el.btnPauseHelp.addEventListener('click', () => openHowto(true));
  el.btnQuit.addEventListener('click', () => { try { audio.back(); } catch (e) { /* ignore */ } quitToMenu(); });
  el.btnRematch.addEventListener('click', () => { soundInit(); audio.confirm(); startRematch(); });
  el.btnResultsMenu.addEventListener('click', () => { try { audio.back(); } catch (e) { /* ignore */ } showMenu(); });
  el.btnHowClose.addEventListener('click', closeHowto);
  el.btnHowDone.addEventListener('click', closeHowto);
  el.btnPause.addEventListener('click', () => togglePause(true));
  document.addEventListener('fullscreenchange', () => {
    el.btnFull.textContent = document.fullscreenElement ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
  });
  const unlock = () => {
    soundInit();
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);
}

// ---------------------------------------------------------------------
// fighter context (audio, fx, arena, tutorial hooks)
// ---------------------------------------------------------------------
const ctx = {
  get audio() { return audio; },
  get fx() { return fx; },
  get arena() { return arena; },
  time: 0,
  get projectiles() { return projectiles; },
  spawnProjectile,
  onAttackStart(f, name) { if (G.state === 'tutorial' && f === F1) tutAction('attack', name); },
  onDashStart(f) { if (G.state === 'tutorial' && f === F1) tutAction('dash'); },
  onJumpStart(f) { if (G.state === 'tutorial' && f === F1) tutAction('jump'); },
  onWallBounce(f, speed) {
    G.shake = Math.max(G.shake, Math.min(0.32, 0.08 + speed * 0.026));
    if (fx) fx.spawnBurst(f.x, Math.max(0.45, f.y + 0.55), 0xc8d2e6, 6, 0.55);
  },
};

// ---------------------------------------------------------------------
// main loop
// ---------------------------------------------------------------------
function update(realDt, draw = true) {
  const inputs = input.buildInputs();
  handleSystemButtons(inputs);
  let gdt = 0;
  if (!G.paused && G.state !== 'loading') {
    G.real += realDt;
    if (G.hitstop > 0) {
      G.hitstop = Math.max(0, G.hitstop - realDt);
      gdt = 0;
    } else {
      if (G.slowTimer > 0) {
        G.slowTimer -= realDt;
        if (G.slowTimer <= 0) { G.slowTimer = 0; G.timeScale = 1; }
      }
      gdt = realDt * G.timeScale;
      ctx.time += gdt;
    }
    switch (G.state) {
      case 'menu': stepMenu(realDt, inputs); break;
      case 'tutorial': stepTutorial(realDt, gdt, inputs); break;
      case 'roundIntro': stepRoundIntro(realDt, gdt, inputs); break;
      case 'fight': stepFight(realDt, gdt, inputs); break;
      case 'ko': stepKO(realDt, gdt, inputs); break;
      case 'matchEnd': stepMatchEnd(realDt, gdt); break;
      case 'results': stepResults(realDt); break;
      default: break;
    }
    fx.update(gdt);
  }
  tickCombos(realDt);
  updateTutorialUi();
  updateHud();
  tickTimers();
  updateCamera(realDt);
  trackPerf(realDt, draw);
  if (draw) {
    arena.update(G.paused || G.state === 'loading' ? 0 : (gdt || realDt * 0.35));
    arena.render();
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const prev = last; last = now;
  let raw = (now - prev) / 1000;
  if (!isFinite(raw) || raw <= 0) raw = 1 / 60;
  if (!arena || G.manual) return;
  perf.raw = raw;
  // Slow frames are split into simulation sub-steps (<= 50 ms each) so hits and
  // timers stay accurate, while the game keeps real-time pace down to 10 fps.
  const dt = Math.min(raw, 0.1);
  const n = dt > 0.05 ? Math.ceil(dt / 0.05) : 1;
  for (let i = 0; i < n; i++) update(dt / n, i === n - 1);
}

// ---------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------
async function init() {
  const canvas = $('stage3d');
  cacheEls();
  // let the loading screen paint before the heavy build
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));

  const bootT0 = performance.now();
  const boot = [];
  const mark = (n) => { boot.push([n, Math.round(performance.now() - bootT0)]); };
  arena = new Arena(canvas);
  mark('arena');
  fx = new FX(arena.scene, arena.tex);
  audio = new AudioEngine();
  try { if (localStorage.getItem('taddowclash.muted') === '1') audio.setMuted(true); } catch (e) { /* ignore */ }
  syncSoundBtn();

  const mk = (kind) => createFighterModel(kind, arena.tex);
  const modelKaze = mk('kaze'), modelOni = mk('oni'), modelRobot = mk('robot');
  mark('models');
  F1 = new Fighter({ id: 1, name: 'KAZE', kind: 'kaze', x: -1.18, facing: 1, model: modelKaze, textures: arena.tex, scene: arena.scene, fxColor: 0xff6a45, shieldColor: 0xffc06a, tag: 'P1' });
  ROBOT = new Fighter({ id: 2, name: 'RONIN-9', kind: 'robot', x: 1.18, facing: -1, model: modelRobot, textures: arena.tex, scene: arena.scene, fxColor: 0xffa040, shieldColor: 0x7fd4ff, tag: 'P2' });
  ONI = new Fighter({ id: 2, name: 'ONI', kind: 'oni', x: 1.18, facing: -1, model: modelOni, textures: arena.tex, scene: arena.scene, fxColor: 0x4fb4ff, shieldColor: 0x8fd8ff, tag: 'P2' });
  F2 = ROBOT;
  arena._applyPerfMaterials(arena._perfLevel || 0);
  mark('fighters');
  robotAI = new RobotAI(G.difficulty);
  input = new InputManager();
  input.onKey = onKey;
  input.onStatus(onPhoneStatus);
  input.onFeed = () => updatePadStatus();
  // start at the saved/suggested quality tier and lock it if the player chose one
  try {
    const savedQ = localStorage.getItem('taddowclash.quality');
    if (QUALITY_MODES.includes(savedQ)) qualityMode = savedQ;
  } catch (e) { /* storage can be blocked */ }
  setQualityMode(qualityMode, { silent: true });

  setDots();
  applyModeLabels();
  wireUi();
  selectMode('single', { silent: true });
  setDifficulty(G.difficulty, true);

  const onResize = () => { try { arena.resize(); } catch (e) { /* ignore */ } };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', () => setTimeout(onResize, 120));
  document.addEventListener('visibilitychange', () => { last = performance.now(); });
  onResize();

  showMenu();
  G.real = 0;
  arena.update(0.016);
  mark('before-first-render');
  arena.render();
  mark('first-render');
  window.__bootTimes = boot;

  // fade out the loader
  el.loading.classList.add('out');
  setTimeout(() => el.loading.classList.add('hidden'), 800);

  // debug / automation hooks
  window.__game = {
    G, input, arena, audio, fx, robotAI, perf,
    get qualityMode() { return qualityMode; }, setQualityMode,
    get F1() { return F1; }, get F2() { return F2; }, get ROBOT() { return ROBOT; }, get ONI() { return ONI; },
    get projectiles() { return projectiles; },
    start: (mode, opts) => startGame(mode || 'single', opts || {}),
    selectMode, setDifficulty, showMenu, togglePause, startRematch, showResults, startFreeTraining,
    skipTutorial: () => { if (G.state === 'tutorial') finishTutorial(true); },
    advance: (seconds, dt = 1 / 60) => { let n = Math.max(1, Math.round(seconds / dt)); while (n-- > 0) update(dt, false); },
    queue: (p, action, count = 1) => { if (input.queues[p] && action in input.queues[p]) input.queues[p][action] += count; },
    setManual: (on) => { G.manual = !!on; last = performance.now(); },
    animate: () => update(0),
    hurt: (targetId, amount) => { const f = targetId === 1 ? F1 : F2; f.health = Math.max(1, f.health - amount); f.flash = 1; },
    forceKO: (winnerId = 1) => { if (G.state !== 'fight') return; const w = winnerId === 1 ? F1 : F2; const l = w === F1 ? F2 : F1; l.health = 0; l.state = 'ko'; l.stateTime = 0; beginKO(winnerId, l, false, false); },
    endTutorialTimer: () => { if (G.state === 'tutorial') G.tut.t = 0.0001; },
    teleport: (x1, x2) => { F1.x = x1; F2.x = x2; F1.group.position.x = x1; F2.group.position.x = x2; },
    setMeter: (p, v) => { const f = p === 1 ? F1 : F2; if (f) f.meter = v; },
    state: () => ({
      state: G.state, paused: G.paused, mode: G.mode, difficulty: G.difficulty, round: G.round, roundTime: G.roundTime,
      wins: [...G.wins], matchWinner: G.matchWinner, tutorial: { ...G.tut }, ko: G.ko ? { ...G.ko } : null, me: { ...G.me },
      revives: G.revives, overtime: G.overtime, matchTime: G.matchTime,
      stats: { combo: { ...G.stats.combo }, dmg: { ...G.stats.dmg }, hits: { ...G.stats.hits } },
      f1: F1 && { x: F1.x, y: F1.y, health: F1.health, maxHealth: F1.maxHealth, meter: F1.meter, state: F1.state, facing: F1.facing, guard: F1.guard },
      f2: F2 && { x: F2.x, y: F2.y, health: F2.health, maxHealth: F2.maxHealth, meter: F2.meter, state: F2.state, facing: F2.facing, guard: F2.guard },
      projectiles: projectiles.length,
    }),
  };
  update(1 / 60);
}

// ---------------------------------------------------------------------
// fail-safe boot
// ---------------------------------------------------------------------
function bootFail(err) {
  console.error('[Taddow Clash] boot failed', err);
  const box = $('loading');
  if (box) {
    box.classList.remove('hidden', 'out');
    const p = box.querySelector('p');
    if (p) p.textContent = 'Could not start the arena. Reload the page.';
  }
  window.__gameError = String(err && (err.stack || err.message) || err);
}

init().then(() => {
  last = performance.now();
  requestAnimationFrame(frame);
}).catch(bootFail);






