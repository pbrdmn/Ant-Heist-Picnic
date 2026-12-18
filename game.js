'use strict';
/* =====================================================================
   ANT HEIST PICNIC — cross-stitch maze tower defense
   Single-theme rendering: the whole game is drawn on a coarse stitch
   grid where every "pixel" is an X-shaped cross-stitch on Aida fabric.
   Game logic below is theme-agnostic; all art lives in the sprite layer.
   ===================================================================== */

/* ------------------------------ helpers ------------------------------ */

const $ = (sel) => document.querySelector(sel);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// deterministic 0..1 hash for stitch jitter
function hash2(x, y) {
  let h = (x * 374761393 + y * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// lighten (+) / darken (-) a #rrggbb color by amount (-1..1)
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  if (amt >= 0) {
    r += (255 - r) * amt; g += (255 - g) * amt; b += (255 - b) * amt;
  } else {
    r *= 1 + amt; g *= 1 + amt; b *= 1 + amt;
  }
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}

/* ------------------------------ constants ------------------------------ */

const GRID = 11;          // rug tiles, indices 0..10
const ST = 20;            // stitches per tile
const S = 4;              // canvas pixels per stitch (internal resolution)
const TILE_PX = ST * S;   // 80 px per tile
const CANVAS_TILES = 13;  // rug + 1-tile grass border
const CANVAS_PX = CANVAS_TILES * TILE_PX; // 1040
// Food plates: a level carries 1, 2 or 3 plates; each plate holds 100 crumbs
// and shrinks as its own crumbs are bitten off.
const FOOD_SPOTS = {
  1: [[5, 5]],
  2: [[3, 5], [7, 5]],
  3: [[3, 5], [5, 5], [7, 5]],
};
function foodTilesFor(n) { return FOOD_SPOTS[n] || FOOD_SPOTS[1]; }
function isFoodTile(x, y) { return G.foods.some((f) => f.x === x && f.y === y); }
function totalFoodLeft() { return G.foods.reduce((s, f) => s + f.left, 0); }
function foodPct() { return Math.round((100 * totalFoodLeft()) / (G.foods.length * 100)); }
// Ants head for the plate they can reach soonest (A* steps; euclid + penalty
// when sealed, so climb targets still make sense).
function nearestFood(ant) {
  const sx = clamp(Math.floor(ant.x), 0, GRID - 1), sy = clamp(Math.floor(ant.y), 0, GRID - 1);
  let best = null, bd = Infinity;
  for (const f of G.foods) {
    if (f.left <= 0) continue;
    const p = findPath(sx, sy, f.x, f.y);
    const d = p ? p.length : Math.hypot(f.x + 0.5 - ant.x, f.y + 0.5 - ant.y) + 100;
    if (d < bd) { bd = d; best = f; }
  }
  return best || G.foods[0];
}

/* ------------------------------ enemy archetypes ------------------------------ */

// Base speeds in tiles/sec (slower pace so the maze reads clearly).
const ANT_TYPES = {
  black: { name: 'Black Garden Ant', hp: 60,  speed: 1.00, stick: 0.45, rock: 0.25, steal: 10 },
  sugar: { name: 'Sugar Ant (Scout)', hp: 35, speed: 1.50, stick: 0.45, rock: 0.25, steal: 5 },
  bull:  { name: 'Red Bull Ant',      hp: 180, speed: 0.60, stick: 0.90, rock: 0.50, steal: 25 },
};

/* ------------------------------ levels ------------------------------ */
// Waves are {type: count} maps; spawn queue is round-robin interleaved.

// Waves ramp up across the campaign: later levels add waves and heavier
// mixes so the per-wave crumb bank has to fund upgrades.
const LEVELS = [
  {
    name: 'Fairy Bread', edges: ['N'], foods: 1,
    pool: { sticks: 5, rocks: 3, leaves: 3 },
    waves: [
      { black: 8 },
      { black: 12, sugar: 4 },
    ],
  },
  {
    name: 'Iced VoVo', edges: ['N', 'E'], foods: 1,
    pool: { sticks: 6, rocks: 4, leaves: 4 },
    waves: [
      { black: 10, sugar: 4 },
      { black: 12, sugar: 4 },
      { black: 10, sugar: 6, bull: 2 },
    ],
  },
  {
    name: 'Lamington', edges: ['N', 'S'], foods: 1,
    pool: { sticks: 7, rocks: 5, leaves: 4 },
    waves: [
      { black: 14, sugar: 6 },
      { black: 12, bull: 4 },
      { black: 14, sugar: 8 },
      { black: 12, bull: 6 },
    ],
  },
  {
    name: 'Meat Pie', edges: ['N', 'E', 'W'], foods: 1,
    pool: { sticks: 8, rocks: 6, leaves: 5 },
    waves: [
      { black: 16, sugar: 8 },
      { black: 14, bull: 6 },
      { black: 10, sugar: 10, bull: 5 }, // 20 mixed + 5 bull
      { black: 18, sugar: 8, bull: 4 },
    ],
  },
  {
    name: 'Pavlova', edges: ['N', 'E', 'S', 'W'], foods: 1,
    pool: { sticks: 10, rocks: 7, leaves: 6 },
    waves: [
      { sugar: 20 },
      { black: 18, bull: 6 },
      { black: 12, sugar: 12, bull: 8 }, // 24 mixed + 8 bull
      { black: 20, sugar: 10, bull: 8 },
    ],
  },
  {
    name: 'Tim Tam', edges: ['N', 'E'], foods: 2,
    pool: { sticks: 10, rocks: 7, leaves: 6 },
    waves: [
      { black: 16, sugar: 8 },
      { black: 14, bull: 6 },
      { black: 18, sugar: 8, bull: 4 },
    ],
  },
  {
    name: 'Vegemite Roll', edges: ['N', 'E', 'S'], foods: 2,
    pool: { sticks: 11, rocks: 8, leaves: 6 },
    waves: [
      { black: 18, sugar: 8 },
      { black: 16, bull: 8 },
      { black: 20, sugar: 10, bull: 6 },
    ],
  },
  {
    name: 'Damper', edges: ['N', 'E', 'S', 'W'], foods: 2,
    pool: { sticks: 12, rocks: 9, leaves: 7 },
    waves: [
      { black: 20, sugar: 10, bull: 4 },
      { black: 18, bull: 10 },
      { black: 24, sugar: 12, bull: 8 },
    ],
  },
  {
    name: 'Anzac Biscuit', edges: ['N', 'E', 'S', 'W'], foods: 2,
    pool: { sticks: 13, rocks: 10, leaves: 7 },
    waves: [
      { black: 22, sugar: 12, bull: 6 },
      { black: 20, bull: 12 },
      { black: 26, sugar: 14, bull: 10 },
    ],
  },
  {
    name: 'Pavlova Supreme', edges: ['N', 'E', 'S', 'W'], foods: 3,
    pool: { sticks: 14, rocks: 11, leaves: 8 },
    waves: [
      { black: 24, sugar: 12, bull: 8 },
      { black: 22, bull: 14 },
      { black: 28, sugar: 16, bull: 12 },
      { black: 30, sugar: 18, bull: 14 },
    ],
  },
];

// Entry markers per edge (rug coordinates; -1 / 11 = grass border tiles).
const EDGE_MARKERS = {
  N: [[3, -1], [5, -1], [7, -1]],
  E: [[11, 3], [11, 5], [11, 7]],
  S: [[3, 11], [5, 11], [7, 11]],
  W: [[-1, 3], [-1, 5], [-1, 7]],
};
// Arrow direction pointing INTO the rug, per edge.
const EDGE_ARROW = { N: 1, E: 2, S: 3, W: 0 }; // rotation index (see sprites)

/* ------------------------------ towers ------------------------------ */
// Tiers are global per type (bought once in the shop, apply to all towers).
// Spray is a directional turret: it auto-aims at the closest ant in range and
// bursts in a cone sector toward it. T2 widens the cone; T3 double-bursts.

const TOWER_DEFS = {
  spray: {
    name: 'Bug Spray Can',
    tiers: [
      { dmg: 28, cd: 1.6, range: 3.0, half: 0.35, double: false }, // ~±20° narrow line
      { dmg: 34, cd: 1.6, range: 3.0, half: 0.61, double: false }, // ~±35° wider cone
      { dmg: 28, cd: 1.6, range: 3.0, half: 0.61, double: true },  // 2 x 28
    ],
  },
  candle: {
    name: 'Citronella Candle',
    tiers: [
      { dps: 16, r: 1.5 },
      { dps: 22, r: 1.5 },
      { dps: 22, r: 1.5, pulse: { dmg: 25, r: 2.9, cd: 4.0 } },
    ],
  },
  coil: {
    name: 'Mosquito Coil',
    tiers: [
      { dps: 8,  slow: 0.25, r: 2.9 },
      { dps: 11, slow: 0.40, r: 2.9 },
      { dps: 14, slow: 0.45, r: 3.5 },
    ],
  },
};
const TOWER_KINDS = ['spray', 'candle', 'coil'];

/* ------------------------------ shop ------------------------------ */

const SHOP_ITEMS = [
  {
    id: 'tongs', label: 'BBQ Tongs (1 charge)', price: 30,
    desc: 'Single-use. Zaps a dropped crumb back to the plate. Max 3 charges.',
    avail: (s) => s.tongs < 3,
    buy: (s) => { s.tongs += 1; },
    status: (s) => `${s.tongs}/3 charges`,
  },
  {
    id: 'candle', label: 'Citronella Candle', price: 90,
    desc: 'Unlock (or buy a 2nd). 16 DPS aura, 3x3. Max 2 candles.',
    avail: (s) => s.candleOwned < 2,
    buy: (s) => { s.candleOwned += 1; },
    status: (s) => `${s.candleOwned}/2 owned`,
  },
  {
    id: 'spray2', label: 'Bug Spray Tier 2', price: 100,
    desc: 'Wider cone (±35°), 34 dmg per burst.',
    avail: (s) => s.sprayTier === 1,
    buy: (s) => { s.sprayTier = 2; },
    status: (s) => `Tier ${s.sprayTier}`,
  },
  {
    id: 'spray3', label: 'Bug Spray Tier 3 (Gold Thread)', price: 160,
    desc: 'Double-burst: 2 x 28 dmg every 1.6s.',
    avail: (s) => s.sprayTier === 2,
    buy: (s) => { s.sprayTier = 3; },
    status: (s) => `Tier ${s.sprayTier}`,
  },
  {
    id: 'spray2nd', label: '2nd Bug Spray Can', price: 60,
    desc: 'A second spray can for the rug. Max 2 cans.',
    avail: (s) => s.sprayOwned < 2,
    buy: (s) => { s.sprayOwned += 1; },
    status: (s) => `${s.sprayOwned}/2 cans`,
  },
  {
    id: 'coil', label: 'Mosquito Coil', price: 150,
    desc: 'Unlock (or buy a 2nd). 8 DPS + 25% slow, 5x5. Max 2 coils.',
    avail: (s) => s.coilOwned < 2,
    buy: (s) => { s.coilOwned += 1; },
    status: (s) => `${s.coilOwned}/2 owned`,
  },
  {
    id: 'candle2', label: 'Candle Tier 2', price: 120,
    desc: 'Aura damage up to 22 DPS.',
    avail: (s) => s.candleOwned >= 1 && s.candleTier === 1,
    buy: (s) => { s.candleTier = 2; },
    status: (s) => `Tier ${s.candleTier}`,
  },
  {
    id: 'candle3', label: 'Candle Tier 3 (Gold Thread)', price: 180,
    desc: '22 DPS + 25 dmg heat pulse (5x5) every 4s.',
    avail: (s) => s.candleOwned >= 1 && s.candleTier === 2,
    buy: (s) => { s.candleTier = 3; },
    status: (s) => `Tier ${s.candleTier}`,
  },
  {
    id: 'coil2', label: 'Coil Tier 2', price: 120,
    desc: '11 DPS + 40% slow.',
    avail: (s) => s.coilOwned >= 1 && s.coilTier === 1,
    buy: (s) => { s.coilTier = 2; },
    status: (s) => `Tier ${s.coilTier}`,
  },
  {
    id: 'coil3', label: 'Coil Tier 3 (Gold Thread)', price: 180,
    desc: '14 DPS + 45% slow, 6x6 radius.',
    avail: (s) => s.coilOwned >= 1 && s.coilTier === 2,
    buy: (s) => { s.coilTier = 3; },
    status: (s) => `Tier ${s.coilTier}`,
  },
];

/* ------------------------------ persistent campaign state ------------------------------ */

const SAVE_KEY = 'antHeistPicnic.v1';

function defaultSave() {
  return {
    best: [null, null, null, null, null], // best food % per level (0..100)
    played: [false, false, false, false, false],
    crumbs: 0,                 // shop balance
    sprayOwned: 1, sprayTier: 1, // starter loadout: 1x Bug Spray Can, Tier 1
    candleOwned: 0, candleTier: 1,
    coilOwned: 0, coilTier: 1,
    tongs: 0,                  // consumable charges (persist between levels)
    waveBank: [0, 0, 0, 0, 0], // best cumulative crumbs banked per level
    heist: 0,                  // incremental permanent losses (crumbs carried off)
    muted: false,
    speed: 1,
  };
}

let save = defaultSave();

function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const hadHeist = typeof parsed.heist === 'number';
      save = Object.assign(defaultSave(), parsed);
      // basic sanity
      if (!Array.isArray(save.best) || save.best.length !== 5) save.best = [null, null, null, null, null];
      if (!Array.isArray(save.played) || save.played.length !== 5) save.played = [false, false, false, false, false];
      if (!Array.isArray(save.waveBank) || save.waveBank.length !== 5) save.waveBank = [0, 0, 0, 0, 0];
      // old saves: heist starts from the previous best-% formula
      if (!hadHeist) {
        save.heist = 0;
        for (let i = 0; i < 5; i++) {
          if (save.played[i] && save.best[i] !== null) save.heist += 100 - save.best[i];
        }
      }
    }
  } catch (e) {
    console.warn('Save load failed, using defaults', e);
    save = defaultSave();
  }
}

