'use strict';
/* Balance simulator: plays full levels with bot players of varying skill and
   reports win rates (win = level ends with food >= 50%).
   Usage: node tools/balance-sim.js [runs] [tuningJSON]
   tuningJSON is applied to the live game constants inside the VM before the
   sims run, e.g. '{"ant":{"black":{"hp":90}},"tower":{"spray":24}}'. */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- DOM / canvas stubs (same shape as smoke-test.js) ---------- */
function makeCtx() {
  return new Proxy({}, {
    get(t, p) {
      if (p === 'createPattern') return () => ({});
      if (typeof p === 'string' && !(p in t)) t[p] = () => {};
      return t[p];
    },
    set(t, p, v) { t[p] = v; return true; },
  });
}
function makeEl(tag) {
  return {
    tagName: (tag || 'div').toUpperCase(),
    children: [], style: {}, className: '', disabled: false, title: '', _text: '',
    get textContent() { return this._text; },
    set textContent(v) { this._text = String(v); },
    set innerHTML(v) { this.children = []; },
    get innerHTML() { return ''; },
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); if (f) this._s.add(c); else this._s.delete(c); return f; },
      contains(c) { return this._s.has(c); },
    },
    appendChild(ch) { this.children.push(ch); return ch; },
    addEventListener() {},
    querySelector(s) {
      if (s === '.count') return this.children.find((c) => c.className === 'count') || makeEl('span');
      return makeEl('div');
    },
  };
}
function makeCanvasStub() {
  return {
    width: 0, height: 0, style: {},
    getContext() { return makeCtx(); },
    addEventListener() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 1040, height: 1040 }; },
  };
}
const elCache = {};
const documentStub = {
  querySelector(sel) {
    if (!elCache[sel]) elCache[sel] = sel === '#board' ? makeCanvasStub() : makeEl('div');
    return elCache[sel];
  },
  createElement(tag) { return tag === 'canvas' ? makeCanvasStub() : makeEl(tag); },
  addEventListener() {},
  removeEventListener() {},
};

const runs = parseInt(process.argv[2] || '10', 10);
const tuning = process.argv[3] ? JSON.parse(process.argv[3]) : null;

const sandbox = {
  console, Math, JSON, Date, process,
  setTimeout, clearTimeout,
  document: documentStub,
  window: { addEventListener() {}, AudioContext: undefined, webkitAudioContext: undefined },
  localStorage: { _d: {}, getItem() { return null; }, setItem() {}, removeItem() {} },
  navigator: {},
  confirm: () => false,
  requestAnimationFrame() { return 1; },
};
vm.createContext(sandbox);

