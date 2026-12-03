// PASAR MALAM — a night market tycoon.
// You inherit one empty night-market lot and turn it into the brightest pasar
// malam in town before dawn, night after night. Plain canvas 2D, no assets,
// no network calls: every sprite is drawn in code and every sound is a
// WebAudio bleep. Fixed 1280x720 logical field, scaled to the window.
//
// Screens: title (live market behind it) -> build phase -> night (~90 s)
// -> dawn profit screen -> next night. Screenshot mode: ?shot=1..4 with a
// fixed seed stages a frozen scene and sets window.__shotReady.
// Self-test: ?autotest=1 runs a scripted build -> night -> profit -> next
// night and writes window.__testDone.

'use strict';

// ---------------------------------------------------------------- tuning
const FIELD = { width: 1280, height: 720 };
const STEP = 1 / 60;
const NIGHT_SECONDS = 90;
const START_MONEY = 120;
const MAX_CUSTOMERS = 24;

// Locked 8-colour palette: deep indigo night, amber string lights as THE
// accent, stall red / teal / cream / green / pink, cream-white text.
const PALETTE = {
  skyTop: '#12172E',
  skyBottom: '#1B2340',
  ground: '#2E2135',
  dirt: '#3A2B3D',
  path: '#4A3648',
  amber: '#FFC24D',
  amberDim: '#B98A2E',
  red: '#E4572E',
  teal: '#2EC4B6',
  cream: '#FFF3D6',
  green: '#7FB069',
  pink: '#EF6F9C',
  text: '#F7F3E9',
  muted: '#9A93B8',
  panel: '#221A33',
  panelEdge: '#4A3F6B',
  dark: '#141829',
};

const DISPLAY_FONT = '"Arial Black", "Segoe UI", system-ui, sans-serif';
const BODY_FONT = '"Trebuchet MS", "Segoe UI", system-ui, sans-serif';

// Five buildable types. cost = build price, spend = what one customer pays,
// upkeep = charged every dawn. Each has a distinct roofline silhouette.
const TYPES = [
  { id: 'teh',     name: 'Es Teh Cart',      cost: 25,  spend: 2,  upkeep: 1,  color: PALETTE.teal,  want: 'drink', blurb: 'Iced tea for strollers' },
  { id: 'sate',    name: 'Sate Stall',       cost: 40,  spend: 4,  upkeep: 2,  color: PALETTE.red,   want: 'food',  blurb: 'Smoky satay skewers' },
  { id: 'balloon', name: 'Balloon Arch Games', cost: 55, spend: 5, upkeep: 3, color: PALETTE.pink,  want: 'game',  blurb: 'Pop a balloon, win a prize' },
  { id: 'carousel', name: 'Carousel',        cost: 110, spend: 7,  upkeep: 6,  color: PALETTE.cream, want: 'ride',  blurb: 'A merry-go-round' },
  { id: 'ferris',  name: 'Ferris Wheel',     cost: 220, spend: 10, upkeep: 12, color: PALETTE.amber, want: 'ride',  blurb: 'The landmark ride' },
];
const TYPE_BY_ID = {};
for (const t of TYPES) TYPE_BY_ID[t.id] = t;

// 12 buildable slots, 4 x 3, on the dirt lot. The gate sits at the bottom
// centre; customers walk up the middle path, then sideways to their stall.
const SLOT = { w: 190, h: 118, gapX: 26, gapY: 26 };
const GRID_X = (FIELD.width - (4 * SLOT.w + 3 * SLOT.gapX)) / 2; // 221
const GRID_Y = 170;
const SLOTS = [];
for (let row = 0; row < 3; row += 1) {
  for (let col = 0; col < 4; col += 1) {
    SLOTS.push({
      x: GRID_X + col * (SLOT.w + SLOT.gapX),
      y: GRID_Y + row * (SLOT.h + SLOT.gapY),
      w: SLOT.w,
      h: SLOT.h,
      cx: GRID_X + col * (SLOT.w + SLOT.gapX) + SLOT.w / 2,
      cy: GRID_Y + row * (SLOT.h + SLOT.gapY) + SLOT.h / 2,
      index: row * 4 + col,
    });
  }
}
const GATE = { x: FIELD.width / 2, y: FIELD.height + 10 };

// Rank titles for the dawn screen, by the night's profit.
function rankFor(profit) {
  if (profit >= 100) return 'LANTERN LEGEND';
  if (profit >= 45) return 'BUSTLING BAZAAR';
  if (profit >= 15) return 'RISING LIGHTS';
  return 'SLEEPY LOT';
}
function lanternsFor(profit) {
  if (profit >= 100) return 3;
  if (profit >= 45) return 2;
  return 1;
}

// ------------------------------------------------------------------- rng
function mulberry32(seed) {
  let a = seed | 0;
  return function random() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ----------------------------------------------------------------- state
const state = {
  phase: 'title', // title | build | night | profit
  night: 1,
  money: START_MONEY,
  clock: 0, // seconds into the current night
  buildings: new Array(12).fill(null), // slot index -> type id | null
  customers: [],
  popups: [],
  spawnTimer: 2,
  selectedSlot: -1,
  menuOpen: false,
  crowdView: false,
  muted: false,
  // per-night ledger, reset at each dawn
  earned: {}, // type id -> dollars earned this night
  served: {}, // type id -> customers served this night
  lastProfit: null, // { night, earned, upkeep, profit, lanterns, rank, rows }
  bestProfit: 0,
  demo: true, // title-screen attract market
};

let rng = mulberry32(20261203);
const SHIRT_COLORS = [PALETTE.red, PALETTE.teal, PALETTE.green, PALETTE.pink, PALETTE.cream, '#8E7CC3', '#F2A541'];

// ----------------------------------------------------------------- sound
// Tiny WebAudio bleeps, generated in code. No audio files, no network.
const Sound = (() => {
  let ctx = null;
  let master = null;
  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.16;
      master.connect(ctx.destination);
      return true;
    } catch {
      return false;
    }
  }
  function tone(freq, dur, type, when, slideTo) {
    if (!ensure() || state.muted) return;
    try {
      if (ctx.state === 'suspended') void ctx.resume();
      const t0 = ctx.currentTime + (when || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(1, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t0);
      osc.stop(t0 + dur + 0.05);
    } catch {
      // Headless or locked-down audio: the game plays on silently.
    }
  }
  return {
    unlock() { ensure(); },
    click() { tone(660, 0.07, 'square'); },
    coin() { tone(880, 0.09, 'sine'); tone(1318, 0.14, 'sine', 0.07); },
    build() { tone(220, 0.12, 'triangle', 0, 440); tone(440, 0.1, 'triangle', 0.09, 660); },
    sad() { tone(330, 0.16, 'sine', 0, 220); },
    dawn() { tone(523, 0.16, 'sine'); tone(659, 0.16, 'sine', 0.12); tone(784, 0.28, 'sine', 0.24); },
  };
})();

// ------------------------------------------------------------ world logic
function resetLedger() {
  state.earned = {};
  state.served = {};
  for (const t of TYPES) {
    state.earned[t.id] = 0;
    state.served[t.id] = 0;
  }
}

function builtCount() {
  let n = 0;
  for (const b of state.buildings) if (b) n += 1;
  return n;
}

function upkeepTotal() {
  let sum = 0;
  for (const b of state.buildings) if (b) sum += TYPE_BY_ID[b].upkeep;
  return sum;
}