function persistSave() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch (e) { /* private mode etc. */ }
}

function resetSave() {
  save = defaultSave();
  persistSave();
}

// Ant Heist Meter: incremental — rises the moment a crumb is carried off the
// rug (unrecoverable), and falls when you beat your best end-% (redemption).
function heistTotal() {
  return Math.min(100, save.heist);
}

/* ------------------------------ game state ------------------------------ */

const G = {
  screen: 'menu',       // 'menu' | 'shop' | 'play'
  phase: 'setup',       // in play: 'setup' | 'wave'
  levelIndex: 0,
  waveIndex: 0,
  grid: [],             // 11x11 cells: null | item reference
  items: [],            // placed items
  inv: {},              // this-level inventory counts
  tongs: 0,             // tongs charges available this level
  selected: null,       // 'stick'|'rock'|'leaf'|'spray'|'candle'|'coil'|'snip'|'tongs'
  orient: 0,            // stick: 0 = horizontal, 1 = vertical
  foods: [],
  ants: [],
  crumbs: [],           // dropped crumbs {x, y (tile), size}
  effects: [],
  queue: [],            // pending spawns [{type}]
  spawnTimer: 0,
  spawnRR: 0,
  speed: 1,
  wavePaidThisPlay: 0,
  time: 0,
  hover: null,          // {x, y} rug tile under cursor
  mouse: null,          // {px, py} canvas pixels
  bgDirty: true,
  nextItemId: 1,
  waveActive: false,
};

/* ------------------------------ audio (procedural, Web Audio) ------------------------------ */

const A = {
  ctx: null, master: null,
  ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.4;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  },
  resume() { const c = this.ensure(); if (c && c.state === 'suspended') c.resume(); },
  gate() { return save.muted ? null : this.ensure(); },
  tone({ freq = 440, to = null, dur = 0.12, type = 'sine', vol = 0.25, at = 0 }) {
    const c = this.gate(); if (!c) return;
    const t0 = c.currentTime + at;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.03);
  },
  noise({ dur = 0.15, vol = 0.25, freq = 1200, q = 1, type = 'bandpass', at = 0 }) {
    const c = this.gate(); if (!c) return;
    const t0 = c.currentTime + at;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t0); src.stop(t0 + dur + 0.03);
  },
  thwip()      { this.noise({ dur: 0.09, vol: 0.3, freq: 1400, q: 2 }); this.tone({ freq: 520, to: 180, dur: 0.1, type: 'triangle', vol: 0.16 }); },
  snip()       { this.noise({ dur: 0.04, vol: 0.3, freq: 3000, q: 3, type: 'highpass' }); this.noise({ dur: 0.04, vol: 0.3, freq: 3400, q: 3, type: 'highpass', at: 0.07 }); },
  hiss()       { this.noise({ dur: 0.32, vol: 0.2, freq: 2600, q: 0.8 }); },
  clickClick() { this.tone({ freq: 1900, dur: 0.03, type: 'square', vol: 0.13 }); this.tone({ freq: 1500, dur: 0.03, type: 'square', vol: 0.13, at: 0.09 }); },
  bite()       { for (let i = 0; i < 3; i++) this.noise({ dur: 0.03, vol: 0.18, freq: 700 + i * 350, q: 2, at: i * 0.05 }); },
  pluck()      { this.tone({ freq: 540, to: 300, dur: 0.14, type: 'triangle', vol: 0.18 }); },
  horn()       { this.tone({ freq: 196, to: 294, dur: 0.4, type: 'triangle', vol: 0.18 }); },
  stash()      { this.tone({ freq: 300, to: 110, dur: 0.28, type: 'sawtooth', vol: 0.1 }); },
  win()        { [523, 659, 784, 1047].forEach((f, i) => this.tone({ freq: f, dur: 0.16, type: 'triangle', vol: 0.18, at: i * 0.13 })); },
  lose()       { [392, 330, 262, 196].forEach((f, i) => this.tone({ freq: f, dur: 0.22, type: 'triangle', vol: 0.18, at: i * 0.17 })); },
};

/* ------------------------------ sprites (cross-stitch pixel art) ------------------------------ */
// Every sprite is built on the stitch grid: one "pixel" = one X-stitch.

function makeCanvas(w, h) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  return cv;
}

// Draw one X-stitch at stitch-grid coords (x, y); scale = px per stitch.
// A solid thread base fills the cell first (so sprites read opaque, like real
// cross-stitch coverage), with the X strokes on top for stitch texture.
function stitch(c, x, y, color, scale = S, seed = 0) {
  const j = (hash2(x + seed * 131, y + seed * 197) - 0.5) * 0.16;
  c.fillStyle = shade(color, j * 0.5);
  c.fillRect(x * scale, y * scale, scale + 0.5, scale + 0.5);
  const k = (hash2(x * 5 + seed * 7, y * 3 + 11) - 0.5) * 0.3;
  c.strokeStyle = shade(color, k);
  c.lineWidth = Math.max(1, scale * 0.4);
  const p = scale * 0.12;
  c.beginPath();
  c.moveTo(x * scale + p, y * scale + p);
  c.lineTo((x + 1) * scale - p, (y + 1) * scale - p);
  c.moveTo((x + 1) * scale - p, y * scale + p);
  c.lineTo(x * scale + p, (y + 1) * scale - p);
  c.stroke();
}

// Render a string-array pixel map with a char->color palette.
function renderMap(map, pal) {
  const h = map.length, w = map[0].length;
  const cv = makeCanvas(w * S, h * S);
  const c = cv.getContext('2d');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = map[y][x];
      if (ch !== '.' && pal[ch]) stitch(c, x, y, pal[ch], S, x + y * 7);
    }
  }
  return cv;
}

// Light 3/4 perspective: give a sprite thickness by drawing its silhouette
// shifted down in dark thread beneath the top face. Only the strip below the
// sprite's bottom edge stays visible, reading as an object's side/depth.
function extrudeSprite(cv, depth) {
  if (depth <= 0) return cv;
  const out = makeCanvas(cv.width, cv.height + depth * S);
  const c = out.getContext('2d');
  const side = makeCanvas(cv.width, cv.height);
  const sc = side.getContext('2d');
  sc.drawImage(cv, 0, depth * S);
  sc.globalCompositeOperation = 'source-in';
  sc.fillStyle = 'rgba(42,30,22,0.92)';
  sc.fillRect(0, 0, side.width, side.height);
  c.drawImage(side, 0, 0);
  c.drawImage(cv, 0, 0);
  return out;
}

// extrusion depth (in stitches) per sprite key — keeps top faces anchored on
// their tile when the taller canvas is blitted
const EXTD = {};

// Rotate a square sprite canvas by k*90 degrees (keeps pixels aligned).
function rotateSprite(cv, k) {
  if (k % 4 === 0) return cv;
  const out = makeCanvas(cv.height, cv.width);
  const c = out.getContext('2d');
  c.translate(out.width / 2, out.height / 2);
  c.rotate(k * Math.PI / 2);
  c.drawImage(cv, -cv.width / 2, -cv.height / 2);
  return out;
}

// --- ant pixel maps (11x12 for black/sugar, 13x14 for bull) ---

const ANT_MAPS = {
  small: [
    [ // frame 0 — legs rows 5,7,9
      '..l.....l..',
      '...l...l...',
      '.hhhhhhhhh.',
      '.hhhhhhhhh.',
      '..hhhhhhh..',
      '..ltttttl..',
      '...ttttt...',
      '..laaaaal..',
      '...aaaaa...',
      '..laaaaal..',
      '...aaaaa...',
      '....aaa....',
    ],
    [ // frame 1 — legs rows 6,8,10
      '..l.....l..',
      '...l...l...',
      '.hhhhhhhhh.',
      '.hhhhhhhhh.',
      '..hhhhhhh..',
      '...ttttt...',
      '..ltttttl..',
      '...aaaaa...',
      '..laaaaal..',
      '...aaaaa...',
      '..laaaaal..',
      '....aaa....',
    ],
  ],
  bull: [
    [ // frame 0 — legs rows 6,8,10
      '...l.....l...',
      '....l...l....',
      '..hhhhhhhhh..',
      '..hhhhhhhhh..',
      '..hhhhhhhhh..',
      '...hhhhhhh...',
      '...ltttttl...',
      '....ttttt....',
      '...laaaaal...',
      '....aaaaa....',
      '...laaaaal...',
      '....aaaaa....',
      '...aaaaaaa...',
      '....aaaaa....',
    ],
    [ // frame 1 — legs rows 7,9,11
      '...l.....l...',
      '....l...l....',
      '..hhhhhhhhh..',
      '..hhhhhhhhh..',
      '..hhhhhhhhh..',
      '...hhhhhhh...',
      '....ttttt....',
      '...ltttttl...',
      '....aaaaa....',
      '...laaaaal...',
      '....aaaaa....',
      '...laaaaal...',
      '...aaaaaaa...',
      '....aaaaa....',
    ],
  ],
};

const ANT_PAL = {
  black: { h: '#4a4440', t: '#37322e', a: '#292421', l: '#191512' },
  sugar: { h: '#d9a441', t: '#c68f33', a: '#b07c2a', l: '#7a5218' },
  bull:  { h: '#b8452f', t: '#9c3624', a: '#82291b', l: '#571b10' },
};

// --- obstacles ---

function buildStickV() {
  const cv = makeCanvas(20 * S, 40 * S);
  const c = cv.getContext('2d');
  const wood = '#8a5a2b', dark = '#6b4423', light = '#a9743f';
  for (let y = 0; y < 40; y++) {
    const wob = Math.round(Math.sin(y * 0.33) * 0.9);
    stitch(c, 5 + wob, y, wood); stitch(c, 6 + wob, y, light);
    stitch(c, 7 + wob, y, wood); stitch(c, 8 + wob, y, dark);
    stitch(c, 11 - wob, y, dark); stitch(c, 12 - wob, y, wood);
    stitch(c, 13 - wob, y, light); stitch(c, 14 - wob, y, wood);
  }
  // binding cord + cross lashing
  for (let y = 17; y <= 22; y++) { stitch(c, 3, y, '#5a3a1d'); stitch(c, 16, y, '#5a3a1d'); }
  for (let i = 0; i < 5; i++) { stitch(c, 4 + i, 17 + i, '#c9a86a'); stitch(c, 15 - i, 17 + i, '#c9a86a'); }
  return cv;
}

function buildStickH() {
  const v = buildStickV();
  const cv = makeCanvas(40 * S, 20 * S);
  const c = cv.getContext('2d');
  c.translate(cv.width / 2, cv.height / 2);
  c.rotate(Math.PI / 2);
  c.drawImage(v, -v.width / 2, -v.height / 2);
  return cv;
}