const driver = `
;(function () {
  const TUNING = ${tuning ? JSON.stringify(tuning) : 'null'};
  const RUNS = ${runs};

  /* ---------- bot players ---------- */
  // knob: 0 novice, 1 average, 2 veteran
  function ringTilesFor(fx, fy) {
    // 16 tiles at Chebyshev distance 2 around a plate (the funnel ring)
    const out = [];
    for (let y = fy - 2; y <= fy + 2; y++) {
      for (let x = fx - 2; x <= fx + 2; x++) {
        if (x === fx && y === fy) continue;
        if (x === fx - 2 || x === fx + 2 || y === fy - 2 || y === fy + 2) {
          if (x >= 0 && y >= 0 && x < GRID && y < GRID) out.push([x, y]);
        }
      }
    }
    return out;
  }

  // towers flanking each plate's corridor
  function deploySpots() {
    const spots = [];
    for (const f of G.foods) {
      spots.push([f.x - 2, f.y - 1], [f.x + 2, f.y - 1], [f.x - 2, f.y], [f.x + 2, f.y],
        [f.x - 2, f.y + 1], [f.x + 2, f.y + 1], [f.x - 1, f.y - 4], [f.x + 1, f.y - 4]);
    }
    return spots;
  }

  function botSetup(knob) {
    const pool = LEVELS[G.levelIndex].pool;
    let sticks = pool.sticks, rocks = pool.rocks, leaves = pool.leaves;
    if (knob === 0) {
      // novice: half-hearted ring with holes, spray only
      for (const f of G.foods) {
        const ring = ringTilesFor(f.x, f.y);
        for (let ri = 0; ri < ring.length; ri++) {
          const [x, y] = ring[ri];
          if (x === f.x && y === f.y - 2) continue;
          if (ri % 4 === 1 || ri % 4 === 2) continue;
          if (rocks > 0 && canPlaceAt('rock', x, y, 0)) { placeItem('rock', x, y, 0); rocks--; }
          else if (sticks > 0 && y + 1 <= GRID - 1 && canPlaceAt('stick', x, y, 1)) { placeItem('stick', x, y, 1); sticks--; }
          else break;
        }
      }
      botDeploy(knob);
      return;
    }
    // corridor funnel per plate: side walls channel ants down one column
    // in front of flanking towers; gum leaves slow the corridor
    for (const f of G.foods) {
      for (const wx of [f.x - 1, f.x + 1]) {
        let wy = f.y - 3;
        while (wy <= f.y + 1) {
          if (sticks > 0 && wy + 1 <= f.y + 1 && canPlaceAt('stick', wx, wy, 1)) {
            placeItem('stick', wx, wy, 1); sticks--; wy += 2; continue;
          }
          if (rocks > 0 && canPlaceAt('rock', wx, wy, 0)) { placeItem('rock', wx, wy, 0); rocks--; }
          wy++;
        }
      }
      // close the south leak: a 3-wide wall under the plate leaves only the
      // north corridor as a route in
      for (const wx of [f.x - 1, f.x]) {
        if (sticks > 0 && canPlaceAt('stick', wx, f.y + 2, 0)) { placeItem('stick', wx, f.y + 2, 0); sticks--; }
        else if (rocks > 0 && canPlaceAt('rock', wx, f.y + 2, 0)) { placeItem('rock', wx, f.y + 2, 0); rocks--; }
      }
      if (sticks > 0 && canPlaceAt('stick', f.x + 1, f.y + 2, 0)) { placeItem('stick', f.x + 1, f.y + 2, 0); sticks--; }
      else if (rocks > 0 && canPlaceAt('rock', f.x + 1, f.y + 2, 0)) { placeItem('rock', f.x + 1, f.y + 2, 0); rocks--; }
    }
    for (const f of G.foods) {
      for (const [x, y] of [[f.x, f.y - 3], [f.x, f.y - 2]]) {
        if (leaves <= 0) break;
        if (canPlaceAt('leaf', x, y, 0)) { placeItem('leaf', x, y, 0); leaves--; }
      }
    }
    botDeploy(knob);
  }

  // deploy every owned tower onto a good spot (called at setup + after buys)
  function botDeploy(knob) {
    const spots = deploySpots();
    let t = 0;
    for (const kind of ['spray', 'candle', 'coil']) {
      if (knob === 0 && kind !== 'spray') continue; // novice: spray only
      let n = G.inv[kind] | 0;
      while (n > 0 && t < spots.length) {
        const [x, y] = spots[t++];
        if (canPlaceAt(kind, x, y, 0)) { placeItem(kind, x, y, 0); n--; }
      }
      if (n > 0) break; // no spots left
    }
  }

  const BUY_ORDER = ['spray2', 'spray3', 'spray2nd', 'candle', 'candle2', 'candle3', 'coil', 'coil2', 'coil3', 'tongs'];
  function botShop(knob) {
    if (knob === 0) return; // novice never shops
    for (const id of BUY_ORDER) {
      const item = SHOP_ITEMS.find((i) => i.id === id);
      if (item && item.avail(save) && save.crumbs >= item.price) buyShopItem(item);
    }
  }

  function runLevel(li, knob) {
    resetSave();
    G.speed = 2;
    beginLevel(li);
    botSetup(knob);
    let frames = 0;
    const maxFrames = 6000;
    while (G.screen === 'play' && frames < maxFrames) {
      if (G.phase === 'setup') {
        // level over once every wave is done and the end modal is up
        if (G.waveIndex >= LEVELS[G.levelIndex].waves.length) break;
        botShop(knob);
        startWave();
      } else if (G.phase === 'wave') {
        if (knob === 2 && G.tongs > 0) {
          for (const cr of G.crumbs) { useTongs(cr.x, cr.y); break; }
        }
        G.time += 0.0334;
        updateSpawns(0.0334);
        updateAnts(0.0334);
        updateTowers(0.0334);
        updateEffects(0.0334);
        checkWaveEnd();
      }
      frames++;
    }
    return { food: foodPct(), frames };
  }

  /* ---------- apply tuning overrides ---------- */
  if (TUNING) {
    if (TUNING.ant) {
      for (const k of Object.keys(TUNING.ant)) {
        for (const f of Object.keys(TUNING.ant[k])) ANT_TYPES[k][f] = TUNING.ant[k][f];
      }
    }
    if (TUNING.tower) {
      for (const k of Object.keys(TUNING.tower)) {
        const d = TUNING.tower[k];
        if (typeof d === 'number') {
          TOWER_DEFS[k].tiers.forEach((tier, i) => { tier.dmg = Math.round(d * (i === 1 ? 1.22 : 1) * (i === 2 && k === 'spray' ? 1 : 1)); });
        }
      }
    }
    if (TUNING.waves) {
      for (const k of Object.keys(TUNING.waves)) {
        LEVELS[k].waves = TUNING.waves[k];
      }
    }
  }

  /* ---------- run the matrix ---------- */
  const KNOBS = ['novice', 'average', 'veteran'];
  const WEIGHTS = [0.25, 0.5, 0.25];
  const report = [];
  let weighted = 0, weightedN = 0;
  for (let li = 0; li < LEVELS.length; li++) {
    const row = [];
    for (let k = 0; k < KNOBS.length; k++) {
      let wins = 0, foodSum = 0;
      for (let r = 0; r < RUNS; r++) {
        const res = runLevel(li, k);
        if (res.food >= 50) wins++;
        foodSum += res.food;
      }
      row.push(wins / RUNS);
      row.push(foodSum / RUNS);
      weighted += WEIGHTS[k] * (wins / RUNS);
      weightedN += WEIGHTS[k];
    }
    report.push({ level: LEVELS[li].name, novice: row[0], avgFoodN: row[1], average: row[2], avgFoodA: row[3], veteran: row[4], avgFoodV: row[5] });
  }
  console.log('WIN RATE (food >= 50%) over ' + RUNS + ' runs per cell, with avg food');
  for (const r of report) {
    console.log(
      r.level.padEnd(12),
      'nov', (r.novice * 100).toFixed(0).padStart(3) + '%/' + r.avgFoodN.toFixed(0).padStart(3),
      ' avg', (r.average * 100).toFixed(0).padStart(3) + '%/' + r.avgFoodA.toFixed(0).padStart(3),
      ' vet', (r.veteran * 100).toFixed(0).padStart(3) + '%/' + r.avgFoodV.toFixed(0).padStart(3)
    );
  }
  console.log('weighted overall:', (weighted / weightedN * 100).toFixed(0) + '%');
})();
`;

const src = fs.readFileSync(path.join(__dirname, '..', 'game.js'), 'utf8');
vm.runInContext(src + '\n;' + driver, sandbox, { filename: 'game+sim.js', timeout: 600000 });