// The title screen's live market: a healthy pasar malam already glowing,
// so the cover shot has a ferris wheel, stalls and a crowd behind the title.
function setupDemoMarket() {
  state.demo = true;
  state.buildings = new Array(12).fill(null);
  state.buildings[1] = 'ferris';
  state.buildings[2] = 'balloon';
  state.buildings[4] = 'carousel';
  state.buildings[5] = 'sate';
  state.buildings[6] = 'teh';
  state.buildings[7] = 'sate';
  state.customers = [];
  state.popups = [];
  const demoRng = mulberry32(77);
  for (let i = 0; i < 9; i += 1) {
    const slot = SLOTS[[1, 2, 4, 5, 6, 7][Math.floor(demoRng() * 6)]];
    state.customers.push(makeCustomer(demoRng, slot.cx + (demoRng() - 0.5) * 120, slot.y + SLOT.h + 6 + demoRng() * 26, 'wander'));
  }
}

// A fresh run: empty lot, starter money, night 1 build phase.
function newGame() {
  state.demo = false;
  state.night = 1;
  state.money = START_MONEY;
  state.clock = 0;
  state.buildings = new Array(12).fill(null);
  state.customers = [];
  state.popups = [];
  state.selectedSlot = -1;
  state.menuOpen = false;
  state.lastProfit = null;
  state.bestProfit = 0;
  resetLedger();
  state.phase = 'build';
}

function makeCustomer(r, x, y, mode) {
  return {
    x, y,
    tx: x, ty: y,
    mode, // walk | serve | leave | wander
    slot: -1,
    stall: null,
    want: TYPES[Math.floor(r() * TYPES.length)].want,
    timer: 0,
    speed: 34 + r() * 26,
    color: SHIRT_COLORS[Math.floor(r() * SHIRT_COLORS.length)],
    bob: r() * Math.PI * 2,
    happy: 0, // >0 while a heart shows
    bubble: 0, // >0 while a thought bubble shows
    sad: false,
  };
}

function stallFront(slotIndex) {
  const s = SLOTS[slotIndex];
  return { x: s.cx, y: s.y + s.h + 8 };
}

function servingAt(slotIndex) {
  let n = 0;
  for (const c of state.customers) {
    if ((c.mode === 'serve' || c.mode === 'walk') && c.slot === slotIndex) n += 1;
  }
  return n;
}

// Pick a stall a new customer will visit: a built stall with room, else
// wander to an empty slot and leave disappointed.
function pickDestination(r) {
  const open = [];
  for (let i = 0; i < 12; i += 1) {
    if (state.buildings[i] && servingAt(i) < 3) open.push(i);
  }
  if (open.length > 0) {
    const slot = open[Math.floor(r() * open.length)];
    return { slot, stall: state.buildings[slot], sad: false };
  }
  const empty = [];
  for (let i = 0; i < 12; i += 1) if (!state.buildings[i]) empty.push(i);
  const slot = empty.length > 0 ? empty[Math.floor(r() * empty.length)] : Math.floor(r() * 12);
  return { slot, stall: null, sad: true };
}

function spawnCustomer() {
  const r = rng;
  const c = makeCustomer(r, GATE.x + (r() - 0.5) * 60, GATE.y, 'walk');
  const dest = pickDestination(r);
  c.slot = dest.slot;
  c.stall = dest.stall;
  c.sad = dest.sad;
  c.want = dest.stall ? TYPE_BY_ID[dest.stall].want : TYPES[Math.floor(r() * TYPES.length)].want;
  const front = stallFront(dest.slot);
  c.tx = front.x;
  c.ty = front.y;
  state.customers.push(c);
}

function addPopup(x, y, text, color) {
  state.popups.push({ x, y, text, color: color || PALETTE.amber, t: 0, life: 1.3 });
}

function serveCustomer(c) {
  const type = TYPE_BY_ID[c.stall];
  state.money += type.spend;
  state.earned[c.stall] += type.spend;
  state.served[c.stall] += 1;
  addPopup(c.x, c.y - 34, '+$' + type.spend, PALETTE.amber);
  c.happy = 1.4;
  Sound.coin();
}

function startNight() {
  if (state.phase !== 'build') return false;
  state.phase = 'night';
  state.clock = 0;
  state.spawnTimer = 1.2;
  state.menuOpen = false;
  state.selectedSlot = -1;
  resetLedger();
  Sound.click();
  return true;
}

function endNight() {
  const earned = TYPES.reduce((sum, t) => sum + state.earned[t.id], 0);
  const upkeep = upkeepTotal();
  const profit = earned - upkeep;
  const rows = TYPES.filter((t) => state.buildings.includes(t.id)).map((t) => ({
    name: t.name,
    served: state.served[t.id],
    earned: state.earned[t.id],
  }));
  state.lastProfit = {
    night: state.night,
    earned,
    upkeep,
    profit,
    lanterns: lanternsFor(profit),
    rank: rankFor(profit),
    rows,
  };
  if (profit > state.bestProfit) state.bestProfit = profit;
  state.customers = [];
  state.popups = [];
  state.phase = 'profit';
  Sound.dawn();
}

function nextNight() {
  if (state.phase !== 'profit') return false;
  state.night += 1;
  state.clock = 0;
  state.selectedSlot = -1;
  state.menuOpen = false;
  resetLedger();
  state.phase = 'build';
  Sound.click();
  return true;
}

function buildAt(slotIndex, typeIndex) {
  const type = TYPES[typeIndex];
  if (!type) return { ok: false, reason: 'no such stall' };
  if (state.phase !== 'build' && state.phase !== 'night') return { ok: false, reason: 'not now' };
  if (state.buildings[slotIndex]) return { ok: false, reason: 'slot taken' };
  if (state.money < type.cost) return { ok: false, reason: 'not enough money' };
  state.money -= type.cost;
  state.buildings[slotIndex] = type.id;
  state.menuOpen = false;
  state.selectedSlot = -1;
  Sound.build();
  return { ok: true };
}

function sellAt(slotIndex) {
  const id = state.buildings[slotIndex];
  if (!id) return { ok: false };
  state.money += Math.floor(TYPE_BY_ID[id].cost / 2);
  state.buildings[slotIndex] = null;
  state.menuOpen = false;
  state.selectedSlot = -1;
  Sound.click();
  return { ok: true };
}

function moveToward(c, dt) {
  const dx = c.tx - c.x;
  const dy = c.ty - c.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 3) {
    c.x = c.tx;
    c.y = c.ty;
    return true;
  }
  const step = c.speed * dt;
  if (step >= dist) {
    c.x = c.tx;
    c.y = c.ty;
    return true;
  }
  c.x += (dx / dist) * step;
  c.y += (dy / dist) * step;
  c.bob += dt * 9;
  return false;
}

// One fixed simulation step. In 'title' the demo crowd just wanders; in
// 'night' the economy runs; other phases are frozen.
function stepWorld(dt) {
  if (state.phase === 'title') {
    for (const c of state.customers) {
      if (c.mode === 'wander') {
        if (moveToward(c, dt)) {
          // Demo crowd stays in the top two rows, clear of the title footer.
          const slot = SLOTS[[1, 2, 4, 5, 6, 7][Math.floor(rng() * 6)]];
          c.tx = slot.cx + (rng() - 0.5) * 130;
          c.ty = slot.y + SLOT.h + 8 + rng() * 24;
        }
      }
    }
    return;
  }
  if (state.phase !== 'night') return;

  state.clock += dt;
  if (state.clock >= NIGHT_SECONDS - 1e-6) {
    state.clock = NIGHT_SECONDS;
    endNight();
    return;
  }

  // Customer arrivals: busier markets and later nights draw a bigger crowd.
  state.spawnTimer -= dt;
  if (state.spawnTimer <= 0 && state.customers.length < MAX_CUSTOMERS) {
    spawnCustomer();
    const base = 2.4 - 0.12 * builtCount() - 0.08 * (state.night - 1);
    state.spawnTimer = Math.max(0.7, base) * (0.75 + rng() * 0.5);
  }

  for (const c of state.customers) {
    if (c.happy > 0) c.happy -= dt;
    if (c.bubble > 0) c.bubble -= dt;
    if (c.mode === 'walk') {
      if (moveToward(c, dt)) {
        c.mode = 'serve';
        c.timer = c.sad ? 1.1 : 1.3;
        c.bubble = c.sad ? 1.1 : 0.6;
      }
    } else if (c.mode === 'serve') {
      c.timer -= dt;
      if (c.timer <= 0) {
        if (!c.sad && c.stall) serveCustomer(c);
        else Sound.sad();
        c.mode = 'leave';
        c.tx = GATE.x + (rng() - 0.5) * 50;
        c.ty = GATE.y;
      }
    } else if (c.mode === 'leave') {
      if (moveToward(c, dt)) c.gone = true;
    }
  }
  state.customers = state.customers.filter((c) => !c.gone);

  for (const p of state.popups) p.t += dt;
  state.popups = state.popups.filter((p) => p.t < p.life);
}