function buildRock() {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const dx = (x - 9.5) / 7.2, dy = (y - 10.5) / 6.4;
      const r = dx * dx + dy * dy + (hash2(x, y) - 0.5) * 0.35;
      if (r < 1) {
        let col = '#8d8d8d';
        if (y < 7) col = '#a3a3a3';
        if (y > 13) col = '#7c7c7c';
        if (r > 0.7) col = '#6e6e6e';
        stitch(c, x, y, col);
      }
    }
  }
  return cv;
}

function buildLeaf() {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  for (let y = 3; y <= 17; y++) {
    const t = (y - 3) / 14;
    const half = Math.round(Math.sin(t * Math.PI) * 4);
    for (let x = 9 - half; x <= 10 + half; x++) {
      let col = '#4f9b3a';
      if (x === 9 || x === 10) col = '#79c25e';
      else if (x === 9 - half || x === 10 + half) col = '#3c7a2c';
      stitch(c, x, y, col);
    }
  }
  stitch(c, 9, 18, '#6b4423'); stitch(c, 10, 18, '#6b4423');
  return cv;
}

// --- towers ---

function buildSpray(tier) {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const P = { body: '#5b87a8', dark: '#3f6685', light: '#8fb4cf', cap: '#cfd4d8', capd: '#9aa0a4', label: '#f0e6d2', dot: '#C83E3B', gold: '#d4af37' };
  // nozzle + cap (facing UP = north base)
  for (let y = 1; y <= 3; y++) { stitch(c, 9, y, P.cap); stitch(c, 10, y, P.capd); }
  stitch(c, 8, 1, P.capd); stitch(c, 11, 1, P.capd);
  if (tier >= 2) { stitch(c, 8, 2, P.cap); stitch(c, 11, 2, P.cap); }
  // body rows 4..17, cols 6..13 with label band
  for (let y = 4; y <= 17; y++) {
    for (let x = 6; x <= 13; x++) {
      let col = P.body;
      if (x === 6) col = P.light;
      if (x === 13) col = P.dark;
      if (y >= 9 && y <= 13 && x >= 7 && x <= 12) col = P.label;
      stitch(c, x, y, col);
    }
  }
  stitch(c, 9, 11, P.dot); stitch(c, 10, 11, P.dot);
  if (tier >= 3) {
    for (let x = 6; x <= 13; x++) { stitch(c, x, 5, P.gold); stitch(c, x, 16, P.gold); }
    stitch(c, 9, 1, P.gold); stitch(c, 10, 1, P.gold);
  }
  return cv;
}

function buildCandle(tier) {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const wax = '#f2e3c2', waxd = '#d9c49a', flame = '#f5a623', flameIn = '#e8642c';
  const holder = '#8a5a2b', holderD = '#6b4423', gold = '#d4af37';
  // flame
  stitch(c, 9, 1, flame); stitch(c, 10, 1, flame);
  stitch(c, 9, 2, flameIn); stitch(c, 10, 2, flameIn);
  stitch(c, 8, 2, flame); stitch(c, 11, 2, flame);
  stitch(c, 9, 3, flameIn); stitch(c, 10, 3, flame);
  stitch(c, 9, 4, '#3A2F28'); // wick
  // wax column
  for (let y = 5; y <= 14; y++) {
    stitch(c, 8, y, waxd); stitch(c, 9, y, wax); stitch(c, 10, y, wax); stitch(c, 11, y, waxd);
  }
  // holder
  const hcol = tier >= 3 ? gold : holder;
  for (let y = 15; y <= 17; y++) {
    for (let x = 6; x <= 13; x++) stitch(c, x, y, y === 17 ? (tier >= 3 ? shade(gold, -0.25) : holderD) : hcol);
  }
  return cv;
}

function buildCoil(tier) {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const base = '#9aa0a4', baseD = '#7c8286';
  // base plate
  for (let y = 16; y <= 18; y++) {
    for (let x = 5; x <= 14; x++) stitch(c, x, y, y === 18 ? baseD : base);
  }
  // spiral
  const sp = tier >= 3 ? '#b39a3e' : '#7a8f6a';
  const spd = tier >= 3 ? '#8f7a2e' : '#5d7050';
  const steps = 90;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 5;
    const r = 6.2 - (i / steps) * 5.4;
    const x = Math.round(9.5 + Math.cos(a) * r);
    const y = Math.round(8.5 + Math.sin(a) * r * 0.8);
    if (x >= 0 && x < 20 && y >= 0 && y < 16) stitch(c, x, y, i % 3 === 0 ? spd : sp);
  }
  return cv;
}

// --- food plate (shrinks with remaining food), crumbs, arrows, tongs ---

const PLATE_SPRINKLES = [[-3, -2, '#e05a6a'], [2, -3, '#f2c14e'], [0, 1, '#7fb069'], [3, 2, '#e05a6a'], [-2, 3, '#f2c14e']];

// 3/4-view picnic plate: elliptical top face with a pedestal side, plus a
// raised food blob (own side wall, sprinkles on top) so the heist goal reads
// clearly at a glance.
function buildPlate(stage) {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const cx = 9.5, cy = 10.5;
  // plate top face (ellipse = perspective)
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const dx = (x - cx) / 8.6, dy = (y - cy) / 5.2;
      const d = dx * dx + dy * dy;
      if (d <= 1) stitch(c, x, y, d > 0.78 ? '#e0d4bd' : '#fff8ef');
    }
  }
  // pedestal side: two stitch rows under the disc silhouette
  for (let x = 1; x < 20; x++) {
    const t = (x - cx) / 8.6;
    if (Math.abs(t) > 0.98) continue;
    const yb = Math.round(cy + 5.2 * Math.sqrt(1 - t * t));
    for (let k = 1; k <= 2; k++) {
      if (yb + k < 20) stitch(c, x, yb + k, k === 2 ? '#c9bba1' : '#e0d4bd');
    }
  }
  // raised food blob: side wall first, then top face
  const r = 1 + stage * 1.02;
  const by = cy - 1.6;
  const ry = r * 0.62 + 0.3;
  for (let x = 1; x < 20; x++) {
    const t = (x - cx) / (r + 0.4);
    if (Math.abs(t) > 0.98) continue;
    const yb = Math.round(by + ry * Math.sqrt(1 - t * t));
    for (let k = 1; k <= 2; k++) {
      if (yb + k < 20) stitch(c, x, yb + k, '#d9c49a');
    }
  }
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const dx = (x - cx) / (r + 0.4), dy = (y - by) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1) stitch(c, x, y, d > 0.72 ? '#e8d9a8' : '#f7ecc8');
    }
  }
  // sprinkles sit on the blob's top face
  if (stage >= 3) {
    for (const [ox, oy, col] of PLATE_SPRINKLES) {
      const sy = Math.round(by + oy * 0.62);
      if (Math.hypot(ox / (r + 0.4), (sy - by) / ry) <= 0.8) {
        stitch(c, 9 + ox, sy, col); stitch(c, 10 + ox, sy, col);
      }
    }
  }
  return cv;
}

function buildCrumb(cls) {
  const cv = makeCanvas(10 * S, 10 * S);
  const c = cv.getContext('2d');
  const r = [1.7, 2.5, 3.3][cls];
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const d = Math.hypot(x - 4.5, y - 4.5);
      if (d <= r) stitch(c, x, y, d > r - 1 ? '#b98f43' : '#e0b96a');
    }
  }
  stitch(c, 4, 4, '#8a6a2e'); stitch(c, 5, 5, '#8a6a2e');
  return cv;
}

function crumbClass(size) { return size <= 7 ? 0 : size <= 14 ? 1 : 2; }

function buildArrow() {
  // base points EAST; rotate per edge
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const red = '#C83E3B', dark = '#8F2B21';
  for (let x = 3; x <= 11; x++) { stitch(c, x, 9, dark); stitch(c, x, 10, red); }
  for (let i = 0; i <= 4; i++) {
    const spread = 3 - i * 0.8;
    for (let y = Math.round(9.5 - spread); y <= Math.round(9.5 + spread); y++) {
      stitch(c, 12 + i, y, i === 4 ? dark : red);
    }
  }
  return cv;
}

function buildTongs(closed) {
  const cv = makeCanvas(20 * S, 20 * S);
  const c = cv.getContext('2d');
  const m = '#9aa4ab', md = '#6c757d';
  stitch(c, 9, 2, '#3A2F28'); stitch(c, 10, 2, '#3A2F28'); // hinge
  const spread = closed ? 1 : 4;
  for (let i = 0; i < 13; i++) {
    const y = 3 + i;
    stitch(c, 9 - Math.round((i / 13) * spread), y, i > 9 ? md : m);
    stitch(c, 10 + Math.round((i / 13) * spread), y, i > 9 ? md : m);
  }
  // grip pads
  const lx = 9 - spread, rx = 10 + spread;
  stitch(c, lx, 16, md); stitch(c, lx + 1, 16, md);
  stitch(c, rx - 1, 16, md); stitch(c, rx, 16, md);
  return cv;
}

/* --- atlas cache --- */

const atlas = new Map();
const shadowCache = new Map();

function spr(key, builder) {
  if (!atlas.has(key)) atlas.set(key, builder());
  return atlas.get(key);
}

// black silhouette version of a sprite for drop shadows
function shadowOf(key) {
  if (!shadowCache.has(key)) {
    const src = atlas.get(key);
    const cv = makeCanvas(src.width, src.height);
    const c = cv.getContext('2d');
    c.drawImage(src, 0, 0);
    c.globalCompositeOperation = 'source-in';
    c.fillStyle = 'rgba(30,22,16,1)';
    c.fillRect(0, 0, cv.width, cv.height);
    shadowCache.set(key, cv);
  }
  return shadowCache.get(key);
}

function buildAtlas() {
  for (const type of ['black', 'sugar', 'bull']) {
    const maps = ANT_MAPS[type === 'bull' ? 'bull' : 'small'];
    for (let f = 0; f < 2; f++) {
      const base = renderMap(maps[f], ANT_PAL[type]);
      // pre-rendered 90° rotations so ants face their travel direction with
      // pixel-perfect thread (no ragged arbitrary-angle rotation)
      atlas.set(`ant_${type}_${f}_0`, base);
      for (let face = 1; face <= 3; face++) atlas.set(`ant_${type}_${f}_${face}`, rotateSprite(base, face));
    }
  }
  // placed objects get a stitched side (thickness) for readability; leaves and
  // ants stay flat — they lie on / walk on the fabric
  const stickH = extrudeSprite(buildStickH(), 2); EXTD.stick0 = 2;
  const stickV = extrudeSprite(buildStickV(), 2); EXTD.stick1 = 2;
  atlas.set('stick0', stickH);
  atlas.set('stick1', stickV);
  atlas.set('rock', extrudeSprite(buildRock(), 3)); EXTD.rock = 3;
  spr('leaf', buildLeaf);
  for (let t = 1; t <= 3; t++) {
    const base = buildSpray(t);
    // rotate first, then extrude, so the side always sits at the bottom
    atlas.set(`spray_t${t}_0`, extrudeSprite(base, 2)); EXTD[`spray_t${t}_0`] = 2;
    for (let f = 1; f <= 3; f++) {
      atlas.set(`spray_t${t}_${f}`, extrudeSprite(rotateSprite(base, f), 2));
      EXTD[`spray_t${t}_${f}`] = 2;
    }
    atlas.set(`candle_t${t}`, extrudeSprite(buildCandle(t), 2)); EXTD[`candle_t${t}`] = 2;
    atlas.set(`coil_t${t}`, extrudeSprite(buildCoil(t), 2)); EXTD[`coil_t${t}`] = 2;
  }
  for (let s = 0; s <= 6; s++) spr(`plate_${s}`, () => buildPlate(s));
  for (let k = 0; k <= 2; k++) {
    atlas.set(`crumb_${k}`, extrudeSprite(buildCrumb(k), 1));
    EXTD[`crumb_${k}`] = 1;
  }
  const arrow = buildArrow();
  for (let r = 0; r < 4; r++) spr(`arrow_${r}`, () => rotateSprite(arrow, r));
  spr('tongs_0', () => buildTongs(false));
  spr('tongs_1', () => buildTongs(true));
}

// Fabric patterns for the static board (created against the bg context).
let patGrass = null, patCream = null, patRed = null;

function makeFabricPattern(base, tones) {
  const cell = S * 2;
  const cv = makeCanvas(cell, cell);
  const c = cv.getContext('2d');
  c.fillStyle = base;
  c.fillRect(0, 0, cell, cell);
  for (let sy = 0; sy < 2; sy++) {
    for (let sx = 0; sx < 2; sx++) {
      const tone = tones[Math.floor(hash2(sx * 3 + 1, sy * 5 + 2) * tones.length) % tones.length];
      stitch(c, sx, sy, tone, S, sx + sy * 2);
    }
  }
  // faint Aida weave grid
  c.strokeStyle = 'rgba(0,0,0,0.10)';
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(0.5, 0); c.lineTo(0.5, cell);
  c.moveTo(0, 0.5); c.lineTo(cell, 0.5);
  c.stroke();
  return bgCtx.createPattern(cv, 'repeat');
}

/* ------------------------------ board model ------------------------------ */

const inGrid = (x, y) => x >= 0 && y >= 0 && x < GRID && y < GRID;
const cellAt = (x, y) => (inGrid(x, y) ? G.grid[y][x] : null);
const kindAt = (x, y) => { const it = cellAt(x, y); return it ? it.kind : null; };

// A* passability: empty, gum leaf and the food tile are passable;
// sticks, rocks and towers are impassable. Off-rug tiles are open.
function passable(x, y) {
  if (!inGrid(x, y)) return true;
  const it = G.grid[y][x];
  return !it || it.kind === 'leaf';
}

function stickCells(x, y, orient) {
  return orient === 0 ? [[x, y], [x + 1, y]] : [[x, y], [x, y + 1]];
}

function itemCells(it) {
  if (it.kind === 'stick') return stickCells(it.x, it.y, it.orient);
  return [[it.x, it.y]];
}

function canPlaceAt(kind, x, y, orient) {
  if (!inGrid(x, y)) return false;
  if (kind === 'spray' || kind === 'candle' || kind === 'coil') {
    if (G.phase !== 'setup') return false; // towers: between waves only
  }
  if ((G.inv[kind] | 0) <= 0) return false;
  const cells = kind === 'stick' ? stickCells(x, y, orient) : [[x, y]];
  for (const [cx, cy] of cells) {
    if (!inGrid(cx, cy)) return false;
    if (isFoodTile(cx, cy)) return false; // the plates live there
    if (G.grid[cy][cx]) return false;
  }
  return true;
}

function placeItem(kind, x, y, orient) {
  const it = {
    id: G.nextItemId++, kind, x, y,
    orient: kind === 'stick' ? orient : 0,
    cd: 0, pulseCd: 0,
    aim: -Math.PI / 2, // spray default facing: north
  };
  G.items.push(it);
  for (const [cx, cy] of itemCells(it)) G.grid[cy][cx] = it;
  G.inv[kind]--;
  G.bgDirty = true;
  A.thwip();
  updateHUD();
  return it;
}

function removeItemAt(x, y) {
  const it = cellAt(x, y);
  if (!it) return false;
  if ((it.kind === 'spray' || it.kind === 'candle' || it.kind === 'coil') && G.phase !== 'setup') {
    toast('Towers can only be unpicked between waves.');
    return false;
  }
  for (const [cx, cy] of itemCells(it)) G.grid[cy][cx] = null;
  G.items.splice(G.items.indexOf(it), 1);
  G.inv[it.kind] = (G.inv[it.kind] | 0) + 1;
  G.bgDirty = true;
  A.snip();
  updateHUD();
  return true;
}

/* ------------------------------ pathfinding (4-directional A*) ------------------------------ */

function findPath(sx, sy, gx, gy) {
  if (!inGrid(sx, sy) || !inGrid(gx, gy)) return null;
  if (!passable(gx, gy)) return null;
  const N = GRID * GRID;
  const start = sy * GRID + sx, goal = gy * GRID + gx;
  const gScore = new Float64Array(N).fill(Infinity);
  const fScore = new Float64Array(N).fill(Infinity);
  const cameFrom = new Int16Array(N).fill(-1);
  const inOpen = new Uint8Array(N);
  const open = [start];
  inOpen[start] = 1;
  gScore[start] = 0;
  fScore[start] = Math.abs(sx - gx) + Math.abs(sy - gy);

  const DX = [1, -1, 0, 0], DY = [0, 0, 1, -1];
  while (open.length) {
    // pop lowest f (grid is tiny; linear scan is fine)
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (fScore[open[i]] < fScore[open[bi]]) bi = i;
    const cur = open.splice(bi, 1)[0];
    inOpen[cur] = 0;
    if (cur === goal) {
      // reconstruct
      const path = [];
      let n = cur;
      while (n !== -1) { path.push({ x: n % GRID, y: Math.floor(n / GRID) }); n = cameFrom[n]; }
      path.reverse();
      path.shift(); // drop the start tile
      return path;
    }
    const cx = cur % GRID, cy = Math.floor(cur / GRID);
    for (let d = 0; d < 4; d++) {
      const nx = cx + DX[d], ny = cy + DY[d];
      // routing is rug-only: never expand off-grid neighbours (an off-grid
      // index would also wrap around the flat array and fake a teleport edge)
      if (!inGrid(nx, ny)) continue;
      if (!passable(nx, ny)) continue;
      const ni = ny * GRID + nx;
      const tent = gScore[cur] + 1;
      if (tent < gScore[ni]) {
        cameFrom[ni] = cur;
        gScore[ni] = tent;
        fScore[ni] = tent + Math.abs(nx - gx) + Math.abs(ny - gy);
        if (!inOpen[ni]) { open.push(ni); inOpen[ni] = 1; }
      }
    }
  }
  return null; // sealed off
}

/* ------------------------------ ants ------------------------------ */

function antGoalTile(ant) {
  if (!ant.carrying) {
    const f = nearestFood(ant);
    return { x: f.x, y: f.y };
  }
  // Carriers run back the way they came: the rug tile they first stepped onto.
  if (ant.arrived) return { x: ant.arrived.x, y: ant.arrived.y };
  return { x: 5, y: 5 };
}

// CLIMB aim: sample the straight line to the goal in half-tile steps, skip any
// contiguous run of obstacle tiles ("the mass"), and aim at the first open tile
// beyond it — the open space nearest the food that the climb reaches. With no
// mass ahead, aim straight at the goal.
function climbAimPoint(ant, goalX, goalY) {
  const d = dist(ant.x, ant.y, goalX, goalY);
  if (d < 0.05) return { x: goalX, y: goalY };
  const steps = Math.max(4, Math.ceil(d * 2));
  let inMass = false;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const x = lerp(ant.x, goalX, t), y = lerp(ant.y, goalY, t);
    const tx = Math.floor(x), ty = Math.floor(y);
    if (!inGrid(tx, ty)) {
      if (inMass) return { x: tx + 0.5, y: ty + 0.5 };
      continue;
    }
    const k = kindAt(tx, ty);
    const blocked = k === 'stick' || k === 'rock' || k === 'spray' || k === 'candle' || k === 'coil';
    if (blocked) { inMass = true; continue; }
    if (inMass) return { x: tx + 0.5, y: ty + 0.5 };
  }
  return { x: goalX, y: goalY };
}

function escapeDirFor(g) {
  if (g.y === 0) return { dx: 0, dy: -1 };
  if (g.y === GRID - 1) return { dx: 0, dy: 1 };
  if (g.x === 0) return { dx: -1, dy: 0 };
  return { dx: 1, dy: 0 };
}

// Begin escaping through a rug-edge tile: align with the tile's centre on the
// cross axis so the carrier leaves through the middle of the same spot it
// arrived at (instead of grazing a tile boundary).
function enterEscape(ant, g) {
  ant.mode = 'ESCAPE';
  ant.escDir = escapeDirFor(g);
  if (ant.escDir.dy) ant.x = g.x + 0.5;
  else ant.y = g.y + 0.5;
}

// (Re)compute an ant's route. Called on spawn, on grid changes, and when a
// climbing ant steps off an obstacle onto open ground (commitment release).
function computeAntPath(ant) {
  const tx = Math.floor(ant.x), ty = Math.floor(ant.y);
  const onGrid = inGrid(tx, ty);
  const sx = clamp(tx, 0, GRID - 1), sy = clamp(ty, 0, GRID - 1);
  if (!passable(sx, sy)) { ant.mode = 'CLIMB'; ant.path = null; return; }
  const goal = antGoalTile(ant);
  const p = findPath(sx, sy, goal.x, goal.y);
  if (p) {
    ant.mode = 'PATH';
    // ants on the grass border enter straight through their own entry tile
    // first (no corner-cutting), so their arrival tile is the marker's tile
    ant.path = onGrid ? p : [{ x: sx, y: sy }, ...p];
    ant.wp = 0;
  } else { ant.mode = 'CLIMB'; ant.path = null; } // sealed: committed climb
}

function spawnAnt(type, marker) {
  const t = ANT_TYPES[type];
  // campaign pressure ramp: later levels field tougher, quicker ants
  const hpMult = 1 + G.levelIndex * 0.06;
  const spMult = 1 + G.levelIndex * 0.03;
  const ant = {
    type, hp: Math.round(t.hp * hpMult), maxhp: Math.round(t.hp * hpMult),
    speedScale: spMult,
    x: marker[0] + 0.5, y: marker[1] + 0.5,
    mode: 'PATH', path: null, wp: 0,
    carrying: 0,
    owner: 0, // which plate a carried crumb came from
    slowFactor: 0, slowUntil: 0,
    animT: Math.random() * 2, frame: 0,
    face: 2, // 0=N 1=E 2=S 3=W (dominant travel axis)
    lastTile: null,
    dead: false,
  };
  computeAntPath(ant);
  G.ants.push(ant);
}

function antSpeed(ant) {
  const t = ANT_TYPES[ant.type];
  let sp = t.speed * (ant.speedScale || 1);
  const tx = Math.floor(ant.x), ty = Math.floor(ant.y);
  const k = inGrid(tx, ty) ? kindAt(tx, ty) : null;
  if (k === 'rock') sp *= t.rock;
  else if (k === 'stick') sp *= t.stick;
  else if (k === 'leaf') sp *= 0.5; // gum leaves slow everyone down
  if (ant.carrying) sp *= 0.75;     // retreating carriers
  if (G.time < ant.slowUntil) sp *= 1 - ant.slowFactor;
  return sp;
}

function damageAnt(ant, dmg) {
  if (ant.dead) return;
  ant.hp -= dmg;
  addEffect({ kind: 'hit', x: ant.x, y: ant.y, t: 0, dur: 0.18 });
  if (ant.hp <= 0) killAnt(ant);
}

function killAnt(ant) {
  if (ant.dead) return;
  ant.dead = true;
  if (ant.carrying) dropCrumb(ant);
  addEffect({ kind: 'death', key: `ant_${ant.type}_${ant.frame}_${ant.face}`, x: ant.x, y: ant.y, carrying: ant.carrying, t: 0, dur: 0.4 });
  const i = G.ants.indexOf(ant);
  if (i >= 0) G.ants.splice(i, 1);
}

// A killed carrier drops its crumb on the exact tile it fell on.
function dropCrumb(ant) {
  const tx = clamp(Math.floor(ant.x), 0, GRID - 1);
  const ty = clamp(Math.floor(ant.y), 0, GRID - 1);
  G.crumbs.push({ x: tx, y: ty, size: ant.carrying, owner: ant.owner, taken: false });
  ant.carrying = 0;
  A.pluck();
}

function crumbAt(x, y) {
  return G.crumbs.find((c) => c.x === x && c.y === y && !c.taken) || null;
}

function bite(ant) {
  const t = ANT_TYPES[ant.type];
  const f = nearestFood(ant);
  const size = Math.min(t.steal, f.left);
  if (size <= 0) return;
  f.left -= size;
  ant.carrying = size;
  ant.owner = G.foods.indexOf(f);
  updateHUD(); // the food bar drops the instant a crumb is taken
  A.bite();
  addEffect({ kind: 'bite', x: ant.x, y: ant.y, from: { x: f.x + 0.5, y: f.y + 0.5 }, t: 0, dur: 0.35 });
  computeAntPath(ant); // now retreat toward the arrival tile
  if (totalFoodLeft() <= 0) endLevel();
}

// An ant has walked off the rug edge with a crumb: permanently lost —
// the Heist Meter rises right now.
function escapeAnt(ant) {
  ant.dead = true;
  save.heist += ant.carrying;
  persistSave();
  const i = G.ants.indexOf(ant);
  if (i >= 0) G.ants.splice(i, 1);
  A.stash();
  updateHUD();
}