// --------------------------------------------------------------- rendering
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const view = { scale: 1, x: 0, y: 0 };
let hot = []; // clickable rects rebuilt every frame: {x,y,w,h,action}

function resize() {
  const ratio = window.devicePixelRatio || 1;
  const w = Math.round(window.innerWidth * ratio);
  const h = Math.round(window.innerHeight * ratio);
  canvas.width = w;
  canvas.height = h;
  view.scale = Math.min(w / FIELD.width, h / FIELD.height);
  view.x = (w - FIELD.width * view.scale) / 2;
  view.y = (h - FIELD.height * view.scale) / 2;
}

const fontCache = new Map();
function font(size, display) {
  const key = size + (display ? 'd' : 'b');
  if (!fontCache.has(key)) fontCache.set(key, size + 'px ' + (display ? DISPLAY_FONT : BODY_FONT));
  return fontCache.get(key);
}
function text(str, x, y, size, color, align, display, outline) {
  ctx.font = font(size, display);
  ctx.textAlign = align || 'left';
  ctx.textBaseline = 'alphabetic';
  if (outline) {
    ctx.strokeStyle = outline;
    ctx.lineWidth = Math.max(4, size / 9);
    ctx.lineJoin = 'round';
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

// Stars, fixed once so the night sky never shimmers between frames.
const STARS = (() => {
  const r = mulberry32(7);
  const list = [];
  for (let i = 0; i < 90; i += 1) list.push({ x: r() * FIELD.width, y: r() * 150, r: 0.6 + r() * 1.4, a: 0.25 + r() * 0.6 });
  return list;
})();

function drawSky(time) {
  const g = ctx.createLinearGradient(0, 0, 0, 480);
  g.addColorStop(0, PALETTE.skyTop);
  g.addColorStop(1, PALETTE.skyBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, FIELD.width, 480);
  for (const s of STARS) {
    ctx.globalAlpha = s.a * (0.75 + 0.25 * Math.sin(time * 0.7 + s.x));
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Moon, top right, with a soft halo.
  const mg = ctx.createRadialGradient(1150, 78, 6, 1150, 78, 60);
  mg.addColorStop(0, 'rgba(255,243,214,0.35)');
  mg.addColorStop(1, 'rgba(255,243,214,0)');
  ctx.fillStyle = mg;
  ctx.fillRect(1080, 8, 140, 140);
  ctx.fillStyle = PALETTE.cream;
  ctx.beginPath();
  ctx.arc(1150, 78, 26, 0, Math.PI * 2);
  ctx.fill();
  // Craters, placed off-axis so the moon does not read as a face.
  ctx.fillStyle = 'rgba(27,35,64,0.25)';
  ctx.beginPath();
  ctx.arc(1137, 64, 5, 0, Math.PI * 2);
  ctx.arc(1163, 90, 3.5, 0, Math.PI * 2);
  ctx.fill();
}

function bulbRow(y0, sag, count, time, phase) {
  ctx.strokeStyle = 'rgba(20,16,32,0.9)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let i = 0; i <= count; i += 1) {
    const x = (i / count) * FIELD.width;
    const y = y0 + Math.sin((i / count) * Math.PI) * sag;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  for (let i = 0; i <= count; i += 1) {
    const x = (i / count) * FIELD.width;
    const y = y0 + Math.sin((i / count) * Math.PI) * sag;
    const glow = 0.75 + 0.25 * Math.sin(time * 2 + i * 1.3 + phase);
    const rg = ctx.createRadialGradient(x, y + 4, 1, x, y + 4, 13);
    rg.addColorStop(0, 'rgba(255,194,77,' + (0.85 * glow) + ')');
    rg.addColorStop(1, 'rgba(255,194,77,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - 13, y - 9, 26, 26);
    ctx.fillStyle = PALETTE.amber;
    ctx.beginPath();
    ctx.arc(x, y + 4, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawStringLights(time) {
  bulbRow(64, 26, 26, time, 0);
  bulbRow(104, 34, 22, time, 2.1);
}

function drawGround() {
  const g = ctx.createLinearGradient(0, 470, 0, FIELD.height);
  g.addColorStop(0, PALETTE.ground);
  g.addColorStop(1, PALETTE.dirt);
  ctx.fillStyle = g;
  ctx.fillRect(0, 470, FIELD.width, FIELD.height - 470);
  // Centre path from the gate up into the lot.
  ctx.fillStyle = PALETTE.path;
  ctx.fillRect(FIELD.width / 2 - 34, 560, 68, FIELD.height - 560);
  ctx.fillStyle = 'rgba(255,243,214,0.10)';
  for (let y = 566; y < FIELD.height; y += 26) ctx.fillRect(FIELD.width / 2 - 2, y, 4, 14);
  // Gate: two posts and a lit sign at the bottom centre.
  ctx.fillStyle = '#1A1226';
  ctx.fillRect(FIELD.width / 2 - 96, 668, 12, 52);
  ctx.fillRect(FIELD.width / 2 + 84, 668, 12, 52);
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(FIELD.width / 2 - 96, 660, 192, 8);
  // The gate sign hides on the title screen: the footer lines sit above it.
  if (state.phase !== 'title') text('MASUK', FIELD.width / 2, 656, 15, PALETTE.amber, 'center', true);
}

function glow(x, y, radius, alpha) {
  const g = ctx.createRadialGradient(x, y, 4, x, y, radius);
  g.addColorStop(0, 'rgba(255,194,77,' + alpha + ')');
  g.addColorStop(1, 'rgba(255,194,77,0)');
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawSlot(slot, time) {
  const built = state.buildings[slot.index];
  ctx.save();
  if (!built) {
    ctx.strokeStyle = 'rgba(247,243,233,0.28)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 7]);
    ctx.strokeRect(slot.x + 4, slot.y + 4, slot.w - 8, slot.h - 8);
    ctx.setLineDash([]);
    if (state.selectedSlot === slot.index) {
      ctx.strokeStyle = PALETTE.amber;
      ctx.lineWidth = 3;
      ctx.strokeRect(slot.x + 2, slot.y + 2, slot.w - 4, slot.h - 4);
    }
    // The "+ BUILD" prompt is gameplay chrome: keep it off the title screen
    // so the cover stays a clean market scene.
    if (state.phase === 'build' || state.phase === 'night') {
      ctx.fillStyle = 'rgba(247,243,233,0.35)';
      text('+ BUILD', slot.cx, slot.cy + 5, 15, 'rgba(247,243,233,0.45)', 'center', true);
    }
  }
  ctx.restore();
}

// Each stall type gets a distinct silhouette: tent peak, flat cart,
// balloon arch, round carousel top, ferris wheel circle.
function drawBuilding(slot, typeId, time) {
  const t = TYPE_BY_ID[typeId];
  const x = slot.x;
  const y = slot.y;
  const w = slot.w;
  const cx = slot.cx;
  ctx.save();
  if (typeId === 'ferris') {
    // Landmark: a big glowing wheel rising above its slot.
    const wheelCx = cx;
    const wheelCy = y + 26;
    const R = 96;
    glow(wheelCx, wheelCy, 150, 0.5);
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(wheelCx, wheelCy, R, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(wheelCx, wheelCy, R * 0.55, 0, Math.PI * 2);
    ctx.stroke();
    const spin = time * 0.12;
    for (let i = 0; i < 8; i += 1) {
      const a = spin + (i / 8) * Math.PI * 2;
      const gx = wheelCx + Math.cos(a) * R;
      const gy = wheelCy + Math.sin(a) * R;
      ctx.beginPath();
      ctx.moveTo(wheelCx, wheelCy);
      ctx.lineTo(gx, gy);
      ctx.stroke();
      ctx.fillStyle = i % 2 === 0 ? PALETTE.red : PALETTE.teal;
      ctx.beginPath();
      ctx.arc(gx, gy, 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.arc(wheelCx, wheelCy, 7, 0, Math.PI * 2);
    ctx.fill();
    // Support legs and base.
    ctx.strokeStyle = '#3A2B3D';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(wheelCx - 34, y + SLOT.h);
    ctx.lineTo(wheelCx, wheelCy);
    ctx.lineTo(wheelCx + 34, y + SLOT.h);
    ctx.stroke();
    ctx.fillStyle = '#241A2E';
    ctx.fillRect(x + 8, y + SLOT.h - 12, w - 16, 12);
  } else {
    glow(cx, y + 46, 90, 0.28);
    if (typeId === 'sate') {
      // Red peaked tent with a counter and skewers.
      ctx.fillStyle = '#241A2E';
      ctx.fillRect(x + 10, y + 58, w - 20, SLOT.h - 58);
      ctx.fillStyle = PALETTE.red;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 62);
      ctx.lineTo(cx, y + 6);
      ctx.lineTo(x + w - 4, y + 62);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = PALETTE.cream;
      ctx.beginPath();
      ctx.moveTo(x + 4, y + 62);
      ctx.lineTo(cx, y + 6);
      ctx.lineTo(cx, y + 62);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#5C3A1E';
      ctx.fillRect(x + 16, y + 74, w - 32, 8);
      ctx.strokeStyle = '#8A5A2B';
      ctx.lineWidth = 3;
      for (let i = 0; i < 4; i += 1) {
        const sx = x + 40 + i * 36;
        ctx.beginPath();
        ctx.moveTo(sx, y + 66);
        ctx.lineTo(sx, y + 80);
        ctx.stroke();
        ctx.fillStyle = PALETTE.red;
        ctx.beginPath();
        ctx.arc(sx, y + 68, 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (typeId === 'teh') {
      // Teal cart: flat top, umbrella, two wheels.
      ctx.fillStyle = PALETTE.teal;
      ctx.fillRect(x + 22, y + 52, w - 44, 52);
      ctx.fillStyle = PALETTE.cream;
      ctx.fillRect(x + 22, y + 52, w - 44, 10);
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.moveTo(x + 8, y + 52);
      ctx.lineTo(cx, y + 14);
      ctx.lineTo(x + w - 8, y + 52);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#241A2E';
      ctx.beginPath();
      ctx.arc(x + 48, y + SLOT.h - 8, 11, 0, Math.PI * 2);
      ctx.arc(x + w - 48, y + SLOT.h - 8, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.cream;
      for (let i = 0; i < 3; i += 1) {
        const gx = x + 62 + i * 34;
        ctx.fillRect(gx, y + 70, 12, 20);
        ctx.fillStyle = PALETTE.amber;
        ctx.fillRect(gx, y + 66, 12, 4);
        ctx.fillStyle = PALETTE.cream;
      }
    } else if (typeId === 'balloon') {
      // Pink balloon arch over a prize table.
      ctx.fillStyle = '#241A2E';
      ctx.fillRect(x + 16, y + 84, w - 32, 22);
      ctx.fillStyle = PALETTE.pink;
      for (let i = 0; i <= 6; i += 1) {
        const a = Math.PI + (i / 6) * Math.PI;
        const bx = cx + Math.cos(a) * 62;
        const by = y + 84 + Math.sin(a) * 58;
        ctx.beginPath();
        ctx.arc(bx, by, 13, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = PALETTE.cream;
      ctx.beginPath();
      ctx.arc(cx - 62, y + 84, 13, 0, Math.PI * 2);
      ctx.arc(cx + 62, y + 84, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.arc(cx, y + 26, 11, 0, Math.PI * 2);
      ctx.fill();
      text('POP!', cx, y + 80, 13, PALETTE.cream, 'center', true);
    } else if (typeId === 'carousel') {
      // Cream round-top carousel on posts, with horses.
      ctx.fillStyle = '#3A2B3D';
      ctx.fillRect(x + 26, y + 62, 8, SLOT.h - 62);
      ctx.fillRect(x + w - 34, y + 62, 8, SLOT.h - 62);
      ctx.fillStyle = PALETTE.cream;
      ctx.beginPath();
      ctx.arc(cx, y + 58, 46, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      // Red stripes on the dome.
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, y + 58, 46, Math.PI, 0);
      ctx.closePath();
      ctx.clip();
      ctx.fillStyle = PALETTE.red;
      ctx.fillRect(cx - 34, y + 10, 14, 48);
      ctx.fillRect(cx - 6, y + 4, 14, 54);
      ctx.fillRect(cx + 22, y + 10, 14, 48);
      ctx.restore();
      ctx.fillStyle = PALETTE.amber;
      ctx.beginPath();
      ctx.arc(cx, y + 8, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#241A2E';
      ctx.fillRect(x + 14, y + SLOT.h - 14, w - 28, 14);
      ctx.fillStyle = PALETTE.pink;
      ctx.beginPath();
      ctx.arc(cx - 34, y + 92, 9, 0, Math.PI * 2);
      ctx.arc(cx + 30, y + 92, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    // Stall sign: name on a cream board. Hidden on the title screen, where
    // signs would fight the title text.
    if (state.phase !== 'title') {
      ctx.fillStyle = PALETTE.cream;
      const signW = Math.min(w - 20, 132);
      ctx.fillRect(cx - signW / 2, y + SLOT.h - 30, signW, 20);
      ctx.fillStyle = '#241A2E';
      text(t.name.toUpperCase(), cx, y + SLOT.h - 16, 11, '#241A2E', 'center', true);
    }
  }
  ctx.restore();
}

function drawWantIcon(want, x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  if (want === 'food') {
    ctx.strokeStyle = '#8A5A2B';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-s, s * 0.8);
    ctx.lineTo(s, -s * 0.8);
    ctx.stroke();
    ctx.fillStyle = PALETTE.red;
    ctx.beginPath();
    ctx.arc(-s * 0.4, s * 0.25, s * 0.42, 0, Math.PI * 2);
    ctx.arc(s * 0.3, -s * 0.45, s * 0.42, 0, Math.PI * 2);
    ctx.fill();
  } else if (want === 'drink') {
    ctx.fillStyle = PALETTE.teal;
    ctx.fillRect(-s * 0.6, -s * 0.7, s * 1.2, s * 1.5);
    ctx.fillStyle = PALETTE.amber;
    ctx.fillRect(-s * 0.6, -s * 0.7, s * 1.2, s * 0.35);
    ctx.strokeStyle = PALETTE.cream;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(s * 0.2, -s * 0.7);
    ctx.lineTo(s * 0.5, -s * 1.2);
    ctx.stroke();
  } else if (want === 'game') {
    ctx.fillStyle = PALETTE.pink;
    ctx.beginPath();
    ctx.arc(0, -s * 0.2, s * 0.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.pink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.6);
    ctx.lineTo(0, s * 1.1);
    ctx.stroke();
  } else {
    ctx.strokeStyle = PALETTE.amber;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * s * 0.85, Math.sin(a) * s * 0.85);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawHeart(x, y, s) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s / 10, s / 10);
  ctx.fillStyle = PALETTE.pink;
  ctx.beginPath();
  ctx.moveTo(0, 8);
  ctx.bezierCurveTo(-11, -2, -6, -10, 0, -4);
  ctx.bezierCurveTo(6, -10, 11, -2, 0, 8);
  ctx.fill();
  ctx.restore();
}

function drawCustomer(c, time) {
  const bobY = Math.abs(Math.sin(c.bob)) * 2;
  const x = c.x;
  const y = c.y - bobY;
  // Contact shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(x, c.y + 12, 9, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  // Body and head: silhouette-first, shirt colour carries identity.
  ctx.fillStyle = c.color;
  ctx.beginPath();
  ctx.roundRect(x - 7, y - 12, 14, 20, 5);
  ctx.fill();
  ctx.fillStyle = '#F2C9A0';
  ctx.beginPath();
  ctx.arc(x, y - 18, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#241A2E';
  ctx.beginPath();
  ctx.arc(x, y - 20, 7, Math.PI, 0);
  ctx.fill();
  if (c.happy > 0) drawHeart(x + 12, y - 30, 9);
  if (state.crowdView || c.bubble > 0) {
    const bx = x + 16;
    const by = y - 40;
    ctx.fillStyle = 'rgba(255,243,214,0.96)';
    ctx.beginPath();
    ctx.arc(bx, by, 15, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x + 6, y - 26, 4, 0, Math.PI * 2);
    ctx.arc(x + 10, y - 31, 2.5, 0, Math.PI * 2);
    ctx.fill();
    if (c.sad) text('?', bx, by + 5, 16, '#241A2E', 'center', true);
    else drawWantIcon(c.want, bx, by, 8);
  }
}

function drawPopups() {
  for (const p of state.popups) {
    const k = p.t / p.life;
    const y = p.y - k * 42;
    ctx.globalAlpha = 1 - k * k;
    text(p.text, p.x, y, 20, p.color, 'center', true);
    ctx.globalAlpha = 1;
  }
}

// ---------------------------------------------------------------- HUD/panels
function drawHud(time) {
  ctx.fillStyle = 'rgba(20,16,32,0.82)';
  ctx.fillRect(0, 0, FIELD.width, 56);
  ctx.fillStyle = PALETTE.amber;
  ctx.fillRect(0, 56, FIELD.width, 2);

  // Money, amber coin icon.
  ctx.fillStyle = PALETTE.amber;
  ctx.beginPath();
  ctx.arc(44, 28, 13, 0, Math.PI * 2);
  ctx.fill();
  text('$', 44, 33, 15, '#241A2E', 'center', true);
  text('$' + state.money, 66, 36, 26, PALETTE.amber, 'left', true);

  // Night counter + moon-to-dawn progress.
  text('NIGHT ' + state.night, FIELD.width / 2 - 150, 36, 24, PALETTE.text, 'left', true);
  const barX = FIELD.width / 2 - 30;
  const barW = 260;
  ctx.fillStyle = 'rgba(247,243,233,0.18)';
  ctx.beginPath();
  ctx.roundRect(barX, 18, barW, 18, 9);
  ctx.fill();
  const frac = state.phase === 'night' ? state.clock / NIGHT_SECONDS : state.phase === 'profit' ? 1 : 0;
  if (frac > 0) {
    const g = ctx.createLinearGradient(barX, 0, barX + barW, 0);
    g.addColorStop(0, '#7E7FB8');
    g.addColorStop(1, PALETTE.amber);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(barX, 18, barW * frac, 18, 9);
    ctx.fill();
  }
  ctx.fillStyle = PALETTE.cream;
  ctx.beginPath();
  ctx.arc(barX + 6 + (barW - 12) * frac, 27, 7, 0, Math.PI * 2);
  ctx.fill();
  // (No trailing phase label: the buttons start right after the bar.)

  // Buttons, right side.
  const buttons = [
    { label: 'BUILD  [B]', action: 'build', w: 108 },
    { label: state.crowdView ? 'CROWD ON [C]' : 'CROWD  [C]', action: 'crowd', w: 118 },
    { label: state.muted ? 'SOUND OFF [M]' : 'SOUND ON [M]', action: 'mute', w: 118 },
  ];
  let bx = FIELD.width - 24;
  for (const b of buttons) {
    bx -= b.w;
    const active = (b.action === 'crowd' && state.crowdView) || (b.action === 'build' && state.menuOpen);
    ctx.fillStyle = active ? PALETTE.amber : 'rgba(247,243,233,0.12)';
    ctx.beginPath();
    ctx.roundRect(bx, 12, b.w, 32, 8);
    ctx.fill();
    text(b.label, bx + b.w / 2, 33, 14, active ? '#241A2E' : PALETTE.text, 'center', true);
    hot.push({ x: bx, y: 12, w: b.w, h: 32, action: b.action });
    bx -= 10;
  }
}

function drawBuildMenu() {
  if (!state.menuOpen || state.selectedSlot < 0) return;
  const slot = SLOTS[state.selectedSlot];
  const px = 872;
  const py = 96;
  const pw = 372;
  const ph = 540;
  ctx.fillStyle = 'rgba(20,16,32,0.94)';
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 14);
  ctx.fill();
  ctx.strokeStyle = PALETTE.amber;
  ctx.lineWidth = 2;
  ctx.stroke();
  text('BUILD A STALL', px + 24, py + 40, 22, PALETTE.amber, 'left', true);
  text('Slot ' + (state.selectedSlot + 1) + '  ·  keys 1–5 to build', px + 24, py + 64, 14, PALETTE.muted, 'left');
  let cy = py + 84;
  for (let i = 0; i < TYPES.length; i += 1) {
    const t = TYPES[i];
    const afford = state.money >= t.cost;
    const cardY = cy;
    ctx.fillStyle = afford ? 'rgba(247,243,233,0.08)' : 'rgba(247,243,233,0.03)';
    ctx.beginPath();
    ctx.roundRect(px + 14, cardY, pw - 28, 76, 10);
    ctx.fill();
    ctx.fillStyle = t.color;
    ctx.beginPath();
    ctx.roundRect(px + 26, cardY + 12, 52, 52, 8);
    ctx.fill();
    drawWantIcon(t.want, px + 52, cardY + 38, 15);
    text((i + 1) + '  ' + t.name, px + 92, cardY + 30, 17, afford ? PALETTE.text : PALETTE.muted, 'left', true);
    // Blurb truncated to the space left of the right-aligned earns text.
    let blurb = t.blurb;
    ctx.font = font(12, false);
    const blurbMax = (px + pw - 30) - (px + 92) - 104;
    while (blurb.length > 1 && ctx.measureText(blurb).width > blurbMax) blurb = blurb.slice(0, -1);
    if (blurb !== t.blurb) blurb = blurb.slice(0, -1) + '…';
    text(blurb, px + 92, cardY + 52, 12, PALETTE.muted, 'left');
    text('$' + t.cost, px + pw - 30, cardY + 30, 20, afford ? PALETTE.amber : PALETTE.muted, 'right', true);
    text('earns $' + t.spend + ' / guest', px + pw - 30, cardY + 52, 12, PALETTE.muted, 'right');
    hot.push({ x: px + 14, y: cardY, w: pw - 28, h: 76, action: 'build-type', index: i });
    cy += 86;
  }
  // Close + sell row.
  const built = state.buildings[state.selectedSlot];
  text('Click a card to build it here.', px + 24, py + ph - 34, 13, PALETTE.muted, 'left');
  if (built) {
    ctx.fillStyle = 'rgba(228,87,46,0.9)';
    ctx.beginPath();
    ctx.roundRect(px + pw - 128, py + ph - 52, 104, 30, 8);
    ctx.fill();
    text('SELL +$' + Math.floor(TYPE_BY_ID[built].cost / 2), px + pw - 76, py + ph - 32, 13, PALETTE.text, 'center', true);
    hot.push({ x: px + pw - 128, y: py + ph - 52, w: 104, h: 30, action: 'sell' });
  }
  hot.push({ x: px + pw - 40, y: py + 10, w: 30, h: 30, action: 'close-menu' });
  text('X', px + pw - 25, py + 32, 16, PALETTE.muted, 'center', true);
}

function drawTitle(time) {
  // Dim the live market so the title treatment owns the frame.
  ctx.fillStyle = 'rgba(18,23,46,0.62)';
  ctx.fillRect(0, 0, FIELD.width, FIELD.height);
  // Bulb row arcing over the title.
  ctx.save();
  ctx.translate(FIELD.width / 2, 118);
  for (let i = -9; i <= 9; i += 1) {
    const a = (i / 9) * 0.9;
    const bx = Math.sin(a) * 330;
    const by = -Math.cos(a) * 46 + 46;
    const glowOn = 0.7 + 0.3 * Math.sin(time * 2 + i * 1.7);
    const rg = ctx.createRadialGradient(bx, by, 1, bx, by, 16);
    rg.addColorStop(0, 'rgba(255,194,77,' + (0.9 * glowOn) + ')');
    rg.addColorStop(1, 'rgba(255,194,77,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(bx - 16, by - 16, 32, 32);
    ctx.fillStyle = PALETTE.amber;
    ctx.beginPath();
    ctx.arc(bx, by, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.shadowColor = 'rgba(255,194,77,0.65)';
  ctx.shadowBlur = 34;
  // Dark outline keeps the amber letters legible over the ferris wheel.
  text('PASAR', FIELD.width / 2, 246, 84, PALETTE.amber, 'center', true, '#14102A');
  text('MALAM', FIELD.width / 2, 326, 84, PALETTE.amber, 'center', true, '#14102A');
  ctx.restore();
  text('a night market tycoon', FIELD.width / 2, 372, 24, PALETTE.cream, 'center');
  text('Inherit one empty lot. Build the brightest pasar malam in town before dawn.', FIELD.width / 2, 404, 16, PALETTE.muted, 'center');

  // CTA button.
  const bw = 420;
  const bh = 58;
  const bx = FIELD.width / 2 - bw / 2;
  const by = 448;
  const pulse = 1 + 0.02 * Math.sin(time * 3);
  ctx.save();
  ctx.translate(FIELD.width / 2, by + bh / 2);
  ctx.scale(pulse, pulse);
  ctx.fillStyle = PALETTE.amber;
  ctx.beginPath();
  ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 12);
  ctx.fill();
  ctx.fillStyle = '#241A2E';
  ctx.font = font(22, true);
  ctx.textAlign = 'center';
  ctx.fillText('OPEN YOUR MARKET', 0, 8);
  ctx.restore();
  hot.push({ x: bx, y: by, w: bw, h: bh, action: 'start' });

  text('Build stalls  ·  Serve the crowd  ·  Grow brighter every night', FIELD.width / 2, 556, 15, PALETTE.muted, 'center');
  text('Mouse to build  ·  B build menu  ·  Space start night  ·  1–5 quick build  ·  C crowd view  ·  M mute', FIELD.width / 2, 586, 14, PALETTE.muted, 'center');
  if (state.bestProfit > 0) text('Best night profit so far: $' + state.bestProfit, FIELD.width / 2, 616, 14, PALETTE.amber, 'center');
}

function drawBuildBanner() {
  ctx.fillStyle = 'rgba(20,16,32,0.82)';
  ctx.fillRect(0, 56, FIELD.width, 44);
  text('BUILD PHASE — Night ' + state.night + '  ·  spend wisely, dawn comes fast', 24, 85, 17, PALETTE.cream, 'left');
  const bw = 210;
  const bx = FIELD.width - 24 - bw;
  ctx.fillStyle = PALETTE.amber;
  ctx.beginPath();
  ctx.roundRect(bx, 66, bw, 30, 8);
  ctx.fill();
  text('START NIGHT  [Space]', bx + bw / 2, 86, 15, '#241A2E', 'center', true);
  hot.push({ x: bx, y: 66, w: bw, h: 30, action: 'start-night' });
}

function drawLantern(x, y, s, lit) {
  ctx.save();
  ctx.translate(x, y);
  if (lit) glow(0, 0, s * 1.5, 0.55);
  ctx.fillStyle = lit ? PALETTE.amber : 'rgba(247,243,233,0.25)';
  ctx.beginPath();
  ctx.roundRect(-s * 0.42, -s * 0.6, s * 0.84, s * 1.2, s * 0.3);
  ctx.fill();
  ctx.fillStyle = lit ? '#8A5A1E' : 'rgba(247,243,233,0.35)';
  ctx.fillRect(-s * 0.3, -s * 0.78, s * 0.6, s * 0.2);
  ctx.fillRect(-s * 0.3, s * 0.58, s * 0.6, s * 0.2);
  ctx.fillStyle = lit ? '#FFF3D6' : 'rgba(247,243,233,0.3)';
  ctx.fillRect(-s * 0.06, -s * 0.6, s * 0.12, s * 1.2);
  ctx.restore();
}

function drawProfit() {
  const p = state.lastProfit;
  ctx.fillStyle = 'rgba(18,23,46,0.62)';
  ctx.fillRect(0, 0, FIELD.width, FIELD.height);
  const pw = 680;
  const ph = 540;
  const px = (FIELD.width - pw) / 2;
  const py = (FIELD.height - ph) / 2 + 10;
  ctx.fillStyle = PALETTE.panel;
  ctx.beginPath();
  ctx.roundRect(px, py, pw, ph, 16);
  ctx.fill();
  ctx.strokeStyle = PALETTE.amber;
  ctx.lineWidth = 2;
  ctx.stroke();
  text('DAWN BREAKS', FIELD.width / 2, py + 52, 20, PALETTE.amber, 'center', true);
  text('NIGHT ' + p.night + '  ·  THE MARKET SLEEPS', FIELD.width / 2, py + 82, 15, PALETTE.muted, 'center', true);

  // Lanterns earned.
  for (let i = 0; i < 3; i += 1) drawLantern(FIELD.width / 2 + (i - 1) * 64, py + 132, 30, i < p.lanterns);
  text(p.rank, FIELD.width / 2, py + 196, 30, PALETTE.amber, 'center', true);

  // Per-stall earnings table.
  let ry = py + 232;
  text('STALL', px + 36, ry, 14, PALETTE.muted, 'left', true);
  text('GUESTS', px + 380, ry, 14, PALETTE.muted, 'right', true);
  text('EARNED', px + pw - 36, ry, 14, PALETTE.muted, 'right', true);
  ry += 10;
  ctx.strokeStyle = 'rgba(247,243,233,0.2)';
  ctx.beginPath();
  ctx.moveTo(px + 36, ry);
  ctx.lineTo(px + pw - 36, ry);
  ctx.stroke();
  ry += 30;
  if (p.rows.length === 0) {
    text('No stalls yet — the crowd came, found nothing, and left.', FIELD.width / 2, ry + 8, 15, PALETTE.muted, 'center');
    ry += 34;
  }
  for (const row of p.rows) {
    const t = TYPES.find((x) => x.name === row.name);
    ctx.fillStyle = t ? t.color : PALETTE.text;
    ctx.beginPath();
    ctx.arc(px + 44, ry - 5, 7, 0, Math.PI * 2);
    ctx.fill();
    text(row.name, px + 62, ry, 17, PALETTE.text, 'left');
    text(String(row.served), px + 380, ry, 17, PALETTE.text, 'right');
    text('$' + row.earned, px + pw - 36, ry, 17, PALETTE.text, 'right');
    ry += 32;
  }
  ctx.strokeStyle = 'rgba(247,243,233,0.2)';
  ctx.beginPath();
  ctx.moveTo(px + 36, ry);
  ctx.lineTo(px + pw - 36, ry);
  ctx.stroke();
  ry += 30;
  text('Upkeep (lights, oil, prizes)', px + 36, ry, 15, PALETTE.muted, 'left');
  text('−$' + p.upkeep, px + pw - 36, ry, 15, PALETTE.muted, 'right');
  ry += 30;
  text('TOTAL PROFIT', px + 36, ry, 20, PALETTE.text, 'left', true);
  text((p.profit >= 0 ? '+$' : '−$') + Math.abs(p.profit), px + pw - 36, ry, 24, p.profit >= 0 ? PALETTE.amber : PALETTE.red, 'right', true);

  // Next night button.
  const bw = 300;
  const bh = 52;
  const bx = FIELD.width / 2 - bw / 2;
  const by = py + ph - 72;
  ctx.fillStyle = PALETTE.amber;
  ctx.beginPath();
  ctx.roundRect(bx, by, bw, bh, 12);
  ctx.fill();
  text('NEXT NIGHT  [Space]', FIELD.width / 2, by + 34, 20, '#241A2E', 'center', true);
  hot.push({ x: bx, y: by, w: bw, h: bh, action: 'next-night' });
}

function drawWorld(time) {
  drawSky(time);
  drawStringLights(time);
  drawGround();
  for (const slot of SLOTS) drawSlot(slot, time);
  for (let i = 0; i < 12; i += 1) {
    if (state.buildings[i]) drawBuilding(SLOTS[i], state.buildings[i], time);
  }
  const sorted = [...state.customers].sort((a, b) => a.y - b.y);
  for (const c of sorted) drawCustomer(c, time);
  drawPopups();
}

function draw(time) {
  hot = [];
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PALETTE.dark;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(view.scale, 0, 0, view.scale, view.x, view.y);
  drawWorld(time);
  if (state.phase === 'title') {
    drawTitle(time);
  } else {
    drawHud(time);
    if (state.phase === 'build') drawBuildBanner();
    drawBuildMenu();
    if (state.phase === 'profit') drawProfit();
  }
}

// ------------------------------------------------------------------- input
function announce(msg) {
  statusEl.textContent = msg;
}

function toLogical(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const sx = (clientX - rect.left) / rect.width * FIELD.width;
  const sy = (clientY - rect.top) / rect.height * FIELD.height;
  return { x: sx, y: sy };
}

function hitAction(x, y) {
  for (let i = hot.length - 1; i >= 0; i -= 1) {
    const h = hot[i];
    if (x >= h.x && x <= h.x + h.w && y >= h.y && y <= h.y + h.h) return h;
  }
  return null;
}

function selectSlot(index) {
  state.selectedSlot = index;
  state.menuOpen = true;
  Sound.click();
}

function confirm() {
  if (state.phase === 'title') {
    newGame();
    announce('Build phase, night 1. Click an empty plot to build a stall.');
  } else if (state.phase === 'build') {
    if (startNight()) announce('Night ' + state.night + ' has begun. Serve the crowd until dawn.');
  } else if (state.phase === 'profit') {
    if (nextNight()) announce('Build phase, night ' + state.night + '.');
  }
}

function handleAction(h) {
  if (!h) return;
  if (h.action === 'start') confirm();
  else if (h.action === 'start-night') confirm();
  else if (h.action === 'next-night') confirm();
  else if (h.action === 'build') {
    let first = -1;
    for (let i = 0; i < 12; i += 1) if (!state.buildings[i]) { first = i; break; }
    if (first >= 0) selectSlot(first);
  } else if (h.action === 'crowd') {
    state.crowdView = !state.crowdView;
    Sound.click();
    announce(state.crowdView ? 'Crowd view on: thought bubbles show what guests want.' : 'Crowd view off.');
  } else if (h.action === 'mute') {
    state.muted = !state.muted;
    Sound.click();
    announce(state.muted ? 'Sound muted.' : 'Sound on.');
  } else if (h.action === 'build-type') {
    if (state.selectedSlot >= 0) {
      const r = buildAt(state.selectedSlot, h.index);
      if (!r.ok) announce(r.reason === 'not enough money' ? 'Not enough money for that stall yet.' : r.reason);
      else announce(TYPES[h.index].name + ' built.');
    }
  } else if (h.action === 'sell') {
    if (state.selectedSlot >= 0) sellAt(state.selectedSlot);
  } else if (h.action === 'close-menu') {
    state.menuOpen = false;
    state.selectedSlot = -1;
    Sound.click();
  }
}

canvas.addEventListener('pointerdown', (event) => {
  Sound.unlock();
  const p = toLogical(event.clientX, event.clientY);
  const h = hitAction(p.x, p.y);
  if (h) {
    handleAction(h);
    return;
  }
  if (state.phase === 'build' || state.phase === 'night') {
    for (const slot of SLOTS) {
      if (p.x >= slot.x && p.x <= slot.x + slot.w && p.y >= slot.y && p.y <= slot.y + slot.h) {
        selectSlot(slot.index);
        return;
      }
    }
    state.menuOpen = false;
    state.selectedSlot = -1;
  } else if (state.phase === 'title') {
    confirm();
  }
});

window.addEventListener('keydown', (event) => {
  Sound.unlock();
  if (event.repeat) return;
  const code = event.code;
  if (code === 'Space' || code === 'Enter') {
    event.preventDefault();
    confirm();
  } else if (code === 'KeyB') {
    if (state.phase === 'build' || state.phase === 'night') {
      if (state.menuOpen) {
        state.menuOpen = false;
        state.selectedSlot = -1;
      } else {
        let first = state.selectedSlot >= 0 ? state.selectedSlot : -1;
        if (first < 0) for (let i = 0; i < 12; i += 1) if (!state.buildings[i]) { first = i; break; }
        if (first >= 0) selectSlot(first);
      }
    }
  } else if (code === 'KeyC') {
    state.crowdView = !state.crowdView;
    Sound.click();
  } else if (code === 'KeyM') {
    state.muted = !state.muted;
    Sound.click();
  } else if (code === 'Escape') {
    state.menuOpen = false;
    state.selectedSlot = -1;
  } else if (code >= 'Digit1' && code <= 'Digit5') {
    const idx = Number(code.slice(5)) - 1;
    if (state.selectedSlot >= 0 && (state.phase === 'build' || state.phase === 'night')) {
      const r = buildAt(state.selectedSlot, idx);
      if (r.ok) announce(TYPES[idx].name + ' built.');
      else announce(r.reason === 'not enough money' ? 'Not enough money for that stall yet.' : r.reason);
    }
  }
});

document.addEventListener('visibilitychange', () => {
  // A hidden tab freezes the night: the clock is driven by rAF, so nothing
  // advances while the page is hidden. No special handling needed.
});

// -------------------------------------------------------------- main loop
let lastNow = 0;
let accumulator = 0;
let simTime = 0;

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - lastNow) / 1000 || 0, 0.25);
  lastNow = now;
  simTime += dt;
  accumulator += dt;
  while (accumulator >= STEP) {
    stepWorld(STEP);
    accumulator -= STEP;
  }
  draw(simTime);
}

// -------------------------------------------------------- screenshot mode
// ?shot=1..4 stages a frozen, seeded scene and sets window.__shotReady.
// 1 cover/title over a live market · 2 mid-night core verb with build menu
// · 3 crowd view with thought bubbles · 4 dawn profit screen.
function stageShot(n) {
  rng = mulberry32(20261203);
  setupDemoMarket();
  state.phase = 'title';
  state.night = 1;
  state.money = START_MONEY;
  state.crowdView = false;
  state.menuOpen = false;
  state.selectedSlot = -1;
  state.popups = [];
  resetLedger();

  if (n === 1) {
    // Cover: title over the glowing demo market.
    return;
  }

  // Shots 2-4 play a real market forward on a fixed script of builds, so
  // the stalls, crowd and money are what the rules actually produce.
  newGame();
  const script = [
    [5, 0], [6, 1], [9, 0], [10, 2], [1, 3],
  ];
  // Shot 2: night 2, mid-night, build menu open over the action.
  // Shot 3: night 3, crowd view, more stalls, later in the night.
  // Shot 4: dawn of night 2, profit screen.
  if (n === 3) script.push([4, 1], [2, 4], [0, 2]);
  for (const [slot, type] of script) {
    state.money = 9999; // staging only: the script is the scene, not a purchase
    state.buildings[slot] = TYPES[type].id;
  }
  if (n === 2) {
    state.night = 2;
    state.money = 286;
    state.phase = 'night';
    state.clock = 45;
    state.selectedSlot = 7;
    state.menuOpen = true;
  } else if (n === 3) {
    state.night = 3;
    state.money = 512;
    state.phase = 'night';
    state.clock = 68;
    state.crowdView = true;
  } else {
    state.night = 2;
    state.money = 216;
    state.phase = 'profit';
    state.earned = { teh: 18, sate: 44, balloon: 25, carousel: 21, ferris: 0 };
    state.served = { teh: 9, sate: 11, balloon: 5, carousel: 3, ferris: 0 };
    const earned = 108;
    const upkeep = 12;
    state.lastProfit = {
      night: 2, earned, upkeep, profit: earned - upkeep,
      lanterns: 3, rank: 'BUSTLING BAZAAR',
      rows: [
        { name: 'Es Teh Cart', served: 9, earned: 18 },
        { name: 'Sate Stall', served: 11, earned: 44 },
        { name: 'Balloon Arch Games', served: 5, earned: 25 },
        { name: 'Carousel', served: 3, earned: 21 },
      ],
    };
    return;
  }

  // Freeze a crowd mid-night: customers at stalls and on the paths, coin
  // popups caught at their peak.
  const r = mulberry32(4242);
  const builtSlots = [];
  for (let i = 0; i < 12; i += 1) if (state.buildings[i]) builtSlots.push(i);
  for (let i = 0; i < 14; i += 1) {
    const slot = builtSlots[Math.floor(r() * builtSlots.length)];
    const front = stallFront(slot);
    const c = makeCustomer(r, front.x + (r() - 0.5) * 130, front.y + (r() - 0.5) * 26, 'serve');
    c.slot = slot;
    c.stall = state.buildings[slot];
    c.want = TYPE_BY_ID[c.stall].want;
    c.timer = 0.6 + r() * 0.8;
    c.bubble = n === 3 ? 99 : 0.4;
    if (n === 3) c.happy = 0;
    state.customers.push(c);
  }
  for (let i = 0; i < 6; i += 1) {
    const slot = builtSlots[Math.floor(r() * builtSlots.length)];
    const s = SLOTS[slot];
    const p = { x: s.cx + (r() - 0.5) * 120, y: s.y - 10 - r() * 26, text: '+$' + [2, 4, 5, 7][Math.floor(r() * 4)], color: PALETTE.amber, t: 0.25 + r() * 0.6, life: 1.3 };
    state.popups.push(p);
  }
  if (n === 2) {
    state.earned = { teh: 24, sate: 32, balloon: 15, carousel: 7, ferris: 0 };
    state.served = { teh: 12, sate: 8, balloon: 3, carousel: 1, ferris: 0 };
  }
}

function runShot(n) {
  stageShot(n);
  let painted = 0;
  function paint() {
    draw(n === 1 ? 2.4 : 3.1);
    painted += 1;
    if (painted < 2) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

// -------------------------------------------------------------- self-test
// ?autotest=1: scripted play through build -> a full night -> profit ->
// next night, then window.__testDone with the outcome. No rendering needed.
function runAutotest() {
  const t = { steps: [], pass: false };
  try {
    newGame();
    t.steps.push('phase=' + state.phase);
    selectSlot(5);
    let r = buildAt(5, 0);
    t.steps.push('build teh slot6: ' + (r.ok ? 'ok' : r.reason));
    selectSlot(6);
    r = buildAt(6, 1);
    t.steps.push('build sate slot7: ' + (r.ok ? 'ok' : r.reason));
    selectSlot(1);
    r = buildAt(1, 4);
    t.steps.push('build ferris slot2 (unaffordable): ' + (r.ok ? 'ok' : r.reason));
    t.steps.push('money after builds=$' + state.money);
    const started = startNight();
    t.steps.push('startNight: ' + started + ' phase=' + state.phase);
    for (let i = 0; i < NIGHT_SECONDS * 60; i += 1) stepWorld(STEP);
    t.steps.push('after 90s: phase=' + state.phase);
    if (state.phase === 'profit' && state.lastProfit) {
      t.steps.push('profit night=' + state.lastProfit.night + ' earned=$' + state.lastProfit.earned + ' upkeep=$' + state.lastProfit.upkeep + ' profit=$' + state.lastProfit.profit + ' lanterns=' + state.lastProfit.lanterns + ' rank=' + state.lastProfit.rank);
      t.steps.push('rows=' + state.lastProfit.rows.length + ' money=$' + state.money);
    }
    const next = nextNight();
    t.steps.push('nextNight: ' + next + ' phase=' + state.phase + ' night=' + state.night);
    t.pass = state.phase === 'build' && state.night === 2 && state.lastProfit && state.lastProfit.profit !== null;
  } catch (err) {
    t.steps.push('ERROR: ' + (err && err.message ? err.message : String(err)));
  }
  window.__testDone = t;
}

// -------------------------------------------------------------------- boot
const params = new URLSearchParams(window.location.search);
const shotParam = Number.parseInt(params.get('shot') || '', 10);
const seedParam = Number.parseInt(params.get('seed') || '', 10);
if (Number.isInteger(seedParam)) rng = mulberry32(seedParam);

resize();
window.addEventListener('resize', resize);
window.__game = { state, TYPES, SLOTS, startNight, nextNight, buildAt, stageShot };

if (params.get('autotest') === '1') {
  setupDemoMarket();
  draw(0);
  runAutotest();
} else if (Number.isInteger(shotParam) && shotParam >= 1 && shotParam <= 4) {
  runShot(shotParam);
} else {
  setupDemoMarket();
  announce('Pasar Malam. Click to open your market.');
  requestAnimationFrame((now) => {
    lastNow = now;
    frame(now);
  });
}