function updateAnts(dt) {
  for (const ant of G.ants.slice()) {
    if (ant.dead) continue;
    const sp = antSpeed(ant);
    let move = sp * dt;
    const ox = ant.x, oy = ant.y;

    // leg animation cycles with actual movement
    ant.animT += move * 6;
    ant.frame = (ant.animT | 0) % 2;

    const tx = Math.floor(ant.x), ty = Math.floor(ant.y);
    const onGrid = inGrid(tx, ty);

    if (ant.mode === 'PATH' && ant.path) {
      // follow waypoints to the current goal
      let guard = 0;
      while (move > 0 && ant.wp < ant.path.length && guard++ < 8) {
        const wp = ant.path[ant.wp];
        const wx = wp.x + 0.5, wy = wp.y + 0.5;
        const d = dist(ant.x, ant.y, wx, wy);
        if (d <= move) {
          ant.x = wx; ant.y = wy; move -= d; ant.wp++;
        } else {
          ant.x += ((wx - ant.x) / d) * move;
          ant.y += ((wy - ant.y) / d) * move;
          move = 0;
        }
      }
      if (ant.wp >= ant.path.length) {
        // reached the goal tile (use post-move tile coords)
        const ptx = Math.floor(ant.x), pty = Math.floor(ant.y);
        if (!ant.carrying) {
          bite(ant); // the path ended on a food plate
        } else if (ant.carrying) {
          const g = antGoalTile(ant);
          if (g.x === ptx && g.y === pty) {
            enterEscape(ant, g);
            ant.path = null;
          } else {
            computeAntPath(ant);
          }
        } else {
          computeAntPath(ant);
        }
      }
    } else if (ant.mode === 'ESCAPE') {
      // straight off the rug, across the grass border and away
      ant.x += ant.escDir.dx * move;
      ant.y += ant.escDir.dy * move;
      if (ant.y < -0.6 || ant.y > GRID + 0.6 || ant.x < -0.6 || ant.x > GRID + 0.6) escapeAnt(ant);
    } else {
      // CLIMB: committed climb — cross the obstacle mass in front of us and
      // emerge into the open space nearest the food on its far side.
      const goal = antGoalTile(ant); // food plate (or arrival tile when carrying)
      const aim = climbAimPoint(ant, goal.x + 0.5, goal.y + 0.5);
      const d = dist(ant.x, ant.y, aim.x, aim.y);
      if (d > 0.0001) {
        ant.x += ((aim.x - ant.x) / d) * move;
        ant.y += ((aim.y - ant.y) / d) * move;
      }
      if (!ant.carrying) {
        const g = antGoalTile(ant);
        if (dist(ant.x, ant.y, g.x + 0.5, g.y + 0.5) < 0.3) bite(ant);
      } else if (ant.carrying) {
        // climbing carriers escape once they stand on their arrival tile
        // (climbing over it if the player walled it mid-retreat)
        const g = antGoalTile(ant);
        const ptx = Math.floor(ant.x), pty = Math.floor(ant.y);
        if (inGrid(ptx, pty) && ptx === g.x && pty === g.y) {
          enterEscape(ant, g);
        }
      }
      // Commitment rule: only re-evaluate when standing on open ground or a
      // gum leaf — never while mid-obstacle (prevents wall jitter / gate abuse).
      const ntx = Math.floor(ant.x), nty = Math.floor(ant.y);
      const nowTile = ntx + ',' + nty;
      if (inGrid(ntx, nty) && passable(ntx, nty) && nowTile !== ant.lastTile) {
        computeAntPath(ant);
      }
      ant.lastTile = nowTile;
    }

    // turn to face the dominant axis of travel when the direction changes
    const mdx = ant.x - ox, mdy = ant.y - oy;
    if (Math.abs(mdx) + Math.abs(mdy) > 1e-6) {
      ant.face = Math.abs(mdx) > Math.abs(mdy) ? (mdx > 0 ? 1 : 3) : (mdy > 0 ? 2 : 0);
    }

    // record the rug tile the ant first stepped onto — carriers exit here
    const px_ = Math.floor(ant.x), py_ = Math.floor(ant.y);
    if (!ant.arrived && inGrid(px_, py_)) ant.arrived = { x: px_, y: py_ };

    // crumb relay: an empty-handed ant stepping onto a dropped crumb picks it up
    if (!ant.carrying && inGrid(px_, py_)) {
      const cr = crumbAt(px_, py_);
      if (cr) {
        cr.taken = true;
        const ci = G.crumbs.indexOf(cr);
        if (ci >= 0) G.crumbs.splice(ci, 1);
        ant.carrying = cr.size;
        ant.owner = cr.owner | 0;
        A.pluck();
        computeAntPath(ant);
      }
    }
  }
  // tidy taken crumbs
  G.crumbs = G.crumbs.filter((c) => !c.taken);
}

// Re-path everyone when the rug changes (obstacles may move mid-wave).
function repathAll() {
  for (const ant of G.ants) {
    if (ant.dead) continue;
    const tx = Math.floor(ant.x), ty = Math.floor(ant.y);
    if (ant.mode === 'PATH' && !passable(tx, ty)) {
      ant.mode = 'CLIMB'; ant.path = null; // trapped under a freshly placed obstacle
    } else if (ant.mode === 'PATH') {
      computeAntPath(ant);
    }
    // CLIMB ants stay committed (re-evaluated by the commitment rule)
  }
}

/* ------------------------------ towers ------------------------------ */

function towerTier(kind) { return kind === 'spray' ? save.sprayTier : kind === 'candle' ? save.candleTier : save.coilTier; }

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return Math.abs(d);
}

// Is an ant inside the spray's aim sector (range + half-angle cone)?
function inSpraySector(ant, cx, cy, aim, tier) {
  const dx = ant.x - cx, dy = ant.y - cy;
  const d = Math.hypot(dx, dy);
  if (d > tier.range + 0.25) return false;
  if (d < 0.4) return true; // ant standing on the can itself
  return angleDiff(Math.atan2(dy, dx), aim) <= tier.half;
}

// Rug tiles covered by a sector — used for hover/preview highlights.
function sectorTiles(cx, cy, aim, half, range) {
  const tiles = [];
  for (let y = Math.floor(cy - range); y <= Math.ceil(cy + range); y++) {
    for (let x = Math.floor(cx - range); x <= Math.ceil(cx + range); x++) {
      if (!inGrid(x, y)) continue;
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const d = Math.hypot(dx, dy);
      if (d > range + 0.25) continue;
      if (d < 0.4 || angleDiff(Math.atan2(dy, dx), aim) <= half) tiles.push({ x, y });
    }
  }
  return tiles;
}

function updateTowers(dt) {
  for (const it of G.items) {
    if (it.kind === 'spray') {
      it.cd -= dt;
      if (it.cd <= 0) {
        const tier = TOWER_DEFS.spray.tiers[save.sprayTier - 1];
        const cx = it.x + 0.5, cy = it.y + 0.5;
        // aim at the closest ant in range, then burst toward it
        let best = null, bd = Infinity;
        for (const a of G.ants) {
          if (a.dead) continue;
          const d = dist(a.x, a.y, cx, cy);
          if (d <= tier.range && d < bd) { bd = d; best = a; }
        }
        if (best) {
          it.aim = Math.atan2(best.y - cy, best.x - cx);
          const hits = G.ants.filter((a) => !a.dead && inSpraySector(a, cx, cy, it.aim, tier));
          if (hits.length) {
            for (const a of hits) damageAnt(a, tier.dmg);
            if (tier.double) for (const a of hits.slice()) damageAnt(a, tier.dmg);
            addEffect({ kind: 'puff', x: cx, y: cy, aim: it.aim, half: tier.half, r: tier.range, t: 0, dur: 0.35 });
            A.hiss();
            it.cd = tier.cd;
          } else {
            it.cd = 0.1; // target slipped out of the sector; re-check soon
          }
        } else {
          it.cd = 0.1; // no targets in range
        }
      }
    } else if (it.kind === 'candle') {
      const tier = TOWER_DEFS.candle.tiers[towerTier('candle') - 1];
      const cx = it.x + 0.5, cy = it.y + 0.5;
      for (const a of G.ants.slice()) {
        if (!a.dead && dist(a.x, a.y, cx, cy) <= tier.r) damageAnt(a, tier.dps * dt);
      }
      if (tier.pulse) {
        it.pulseCd -= dt;
        if (it.pulseCd <= 0) {
          const inPulse = G.ants.filter((a) => !a.dead && dist(a.x, a.y, cx, cy) <= tier.pulse.r);
          if (inPulse.length) {
            for (const a of inPulse) damageAnt(a, tier.pulse.dmg);
            addEffect({ kind: 'ring', x: cx, y: cy, r: tier.pulse.r, t: 0, dur: 0.45 });
            A.hiss();
            it.pulseCd = tier.pulse.cd;
          } else {
            it.pulseCd = 0.2;
          }
        }
      }
    } else if (it.kind === 'coil') {
      const tier = TOWER_DEFS.coil.tiers[towerTier('coil') - 1];
      const cx = it.x + 0.5, cy = it.y + 0.5;
      for (const a of G.ants.slice()) {
        if (a.dead) continue;
        if (dist(a.x, a.y, cx, cy) <= tier.r) {
          damageAnt(a, tier.dps * dt);
          if (!a.dead) {
            if (a.slowFactor < tier.slow || G.time >= a.slowUntil) a.slowFactor = tier.slow;
            a.slowUntil = G.time + 0.35;
          }
        }
      }
    }
  }
}

/* ------------------------------ tongs ------------------------------ */

function useTongs(x, y) {
  if (G.tongs <= 0) { toast('No tongs charges left — buy more in the shop.'); return false; }
  const cr = crumbAt(x, y);
  if (!cr) { toast('Tongs only grab dropped crumbs — not live ants!'); return false; }
  G.tongs--;
  save.tongs = Math.max(0, save.tongs - 1);
  persistSave();
  cr.taken = true;
  const ci = G.crumbs.indexOf(cr);
  if (ci >= 0) G.crumbs.splice(ci, 1);
  const f = G.foods[cr.owner | 0] || G.foods[0]; // crumb back on its plate
  f.left = Math.min(100, f.left + cr.size);
  addEffect({ kind: 'tong', fx: cr.x + 0.5, fy: cr.y + 0.5, size: cr.size, from: { x: f.x + 0.5, y: f.y + 0.5 }, t: 0, dur: 0.5 });
  A.clickClick();
  updateHUD();
  return true;
}

/* ------------------------------ waves & level flow ------------------------------ */

function buildWaveQueue(waveDef) {
  const lists = Object.keys(waveDef).map((type) => ({ type, left: waveDef[type] }));
  const queue = [];
  let remaining = lists.reduce((s, l) => s + l.left, 0);
  while (remaining > 0) {
    for (const l of lists) {
      if (l.left > 0) { queue.push(l.type); l.left--; remaining--; }
    }
  }
  return queue;
}

function levelMarkers() {
  const level = LEVELS[G.levelIndex];
  const markers = [];
  for (const e of level.edges) markers.push(...EDGE_MARKERS[e]);
  return markers;
}

function startWave() {
  if (G.phase !== 'setup' || G.screen !== 'play') return;
  const level = LEVELS[G.levelIndex];
  if (G.waveIndex >= level.waves.length) return;
  G.phase = 'wave';
  G.waveActive = true;
  G.queue = buildWaveQueue(level.waves[G.waveIndex]);
  G.spawnTimer = 0.3;
  G.spawnRR = 0;
  A.horn();
  updateHUD();
}

function updateSpawns(dt) {
  if (!G.queue.length) return;
  G.spawnTimer -= dt;
  if (G.spawnTimer <= 0) {
    const type = G.queue.shift();
    const markers = levelMarkers();
    // ants always enter at the round-robin marker — even when its entry tile
    // is walled off they climb in rather than skipping the spawn
    const marker = markers[G.spawnRR % markers.length];
    G.spawnRR++;
    spawnAnt(type, marker);
    G.spawnTimer = 0.7;
  }
}

// After each wave: bank crumbs equal to the food % remaining at wave end.
// Cumulative high-water mark per level keeps replays from farming the shop.
function waveAward() {
  const li = G.levelIndex;
  const remaining = foodPct();
  const cum = G.wavePaidThisPlay + remaining;
  const pay = Math.max(0, cum - (save.waveBank[li] | 0));
  save.waveBank[li] = Math.max(save.waveBank[li] | 0, cum);
  G.wavePaidThisPlay = cum;
  save.crumbs += pay;
  persistSave();
  updateHUD();
  if (pay > 0) {
    A.win();
    toast(`Wave cleared — +${pay} crumbs banked (${remaining}% food remaining).`);
  } else {
    A.pluck();
    toast(`Wave cleared — ${remaining}% food remaining (best cumulative bank: ${save.waveBank[li]}).`);
  }
}

function checkWaveEnd() {
  if (G.phase !== 'wave') return;
  if (G.queue.length === 0 && G.ants.length === 0) {
    G.waveActive = false;
    waveAward();
    G.waveIndex++;
    const level = LEVELS[G.levelIndex];
    if (G.waveIndex >= level.waves.length) {
      endLevel();
    } else {
      G.phase = 'setup';
      toast(`Wave ${G.waveIndex + 1} of ${level.waves.length} incoming — re-arrange the rug!`);
      A.pluck();
      updateHUD();
    }
  }
}

function beginLevel(li) {
  G.levelIndex = li;
  G.waveIndex = 0;
  G.phase = 'setup';
  G.screen = 'play';
  G.grid = Array.from({ length: GRID }, () => Array(GRID).fill(null));
  G.items = [];
  G.ants = [];
  G.crumbs = [];
  G.effects = [];
  G.queue = [];
  G.foods = foodTilesFor(LEVELS[li].foods || 1).map(([x, y]) => ({ x, y, max: 100, left: 100 }));
  G.waveActive = false;
  G.selected = null;
  G.orient = 0;
  G.nextItemId = 1;
  const level = LEVELS[li];
  // inventory keys match item kinds (stick/rock/leaf/spray/candle/coil)
  G.inv = {
    stick: level.pool.sticks,
    rock: level.pool.rocks,
    leaf: level.pool.leaves,
    spray: save.sprayOwned,
    candle: save.candleOwned,
    coil: save.coilOwned,
  };
  G.tongs = save.tongs;
  G.wavePaidThisPlay = 0;
  G.bgDirty = true;
  buildTray();
  updateHUD();
  closeModal();
  toast(`${level.name}: place your defences, then press READY.`);
}

function endLevel() {
  if (G.screen !== 'play') return;
  // crumbs still on the rug (or on cleared carriers' backs) were never
  // permanently lost — they go home to their plate; only carried-off
  // crumbs feed the heist
  for (const cr of G.crumbs) {
    const f = G.foods[cr.owner | 0] || G.foods[0];
    f.left = Math.min(f.max, f.left + cr.size);
  }
  for (const a of G.ants) {
    if (a.carrying) {
      const f = G.foods[a.owner | 0] || G.foods[0];
      f.left = Math.min(f.max, f.left + a.carrying);
    }
  }
  G.crumbs = [];
  G.ants = [];
  G.queue = [];
  G.phase = 'setup';
  G.waveActive = false;

  const li = G.levelIndex;
  const pct = foodPct();
  const prev = save.best[li] === null ? 0 : save.best[li];
  const gain = Math.max(0, pct - prev); // high-water mark replay rule
  save.best[li] = Math.max(prev, pct);
  save.played[li] = true;
  // crumbs were banked per wave; beating your best end-% reclaims heist
  save.heist = Math.max(0, save.heist - gain);
  persistSave();

  const heist = heistTotal();
  updateHUD();
  if (heist >= 100) { A.lose(); showGameOverModal(); }
  else if (pct >= 60) { A.win(); showLevelEndModal(pct, gain, prev); }
  else { A.lose(); showLevelEndModal(pct, gain, prev); }
}

/* ------------------------------ canvas & coordinate helpers ------------------------------ */

const canvas = $('#board');
const ctx = canvas.getContext('2d');
canvas.width = CANVAS_PX;
canvas.height = CANVAS_PX;
ctx.imageSmoothingEnabled = false;

const bg = makeCanvas(CANVAS_PX, CANVAS_PX);
const bgCtx = bg.getContext('2d');
bgCtx.imageSmoothingEnabled = false;

// continuous rug-tile coords -> canvas px (the +1 accounts for the grass border)
const contPx = (x, y) => ({ x: (x + 1) * TILE_PX, y: (y + 1) * TILE_PX });
const tileCenterPx = (tx, ty) => ({ x: (tx + 1.5) * TILE_PX, y: (ty + 1.5) * TILE_PX });

function drawSpr(key, cx, cy, opts = {}) {
  const img = atlas.get(key);
  if (!img) return;
  const scale = opts.scale || 1;
  const w = img.width * scale, h = img.height * scale;
  // quantize to the stitch grid for the chunky pixel feel; raised sprites are
  // shifted up by half their extrusion so the top face stays on the tile
  const dep = EXTD[key] || 0;
  const x = Math.round((cx - w / 2) / S) * S;
  const y = Math.round((cy - h / 2) / S) * S - (dep / 2) * S;
  const alpha = opts.alpha === undefined ? 1 : opts.alpha;
  if (opts.shadow) {
    const sh = shadowOf(key);
    ctx.globalAlpha = alpha * (opts.shadowAlpha || 0.2);
    ctx.drawImage(sh, x + (opts.shadowDx || 0) * S, y + (opts.shadowDy || 1) * S, w, h);
  }
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, x, y, w, h);
  ctx.globalAlpha = 1;
}

function markersWithEdges() {
  const out = [];
  for (const e of LEVELS[G.levelIndex].edges) {
    for (const [x, y] of EDGE_MARKERS[e]) out.push({ x, y, edge: e });
  }
  return out;
}

/* ------------------------------ effects ------------------------------ */

function buildPuff() {
  const cv = makeCanvas(4 * S, 4 * S);
  const c = cv.getContext('2d');
  const pts = [[1, 1, '#ffffff'], [2, 1, '#e8e8e8'], [1, 2, '#e8e8e8'], [2, 2, '#ffffff'], [0, 0, '#d9d9d9'], [3, 3, '#d9d9d9']];
  for (const [x, y, col] of pts) stitch(c, x, y, col);
  return cv;
}

function buildEmber() {
  const cv = makeCanvas(2 * S, 2 * S);
  const c = cv.getContext('2d');
  stitch(c, 0, 0, '#f5a623'); stitch(c, 1, 0, '#e8642c');
  stitch(c, 0, 1, '#e8642c'); stitch(c, 1, 1, '#f5a623');
  return cv;
}

function buildHitSpark() {
  const cv = makeCanvas(2 * S, 2 * S);
  const c = cv.getContext('2d');
  stitch(c, 0, 0, '#fff8d0'); stitch(c, 1, 0, '#ffffff');
  stitch(c, 0, 1, '#ffffff'); stitch(c, 1, 1, '#fff8d0');
  return cv;
}

function addEffect(e) {
  e.id = (Math.random() * 100000) | 0;
  G.effects.push(e);
}

function updateEffects(dt) {
  for (const e of G.effects) e.t += dt;
  G.effects = G.effects.filter((e) => e.t < e.dur);
}

function renderEffects() {
  for (const e of G.effects) {
    const k = clamp(1 - e.t / e.dur, 0, 1);
    const prog = clamp(e.t / e.dur, 0, 1);
    if (e.kind === 'puff') {
      // directional burst: puffs fly outward inside the aim sector
      const n = 14;
      for (let i = 0; i < n; i++) {
        const a = e.aim + (hash2(i, e.id % 31) - 0.5) * 2 * e.half;
        const rr = e.r * (0.2 + 0.8 * prog);
        const px = e.x + Math.cos(a) * rr + (hash2(i + 5, e.id % 57) - 0.5) * 0.3;
        const py = e.y + Math.sin(a) * rr + (hash2(i + 9, e.id % 89) - 0.5) * 0.3;
        drawSpr('puff', contPx(px, py).x, contPx(px, py).y, { alpha: k * 0.9, scale: 1 + prog * 0.7 });
      }
    } else if (e.kind === 'ring') {
      const r = e.r * (0.35 + 0.65 * prog);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const px = e.x + Math.cos(a) * r, py = e.y + Math.sin(a) * r;
        drawSpr('ember', contPx(px, py).x, contPx(px, py).y, { alpha: k });
      }
    } else if (e.kind === 'hit') {
      for (let p = 0; p < 3; p++) {
        const ox = (hash2(p * 31, e.id % 131) - 0.5) * 0.5;
        const oy = (hash2(p * 17, (e.id % 313) + 2) - 0.5) * 0.5;
        const px = e.x + ox, py = e.y + oy;
        drawSpr('hitSpark', contPx(px, py).x, contPx(px, py).y, { alpha: k });
      }
    } else if (e.kind === 'death') {
      drawSpr(e.key, contPx(e.x, e.y).x, contPx(e.x, e.y).y, { alpha: k * 0.75 });
      for (let p = 0; p < 4; p++) {
        const a = (p / 4) * Math.PI * 2 + 0.4;
        const d = 0.25 + prog * 0.5;
        const px = e.x + Math.cos(a) * d, py = e.y + Math.sin(a) * d;
        drawSpr('hitSpark', contPx(px, py).x, contPx(px, py).y, { alpha: k });
      }
    } else if (e.kind === 'bite') {
      const x = lerp(e.from.x, e.x, prog);
      const y = lerp(e.from.y, e.y, prog) - Math.sin(prog * Math.PI) * 0.5;
      drawSpr('crumb_1', contPx(x, y).x, contPx(x, y).y, {});
    } else if (e.kind === 'tong') {
      const x = lerp(e.fx, e.from.x, prog);
      const y = lerp(e.fy, e.from.y, prog) - Math.sin(prog * Math.PI) * 0.9;
      drawSpr(`crumb_${crumbClass(e.size)}`, contPx(x, y).x, contPx(x, y).y, {});
      if (prog < 0.6) drawSpr('tongs_1', contPx(e.fx, e.fy).x, contPx(e.fx, e.fy).y, {});
    }
  }
}

/* ------------------------------ static board render ------------------------------ */

function itemSpriteKey(it) {
  if (it.kind === 'stick') return `stick${it.orient}`;
  if (it.kind === 'rock') return 'rock';
  if (it.kind === 'leaf') return 'leaf';
  if (it.kind === 'spray') return `spray_t${save.sprayTier}_0`;
  if (it.kind === 'candle') return `candle_t${save.candleTier}`;
  if (it.kind === 'coil') return `coil_t${save.coilTier}`;
  return 'rock';
}

function itemCenter(it) {
  if (it.kind === 'stick') {
    return it.orient === 0 ? { x: it.x + 1, y: it.y + 0.5 } : { x: it.x + 0.5, y: it.y + 1 };
  }
  return { x: it.x + 0.5, y: it.y + 0.5 };
}

function renderStatic() {
  const c = bgCtx;
  c.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
  // grass border
  c.fillStyle = patGrass;
  c.fillRect(0, 0, CANVAS_PX, CANVAS_PX);
  // gingham rug
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      c.fillStyle = (x + y) % 2 === 0 ? patCream : patRed;
      c.fillRect((x + 1) * TILE_PX, (y + 1) * TILE_PX, TILE_PX, TILE_PX);
    }
  }
  // stitched seam around the rug
  c.strokeStyle = 'rgba(58,47,40,0.5)';
  c.lineWidth = 2;
  c.setLineDash([6, 5]);
  c.strokeRect(TILE_PX + 1, TILE_PX + 1, GRID * TILE_PX - 2, GRID * TILE_PX - 2);
  c.setLineDash([]);
  // placed items (with soft drop shadows onto the fabric)
  for (const it of G.items) {
    const key = itemSpriteKey(it);
    const img = atlas.get(key);
    if (!img) continue;
    const ctr = itemCenter(it);
    const p = contPx(ctr.x, ctr.y);
    const dep = EXTD[key] || 0;
    const x = Math.round((p.x - img.width / 2) / S) * S;
    const y = Math.round((p.y - img.height / 2) / S) * S - (dep / 2) * S;
    c.globalAlpha = 0.18;
    c.drawImage(shadowOf(key), x + S, y + 2 * S, img.width, img.height);
    c.globalAlpha = 1;
    c.drawImage(img, x, y);
  }
  G.bgDirty = false;
}

/* ------------------------------ dynamic render ------------------------------ */

function renderArrows() {
  for (const m of markersWithEdges()) {
    const p = tileCenterPx(m.x, m.y);
    drawSpr(`arrow_${EDGE_ARROW[m.edge]}`, p.x, p.y, { alpha: 0.95 });
  }
}

function renderAnts() {
  const sorted = G.ants.slice().sort((a, b) => a.y - b.y);
  for (const ant of sorted) {
    const climbing = ant.mode === 'CLIMB';
    const key = `ant_${ant.type}_${ant.frame}_${ant.face}`;
    const p = contPx(ant.x, ant.y);
    if (climbing) {
      drawSpr(key, p.x, p.y, { scale: 1.15, shadow: true, shadowAlpha: 0.3, shadowDx: 1, shadowDy: 2 });
    } else {
      drawSpr(key, p.x, p.y, { shadow: true, shadowAlpha: 0.16, shadowDy: 1 });
    }
    if (ant.carrying) {
      drawSpr(`crumb_${crumbClass(ant.carrying)}`, p.x, p.y - 0.22 * TILE_PX, { scale: 0.9 });
    }
    if (ant.hp < ant.maxhp) {
      const bw = 9 * S, bh = S;
      const bx = p.x - bw / 2, by = p.y - 8.5 * S;
      ctx.fillStyle = 'rgba(30,22,16,0.7)';
      ctx.fillRect(bx - 1, by - 1, bw + 2, bh + 2);
      const f = clamp(ant.hp / ant.maxhp, 0, 1);
      ctx.fillStyle = f > 0.5 ? '#59a844' : f > 0.25 ? '#f2c14e' : '#C83E3B';
      ctx.fillRect(bx, by, bw * f, bh);
    }
  }
}

function highlightTile(x, y, color) {
  if (!inGrid(x, y)) return;
  ctx.fillStyle = color;
  ctx.fillRect((x + 1) * TILE_PX, (y + 1) * TILE_PX, TILE_PX, TILE_PX);
}

function highlightRadius(cx, cy, r, color) {
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (!inGrid(x, y)) continue;
      if (dist(x + 0.5, y + 0.5, cx, cy) <= r + 0.001) highlightTile(x, y, color);
    }
  }
}

function highlightTowerArea(it) {
  if (it.kind === 'spray') {
    const tier = TOWER_DEFS.spray.tiers[save.sprayTier - 1];
    for (const t of sectorTiles(it.x + 0.5, it.y + 0.5, it.aim, tier.half, tier.range)) {
      highlightTile(t.x, t.y, 'rgba(255,255,255,0.22)');
    }
  } else {
    const def = it.kind === 'candle'
      ? TOWER_DEFS.candle.tiers[towerTier('candle') - 1]
      : TOWER_DEFS.coil.tiers[towerTier('coil') - 1];
    highlightRadius(it.x + 0.5, it.y + 0.5, def.r, 'rgba(255,255,255,0.16)');
  }
}

function renderPreview() {
  if (G.screen !== 'play' || !G.hover) return;
  const h = G.hover;
  const sel = G.selected;

  if (!sel || sel === 'snip') {
    const it = cellAt(h.x, h.y);
    if (it && (it.kind === 'spray' || it.kind === 'candle' || it.kind === 'coil')) highlightTowerArea(it);
    if (sel === 'snip' && it) highlightTile(h.x, h.y, 'rgba(200,62,59,0.3)');
    return;
  }

  if (sel === 'tongs') {
    if (crumbAt(h.x, h.y)) highlightTile(h.x, h.y, 'rgba(212,175,55,0.35)');
    if (G.mouse) drawSpr(`tongs_${((G.time * 5) | 0) % 2}`, G.mouse.px, G.mouse.py, { alpha: 0.9 });
    return;
  }

  // placeable item: ghost + footprint + range/cone preview
  const cells = sel === 'stick' ? stickCells(h.x, h.y, G.orient) : [[h.x, h.y]];
  const ok = canPlaceAt(sel, h.x, h.y, G.orient);
  for (const [cx, cy] of cells) highlightTile(cx, cy, ok ? 'rgba(255,255,255,0.35)' : 'rgba(200,62,59,0.4)');

  const key = sel === 'stick' ? `stick${G.orient}`
    : sel === 'spray' ? `spray_t${save.sprayTier}_0`
    : sel === 'candle' ? `candle_t${save.candleTier}`
    : sel === 'coil' ? `coil_t${save.coilTier}`
    : sel;
  const center = sel === 'stick'
    ? (G.orient === 0 ? { x: h.x + 1, y: h.y + 0.5 } : { x: h.x + 0.5, y: h.y + 1 })
    : { x: h.x + 0.5, y: h.y + 0.5 };
  const p = contPx(center.x, center.y);
  drawSpr(key, p.x, p.y, { alpha: 0.6 });

  if (sel === 'spray') {
    const tier = TOWER_DEFS.spray.tiers[save.sprayTier - 1];
    for (const t of sectorTiles(h.x + 0.5, h.y + 0.5, -Math.PI / 2, tier.half, tier.range)) {
      highlightTile(t.x, t.y, 'rgba(255,255,255,0.25)');
    }
  } else if (sel === 'candle' || sel === 'coil') {
    const tier = towerTier(sel);
    const def = sel === 'candle' ? TOWER_DEFS.candle.tiers[tier - 1] : TOWER_DEFS.coil.tiers[tier - 1];
    highlightRadius(h.x + 0.5, h.y + 0.5, def.r, 'rgba(255,255,255,0.18)');
  }
}

function renderFrame() {
  ctx.drawImage(bg, 0, 0);
  if (G.screen !== 'play') return;
  if (G.phase === 'setup') renderArrows();
  // food plates (each shrinks as its own crumbs are bitten off)
  for (const f of G.foods) {
    const stage = clamp(Math.round((f.left / f.max) * 6), 0, 6);
    const fp = contPx(f.x + 0.5, f.y + 0.5);
    drawSpr(`plate_${stage}`, fp.x, fp.y, { shadow: true, shadowAlpha: 0.15, shadowDy: 1 });
  }
  for (const cr of G.crumbs) {
    const cp = tileCenterPx(cr.x, cr.y);
    drawSpr(`crumb_${crumbClass(cr.size)}`, cp.x, cp.y, { shadow: true, shadowAlpha: 0.15, shadowDy: 1 });
  }
  renderAnts();
  renderEffects();
  renderPreview();
}

/* ------------------------------ input ------------------------------ */

function canvasTileFromEvent(ev) {
  const rect = canvas.getBoundingClientRect();
  const scale = CANVAS_PX / rect.width;
  const px = (ev.clientX - rect.left) * scale;
  const py = (ev.clientY - rect.top) * scale;
  return { px, py, tx: Math.floor(px / TILE_PX - 1), ty: Math.floor(py / TILE_PX - 1) };
}

function selectItem(kind) {
  if (G.screen !== 'play') return;
  if (G.selected === kind) { G.selected = null; updateHUD(); return; }
  if (kind === 'snip') { G.selected = 'snip'; updateHUD(); return; }
  const count = kind === 'tongs' ? G.tongs : (G.inv[kind] | 0);
  if (count <= 0) {
    toast(kind === 'tongs' ? 'No tongs charges — buy some in the shop.' : 'None left in the tray.');
    G.selected = null;
  } else {
    G.selected = kind;
    if (kind === 'stick') G.orient = 0;
  }
  updateHUD();
}

function rotateSel() {
  if (G.screen !== 'play') return;
  if (G.selected === 'stick') G.orient = G.orient ? 0 : 1;
  else { toast('That item doesn\'t rotate.'); return; }
  A.thwip();
  updateHUD();
}

function toggleMute() {
  save.muted = !save.muted;
  persistSave();
  if (!save.muted) { A.resume(); A.pluck(); }
  updateHUD();
}

canvas.addEventListener('pointerdown', (ev) => {
  A.resume();
  if (G.screen !== 'play' || modalOpen()) return;
  const { px, py, tx, ty } = canvasTileFromEvent(ev);
  G.mouse = { px, py };
  G.hover = inGrid(tx, ty) ? { x: tx, y: ty } : null;
  if (ev.button === 2) { // right-click = snip tool
    if (inGrid(tx, ty)) removeItemAt(tx, ty);
    return;
  }
  if (ev.button !== 0 || !inGrid(tx, ty)) return;
  const sel = G.selected;
  if (sel === 'tongs') { useTongs(tx, ty); return; }
  if (sel === 'snip') { removeItemAt(tx, ty); return; }
  if (!sel) return;
  if (!canPlaceAt(sel, tx, ty, G.orient)) {
    if ((sel === 'spray' || sel === 'candle' || sel === 'coil') && G.phase !== 'setup') {
      toast('Towers can only be placed between waves.');
    } else if ((G.inv[sel] | 0) <= 0) {
      toast('None left in the tray.');
    } else if (isFoodTile(tx, ty)) {
      toast('The food lives there!');
    } else {
      toast('Can\'t place that there.');
    }
    return;
  }
  placeItem(sel, tx, ty, G.orient);
  repathAll();
});

canvas.addEventListener('pointermove', (ev) => {
  const { px, py, tx, ty } = canvasTileFromEvent(ev);
  G.mouse = { px, py };
  G.hover = inGrid(tx, ty) ? { x: tx, y: ty } : null;
});

canvas.addEventListener('pointerleave', () => { G.hover = null; G.mouse = null; });
canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());
// belt & braces against mobile double-tap zoom (iOS Safari ignores
// user-scalable=no, so swallow the events outright)
canvas.addEventListener('dblclick', (ev) => ev.preventDefault());
document.addEventListener('gesturestart', (ev) => ev.preventDefault());
document.addEventListener('dblclick', (ev) => ev.preventDefault());

window.addEventListener('keydown', (ev) => {
  if (ev.target && (ev.target.tagName === 'INPUT' || ev.target.tagName === 'TEXTAREA')) return;
  const k = ev.key.toLowerCase();
  if (k === 'r') { rotateSel(); }
  else if (k === 'escape') { G.selected = null; updateHUD(); }
  else if (k === 'm') { toggleMute(); }
  else if (k === ' ' || k === 'enter') {
    if (G.screen === 'play' && G.phase === 'setup' && !modalOpen()) {
      ev.preventDefault();
      A.resume();
      startWave();
    }
  } else if (k >= '1' && k <= '7') {
    const item = TRAY_ITEMS[parseInt(k, 10) - 1];
    if (item) selectItem(item.kind);
  }
});

/* ------------------------------ HUD / tray / toast ------------------------------ */

const TRAY_ITEMS = [
  { kind: 'stick', label: 'Sticks (1x2, rotatable)' },
  { kind: 'rock', label: 'Rocks (slow climbers 2x more)' },
  { kind: 'leaf', label: 'Gum Leaves (ants walk over at 50% speed)' },
  { kind: 'spray', label: 'Bug Spray Can (auto-aims at closest ant)' },
  { kind: 'candle', label: 'Citronella Candle (aura)' },
  { kind: 'coil', label: 'Mosquito Coil (slow aura)' },
  { kind: 'tongs', label: 'BBQ Tongs (grab dropped crumbs)' },
];

function trayIconKey(kind) {
  if (kind === 'stick') return 'stick0';
  if (kind === 'rock') return 'rock';
  if (kind === 'leaf') return 'leaf';
  if (kind === 'spray') return `spray_t${save.sprayTier}_0`;
  if (kind === 'candle') return `candle_t${save.candleTier}`;
  if (kind === 'coil') return `coil_t${save.coilTier}`;
  return 'tongs_0';
}

function buildTray() {
  const hoops = $('#hoops');
  hoops.innerHTML = '';
  G.hoopEls = {};
  for (const item of TRAY_ITEMS) {
    const kind = item.kind;
    if (kind === 'candle' && save.candleOwned === 0) continue;
    if (kind === 'coil' && save.coilOwned === 0) continue;
    if (kind === 'tongs' && save.tongs === 0 && G.tongs === 0) continue;
    const b = el('button', 'hoop');
    b.title = item.label;
    const cv = makeCanvas(48, 48);
    const c = cv.getContext('2d');
    c.imageSmoothingEnabled = false;
    const img = atlas.get(trayIconKey(kind));
    if (img) {
      const sc = Math.min(44 / img.width, 44 / img.height);
      c.drawImage(img, (48 - img.width * sc) / 2, (48 - img.height * sc) / 2, img.width * sc, img.height * sc);
    }
    b.appendChild(cv);
    b.appendChild(el('span', 'count', '0'));
    if (kind === 'spray' || kind === 'candle' || kind === 'coil') {
      const tier = towerTier(kind);
      if (tier >= 2) b.appendChild(el('span', 'tier-tag' + (tier === 3 ? ' t3' : ''), `T${tier}`));
    }
    b.addEventListener('click', () => { A.resume(); selectItem(kind); });
    hoops.appendChild(b);
    G.hoopEls[kind] = { btn: b, count: b.querySelector('.count') };
  }
}

function updateTrayCounts() {
  if (!G.hoopEls) return;
  for (const kind in G.hoopEls) {
    const { btn, count } = G.hoopEls[kind];
    const n = kind === 'tongs' ? G.tongs : (G.inv[kind] | 0);
    count.textContent = n;
    btn.classList.toggle('empty', n <= 0);
    btn.classList.toggle('selected', G.selected === kind);
  }
  $('#btn-snip').classList.toggle('active', G.selected === 'snip');
}

function updateHUD() {
  const level = LEVELS[G.levelIndex];
  $('#hud-level-name').textContent = G.screen === 'play' ? `${G.levelIndex + 1}. ${level.name}` : 'Ant Heist Picnic';
  if (G.screen === 'play') {
    $('#hud-wave-label').textContent = G.phase === 'setup'
      ? `Setup — wave ${Math.min(G.waveIndex + 1, level.waves.length)}/${level.waves.length}`
      : `Wave ${G.waveIndex + 1}/${level.waves.length}`;
  } else {
    $('#hud-wave-label').textContent = 'Choose a level';
  }
  const food = foodPct();
  $('#food-fill').style.width = `${food}%`;
  $('#food-val').textContent = `${food}%`;
  const heist = heistTotal();
  $('#heist-fill').style.width = `${heist}%`;
  $('#heist-val').textContent = `${heist}/100`;
  $('#hud-crumbs').textContent = `${save.crumbs} crumbs`;
  $('#btn-speed').textContent = `${G.speed}\u00d7`;
  $('#btn-mute').textContent = save.muted ? 'Sound: off' : 'Sound: on';
  const ready = $('#btn-ready'), ws = $('#wave-status');
  if (G.screen === 'play' && G.phase === 'setup') {
    ready.classList.remove('hidden');
    ws.classList.add('hidden');
  } else {
    ready.classList.add('hidden');
    ws.classList.remove('hidden');
  }
  updateTrayCounts();
}

function updateWaveStatus() {
  if (G.screen !== 'play' || G.phase !== 'wave') return;
  const left = G.queue.length + G.ants.length;
  const txt = `Wave ${G.waveIndex + 1}/${LEVELS[G.levelIndex].waves.length} — ${left} ant${left === 1 ? '' : 's'} left`;
  const ws = $('#wave-status');
  if (ws.textContent !== txt) ws.textContent = txt;
}

let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
}

/* ------------------------------ modals & screens ------------------------------ */

function modalOpen() { return !$('#modal').classList.contains('hidden'); }

function showModal(buildFn) {
  const card = $('#modal-card');
  card.innerHTML = '';
  buildFn(card);
  $('#modal').classList.remove('hidden');
}

function closeModal() { $('#modal').classList.add('hidden'); }

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(cls, text, fn) {
  const b = el('button', cls, text);
  b.addEventListener('click', fn);
  return b;
}

function showMenuModal() {
  G.screen = 'menu';
  G.selected = null;
  showModal((card) => {
    card.appendChild(el('h1', null, 'Ant Heist Picnic'));
    card.appendChild(el('h2', null, 'Cross-stitch maze tower defense'));
    card.appendChild(el('p', 'sub',
      'The ants are coming for the picnic. Maze them with sticks, rocks and gum leaves, ' +
      'burn them with BBQ towers — and never let a crumb leave the rug.'));
    card.appendChild(el('p', null,
      `Crumbs banked: ${save.crumbs}  ·  Ant Heist Meter: ${heistTotal()}/100`));
    const list = el('div', 'level-list');
    LEVELS.forEach((lv, i) => {
      const unlocked = i === 0 || save.played[i - 1];
      const cardEl = button('level-card', '', () => { if (unlocked) showShopModal(i); });
      cardEl.disabled = !unlocked;
      const left = el('div');
      left.appendChild(el('div', 'lc-name', `${i + 1}. ${lv.name}`));
      left.appendChild(el('div', 'lc-meta',
        `Edges: ${lv.edges.join(', ')} · ${lv.waves.length} waves${unlocked ? '' : ' · locked'}`));
      cardEl.appendChild(left);
      const best = save.best[i];
      cardEl.appendChild(el('div',
        'lc-best' + (best === null ? ' none' : best === 0 ? ' zero' : ''),
        best === null ? '—' : `${best}%`));
      list.appendChild(cardEl);
    });
    card.appendChild(list);
    const actions = el('div', 'modal-actions');
    actions.appendChild(button('chip', 'Start fresh picnic', () => {
      if (confirm('Wipe all campaign progress?')) { resetSave(); G.speed = 1; showMenuModal(); }
    }));
    card.appendChild(actions);
  });
  updateHUD();
}

// Buy a shop item: price check, purchase, persist, and (mid-level) sync the
// live tray inventory so purchases apply to the current rug immediately.
function buyShopItem(item) {
  if (!item.avail(save) || save.crumbs < item.price) return false;
  save.crumbs -= item.price;
  item.buy(save);
  persistSave();
  if (G.screen === 'play') {
    if (item.id === 'tongs') G.tongs = save.tongs;
    else if (item.id === 'spray2nd') G.inv.spray++;
    else if (item.id === 'candle') G.inv.candle++;
    else if (item.id === 'coil') G.inv.coil++;
    buildTray();
  }
  updateHUD();
  A.thwip();
  return true;
}

function showShopModal(li, midLevel) {
  if (!midLevel) G.screen = 'shop';
  showModal((card) => {
    const lv = LEVELS[li];
    card.appendChild(el('h1', null, `Picnic Basket — ${lv.name}`));
    card.appendChild(el('p', 'sub',
      `Edges: ${lv.edges.join(', ')} · ${lv.waves.length} waves · Best: ${save.best[li] === null ? '—' : save.best[li] + '%'}`));
    card.appendChild(el('p', null, `Crumbs: ${save.crumbs}  ·  Ant Heist Meter: ${heistTotal()}/100`));
    const list = el('div', 'shop-list');
    for (const item of SHOP_ITEMS) {
      const row = el('div', 'shop-row');
      const info = el('div', 'sr-info');
      info.appendChild(el('div', 'sr-name', item.label));
      info.appendChild(el('div', 'sr-desc', `${item.desc} (${item.status(save)})`));
      row.appendChild(info);
      row.appendChild(el('div', 'sr-price', `${item.price}c`));
      const b = button(null, 'Buy', () => {
        if (buyShopItem(item)) showShopModal(li, midLevel); // re-render
      });
      b.disabled = !item.avail(save) || save.crumbs < item.price;
      row.appendChild(b);
      list.appendChild(row);
    }
    card.appendChild(list);
    const actions = el('div', 'modal-actions');
    if (midLevel) {
      actions.appendChild(button('chip ready', 'Back to rug', () => { closeModal(); updateHUD(); }));
    } else {
      actions.appendChild(button('chip', 'Back', () => showMenuModal()));
      actions.appendChild(button('chip ready', 'Start picnic', () => { A.resume(); beginLevel(li); }));
    }
    card.appendChild(actions);
  });
  updateHUD();
}

function showLevelEndModal(pct, gain, prev) {
  const lv = LEVELS[G.levelIndex];
  const heist = heistTotal();
  const allDone = save.played.every(Boolean) && heist < 100;
  showModal((card) => {
    card.appendChild(el('h1', null, pct >= 60 ? 'Picnic defended!' : 'The ants got a feast...'));
    card.appendChild(el('div', 'score-big', `${pct}%`));
    card.appendChild(el('p', null, `Food saved on ${lv.name}.`));
    if (gain > 0) {
      card.appendChild(el('p', null, `New best! Reclaimed ${gain} stolen crumbs from the Heist Meter (previous best: ${prev}%).`));
    } else {
      card.appendChild(el('p', null, `No improvement — best remains ${Math.max(prev, pct)}%.`));
    }
    card.appendChild(el('p', null,
      `Crumbs banked this run: ${G.wavePaidThisPlay} (best cumulative: ${save.waveBank[G.levelIndex]}).`));
    card.appendChild(el('p', null, `Ant Heist Meter: ${heist}/100 stolen crumbs.`));
    if (allDone) {
      card.appendChild(el('div', 'heist-note',
        `Campaign complete! Every dessert faced the swarm. Final tally: the ants made off with ${heist} crumbs in total.`));
    }
    const actions = el('div', 'modal-actions');
    if (G.levelIndex + 1 < LEVELS.length) {
      actions.appendChild(button('chip ready', 'Next level', () => showShopModal(G.levelIndex + 1)));
    }
    actions.appendChild(button('chip', 'Replay', () => showShopModal(G.levelIndex)));
    actions.appendChild(button('chip', 'Menu', () => showMenuModal()));
    card.appendChild(actions);
  });
}

function showGameOverModal() {
  showModal((card) => {
    card.appendChild(el('h1', null, 'Picnic Ruined!'));
    card.appendChild(el('h2', null, 'The Ants Got Away With 100 Crumbs!'));
    card.appendChild(el('p', null,
      'The heist meter is full. But it\'s not over — replay earlier stages and beat your best ' +
      'saved food percentages: every point you reclaim pays out crumbs and takes them off the Heist Meter.'));
    const actions = el('div', 'modal-actions');
    actions.appendChild(button('chip ready', 'Replay an earlier stage', () => showMenuModal()));
    actions.appendChild(button('chip', 'Start fresh picnic', () => {
      resetSave();
      G.speed = 1;
      showMenuModal();
    }));
    card.appendChild(actions);
  });
}

/* ------------------------------ main loop ------------------------------ */

let lastTs = 0;

function tick(ts) {
  requestAnimationFrame(tick);
  const rdt = Math.min((ts - lastTs) / 1000 || 0, 0.05);
  lastTs = ts;
  if (G.screen === 'play') {
    const dt = rdt * G.speed;
    G.time += dt;
    if (G.phase === 'wave') updateSpawns(dt);
    updateAnts(dt);
    updateTowers(dt);
    updateEffects(dt);
    checkWaveEnd();
    updateWaveStatus();
  }
  if (G.bgDirty) renderStatic();
  renderFrame();
}

/* ------------------------------ init ------------------------------ */

function init() {
  loadSave();
  G.speed = save.speed === 2 ? 2 : 1;
  buildAtlas();
  atlas.set('puff', buildPuff());
  atlas.set('ember', buildEmber());
  atlas.set('hitSpark', buildHitSpark());
  patGrass = makeFabricPattern('#5F9C44', ['#6fae52', '#578f3d', '#63a047', '#548a3a']);
  patCream = makeFabricPattern('#FAF6EE', ['#f3ecdd', '#fdfaf3', '#efe7d5', '#f7f1e4']);
  patRed = makeFabricPattern('#C83E3B', ['#bd3835', '#d24744', '#b53431', '#c8403d']);
  // idle board behind the menu
  G.grid = Array.from({ length: GRID }, () => Array(GRID).fill(null));
  G.inv = {};
  G.bgDirty = true;

  $('#btn-speed').addEventListener('click', () => {
    G.speed = G.speed === 1 ? 2 : 1;
    save.speed = G.speed;
    persistSave();
    updateHUD();
  });
  $('#btn-mute').addEventListener('click', () => { A.resume(); toggleMute(); });
  $('#btn-menu').addEventListener('click', () => {
    if (G.screen === 'play' && G.waveActive && !confirm('Abandon the current wave? Progress on this level will be lost.')) return;
    showMenuModal();
  });
  $('#btn-shop').addEventListener('click', () => {
    A.resume();
    if (G.screen !== 'play') { toast('Pick a level first.'); return; }
    if (G.phase !== 'setup') { toast('The shop opens between waves.'); return; }
    showShopModal(G.levelIndex, true);
  });
  $('#btn-rotate').addEventListener('click', () => { A.resume(); rotateSel(); });
  $('#btn-snip').addEventListener('click', () => { A.resume(); selectItem('snip'); });
  $('#btn-ready').addEventListener('click', () => { A.resume(); startWave(); });

  // unlock audio on the first user gesture
  window.addEventListener('pointerdown', () => A.resume(), { once: true });
  window.addEventListener('keydown', () => A.resume(), { once: true });

  showMenuModal();
  requestAnimationFrame(tick);

  // PWA: service worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW registration failed', err));
    });
  }
}

init();