/* Test driver — appended to game.js inside the VM sandbox (see smoke-test.js).
   Exercises real gameplay logic: placement, A*, CLIMB commitment, crumb relay,
   tongs, towers, waves, economy, heist meter and shop rules. */

(function runTests() {
  const out = [];
  let failures = 0;
  function ok(cond, msg) {
    out.push((cond ? 'PASS' : 'FAIL') + '  ' + msg);
    if (!cond) failures++;
  }
  let ts = 1000;
  function step(n) {
    for (let i = 0; i < n; i++) { ts += 16.7; __raf.cb(ts); }
  }

  /* --- boot --- */
  ok(G.screen === 'menu', 'boots to menu screen');
  ok(heistTotal() === 0, 'heist meter starts at 0');

  /* --- level setup & inventory --- */
  beginLevel(0);
  ok(G.screen === 'play' && G.phase === 'setup', 'level 1 starts in setup phase');
  ok(G.inv.stick === 5 && G.inv.rock === 3 && G.inv.leaf === 3, 'free obstacle pool granted');
  ok(G.inv.spray === 1, 'starter loadout includes 1 Bug Spray Can');

  /* --- placement rules --- */
  ok(!canPlaceAt('stick', 5, 5, 0), 'cannot place on the food tile');
  ok(canPlaceAt('stick', 2, 2, 0), 'stick placement valid on empty rug');
  placeItem('stick', 2, 2, 0);
  ok(G.grid[2][2] && G.grid[2][3], 'stick occupies both cells (horizontal)');
  ok(G.inv.stick === 4, 'stock decremented on place');
  removeItemAt(3, 2); // right-click either cell of the stick
  ok(!G.grid[2][2] && !G.grid[2][3] && G.inv.stick === 5, 'unpick returns item to tray');

  /* --- tower phase gating --- */
  ok(canPlaceAt('spray', 5, 2, 0) === true, 'spray placeable during setup');
  G.phase = 'wave';
  ok(!canPlaceAt('spray', 5, 2, 0), 'towers blocked mid-wave');
  G.phase = 'setup';

  /* --- A* routing (note: the food tile (5,5) is always passable, so "sealed"
         means surrounding the goal — the only way to force CLIMB) --- */
  beginLevel(0);
  G.inv.rock = 30;
  for (const [x, y] of [[4, 4], [5, 4], [6, 4], [4, 5], [6, 5], [4, 6], [5, 6], [6, 6]]) {
    placeItem('rock', x, y);
  }
  ok(findPath(2, 2, 5, 5) === null, 'sealed food ring → no path (CLIMB territory)');
  removeItemAt(5, 4); // open a gap in the ring
  const p = findPath(2, 2, 5, 5);
  ok(Array.isArray(p) && p.length > 0, 'A* finds a route once the ring is opened');
  ok(p.every((t) => passable(t.x, t.y)), 'route never crosses obstacles');

  /* --- committed climb reaches sealed food --- */
  beginLevel(0);
  G.inv.rock = 30;
  for (const [x, y] of [[4, 4], [5, 4], [6, 4], [4, 5], [6, 5], [4, 6], [5, 6], [6, 6]]) {
    placeItem('rock', x, y);
  }
  startWave();
  ok(G.phase === 'wave' && G.queue.length === 8, 'wave 1 queues 8 black ants');
  let sawClimb = false;
  for (let i = 0; i < 5000 && (G.ants.length + G.queue.length) > 0 && G.phase === 'wave'; i++) {
    step(1);
    for (const a of G.ants) if (a.mode === 'CLIMB') sawClimb = true;
  }
  ok(sawClimb, 'sealed-off ants switch to CLIMB');
  ok(foodPct() === 20, '8 black ants stole 80% → 20% left (got ' + foodPct() + ')');
  step(3);
  ok(G.phase === 'setup' && G.waveIndex === 1, 'wave 1 cleared → back to setup before wave 2');

  /* --- wave 2 drains the plate → level ends at 0% --- */
  startWave();
  for (let i = 0; i < 9000 && !save.played[0]; i++) step(1);
  ok(save.played[0] === true, 'level marked played');
  ok(save.best[0] === 20, 'undefended run banks 20% (wave-2 carriers returned at level end)');
  ok(heistTotal() === 60, 'heist = 80 escaped minus 20 reclaimed by the new best');

  /* --- per-wave awards: full remaining %, cumulative high-water --- */
  resetSave();
  beginLevel(0);
  G.foods[0].left = 90;
  waveAward();
  ok(save.crumbs === 90 && save.waveBank[0] === 90, 'first wave pays full remaining % (90)');
  G.foods[0].left = 50;
  waveAward();
  ok(save.crumbs === 140, 'cumulative bank grows: 90 + 50 = 140');
  beginLevel(0);
  G.foods[0].left = 90;
  waveAward();
  ok(save.crumbs === 140, 'worse replay banks nothing new');
  beginLevel(0);
  G.foods[0].left = 95;
  waveAward();
  G.foods[0].left = 60;
  waveAward();
  ok(save.crumbs === 155, 'improved replay pays the cumulative delta (15)');

  /* --- heist: rises when a crumb leaves the rug, reclaimed on best-% --- */
  resetSave();
  beginLevel(0);
  spawnAnt('black', [5, -1]);
  const ha = G.ants[0];
  ha.carrying = 10;
  ha.x = 5.5; ha.y = 0.5;
  ha.mode = 'ESCAPE';
  ha.escDir = { dx: 0, dy: -1 };
  for (let i = 0; i < 300 && G.ants.length; i++) step(1);
  ok(save.heist === 10, 'heist rises by 10 when a crumb is carried off');
  G.foods[0].left = 70;
  endLevel();
  ok(save.heist === 0, 'beating the 0% best reclaims the heist (delta 70 → floor 0)');

  /* --- old saves migrate heist from the best-% formula --- */
  localStorage.setItem('antHeistPicnic.v1', JSON.stringify({
    best: [50, null, null, null, null],
    played: [true, false, false, false, false],
    crumbs: 5,
  }));
  loadSave();
  ok(save.heist === 50, 'migrated heist = Σ(100 − best) for played levels');
  ok(save.waveBank.length === 5 && save.waveBank[0] === 0, 'waveBank migrated');
  resetSave();

  /* --- mid-level purchases apply to the live rug --- */
  save.crumbs = 500;
  beginLevel(0);
  const spray2ndItem = SHOP_ITEMS.find((i) => i.id === 'spray2nd');
  ok(buyShopItem(spray2ndItem) === true && G.inv.spray === 2 && save.sprayOwned === 2, '2nd can syncs into the tray');
  const sprayT2Item = SHOP_ITEMS.find((i) => i.id === 'spray2');
  ok(buyShopItem(sprayT2Item) === true && save.sprayTier === 2, 'tier purchase upgrades globally');
  const tongsItem3 = SHOP_ITEMS.find((i) => i.id === 'tongs');
  ok(buyShopItem(tongsItem3) === true && G.tongs === 1 && save.tongs === 1, 'tongs charge syncs');
  ok(buyShopItem(spray2ndItem) === false, 'cap still enforced mid-level');

  /* --- crumb relay: drop, pickup --- */
  beginLevel(0);
  save.tongs = 1; G.tongs = 1;
  spawnAnt('black', [3, -1]);
  let carrier = G.ants[0];
  carrier.carrying = 10;
  carrier.x = 3.5; carrier.y = 3.5;
  killAnt(carrier);
  ok(G.crumbs.length === 1 && G.crumbs[0].x === 3 && G.crumbs[0].y === 3, 'killed carrier drops crumb on its tile');
  spawnAnt('sugar', [3, -1]);
  let relay = G.ants[0];
  relay.x = 3.5; relay.y = 3.5;
  step(2);
  ok(relay.carrying === 10, 'empty-handed relay ant picks the crumb up');
  ok(G.crumbs.length === 0, 'crumb lifted off the rug');

  /* --- tongs return a crumb to the plate --- */
  killAnt(relay);
  ok(G.crumbs.length === 1, 'crumb dropped again');
  G.foods[0].left = 80;
  const used = useTongs(3, 3);
  ok(used === true && G.foods[0].left === 90, 'tongs restore the crumb (+10 food)');
  ok(G.tongs === 0 && save.tongs === 0, 'tongs charge consumed');
  ok(useTongs(3, 3) === false, 'tongs cannot be used with 0 charges');

  /* --- spray tower cone damage --- */
  save.sprayTier = 1; // isolate from mid-level purchase test
  beginLevel(0);
  placeItem('spray', 5, 2, 2); // facing south
  const can = G.items.find((i) => i.kind === 'spray');
  can.cd = 0;
  spawnAnt('black', [5, -1]);
  const target = G.ants[0];
  target.x = 5.5; target.y = 3.5; // tile (5,3) — inside the cone
  const hp0 = target.hp;
  updateTowers(0.016);
  ok(target.hp === hp0 - 28, 'spray T1 deals 28 dmg to ants in the burst radius');
  ok(can.cd > 1, 'spray burst re-arms its 1.6s cycle');
  spawnAnt('black', [5, -1]);
  const side = G.ants[1];
  side.x = 3.5; side.y = 3.5; // tile (3,3) — outside cone
  const hp1 = side.hp;
  can.cd = 0;
  updateTowers(0.016);
  ok(side.hp === hp1, 'ants outside the burst radius are untouched');
  target.hp = 10;
  can.cd = 0;
  updateTowers(0.016);
  ok(G.ants.indexOf(target) === -1, 'a spray burst can kill an ant in the cone');

  /* --- spray auto-aims at the closest ant --- */
  beginLevel(0);
  placeItem('spray', 2, 2);
  const turret = G.items.find((i) => i.kind === 'spray');
  turret.cd = 0;
  spawnAnt('black', [5, -1]);
  const near = G.ants[0];
  near.x = 3.5; near.y = 2.5; // east of the can, d = 1.0
  spawnAnt('black', [5, -1]);
  const far = G.ants[1];
  far.x = 2.5; far.y = 4.5;   // south of the can, d = 2.0 (in range, wrong side)
  const hn = near.hp, hf = far.hp;
  updateTowers(0.016);
  ok(near.hp === hn - 28, 'spray aims its cone at the closest ant');
  ok(far.hp === hf, 'ants outside the aim sector are missed');

  /* --- A* paths never teleport across the rug (wrap-index regression) --- */
  beginLevel(0);
  const pp = findPath(0, 5, 10, 5);
  ok(Array.isArray(pp) && pp.length > 0, 'findPath returns a path edge-to-edge');
  let adjacent = true;
  let prev = { x: 0, y: 5 };
  for (const t of pp) {
    if (Math.abs(t.x - prev.x) + Math.abs(t.y - prev.y) !== 1) adjacent = false;
    prev = t;
  }
  ok(adjacent, 'every path step is a 4-adjacent rug tile (no wrap teleport)');

  /* --- CLIMB aim: first open tile beyond the mass --- */
  beginLevel(0);
  G.inv.rock = 10;
  placeItem('rock', 4, 2); placeItem('rock', 5, 2); placeItem('rock', 6, 2);
  const aim = climbAimPoint({ x: 5.5, y: 0.5 }, 5.5, 5.5);
  ok(aim.x === 5.5 && aim.y === 3.5, 'climb aim = first open tile beyond the mass (got ' + aim.x + ',' + aim.y + ')');
  const aim2 = climbAimPoint({ x: 5.5, y: 0.5 }, 1.5, 1.5);
  ok(aim2.x === 1.5 && aim2.y === 1.5, 'climb aim = straight at goal when no mass ahead');

  /* --- walled spawn entry: ants climb in rather than skipping the spawn --- */
  beginLevel(0);
  G.inv.stick = 5;
  placeItem('stick', 5, 0, 1); // wall off the middle entry
  startWave();
  let climbedBlocked = false;
  for (let i = 0; i < 3000 && G.phase === 'wave'; i++) {
    step(1);
    for (const a of G.ants) if (a.mode === 'CLIMB') climbedBlocked = true;
  }
  ok(climbedBlocked, 'ants climb in when their entry tile is walled');
  ok(foodPct() < 100, 'climbing-in ants still reach the food (food ' + foodPct() + ')');

  /* --- all entries sealed: climb fallback still works --- */
  beginLevel(0);
  G.inv.stick = 5;
  placeItem('stick', 3, 0, 1);
  placeItem('stick', 5, 0, 1);
  placeItem('stick', 7, 0, 1);
  startWave();
  let climbedSealed = false;
  for (let i = 0; i < 3000 && G.phase === 'wave'; i++) {
    step(1);
    for (const a of G.ants) if (a.mode === 'CLIMB') climbedSealed = true;
  }
  ok(climbedSealed, 'with every entry sealed, ants fall back to climbing');
  ok(foodPct() < 100, 'climbing ants still reach the food');

  /* --- open rug: never climb (regression guard) --- */
  beginLevel(0);
  startWave();
  let climbedOpen = false;
  for (let i = 0; i < 3000 && G.phase === 'wave'; i++) {
    step(1);
    for (const a of G.ants) if (a.mode === 'CLIMB') climbedOpen = true;
  }
  ok(!climbedOpen, 'open rug: ants never enter CLIMB');

  /* --- carriers exit through their arrival tile --- */
  beginLevel(0);
  spawnAnt('black', [3, -1]);
  const ret = G.ants[0];
  for (let i = 0; i < 600 && !ret.arrived; i++) step(1);
  ok(ret.arrived && ret.arrived.x === 3 && ret.arrived.y === 0, 'ant records its arrival tile (3,0)');
  for (let i = 0; i < 150; i++) step(1);
  ret.carrying = 10;
  computeAntPath(ret);
  let exitX = null;
  for (let i = 0; i < 1200 && G.ants.length; i++) {
    step(1);
    if (G.ants.length && G.ants[0].mode === 'ESCAPE' && exitX === null) exitX = G.ants[0].x;
  }
  ok(exitX !== null && Math.abs(exitX - 3.5) < 0.4,
    'carrier escapes through its arrival column (x=' + (exitX === null ? 'n/a' : exitX.toFixed(1)) + ')');

  /* --- walled exit tile: climb over it, escape the same spot --- */
  beginLevel(0);
  spawnAnt('black', [3, -1]);
  const ret2 = G.ants[0];
  for (let i = 0; i < 600 && !ret2.arrived; i++) step(1);
  for (let i = 0; i < 150; i++) step(1);
  G.inv.stick = 5;
  placeItem('stick', 3, 0, 1); // wall off the arrival tile mid-retreat
  ret2.carrying = 10;
  computeAntPath(ret2);
  let climbedWalled = false, exitX2 = null;
  for (let i = 0; i < 1200 && G.ants.length; i++) {
    step(1);
    if (G.ants.length && G.ants[0].mode === 'CLIMB') climbedWalled = true;
    if (G.ants.length && G.ants[0].mode === 'ESCAPE' && exitX2 === null) exitX2 = G.ants[0].x;
  }
  ok(climbedWalled, 'walled exit tile forces a short climb');
  ok(exitX2 !== null && Math.abs(exitX2 - 3.5) < 0.4, 'and the ant still escapes through the same spot');

  /* --- carrier escape --- */
  beginLevel(0);
  spawnAnt('black', [5, -1]);
  const esc = G.ants[0];
  esc.carrying = 10;
  esc.x = 5.5; esc.y = 0.5; // standing on the north edge tile
  esc.mode = 'ESCAPE';
  esc.escDir = { dx: 0, dy: -1 };
  for (let i = 0; i < 400 && G.ants.length > 0; i++) step(1);
  ok(G.ants.length === 0, 'carrier walks off the rug and escapes');

  /* --- shop rules --- */
  save.crumbs = 500;
  save.sprayOwned = 1; save.sprayTier = 1; save.tongs = 0; // isolate from mid-level test
  const tongsItem = SHOP_ITEMS.find((i) => i.id === 'tongs');
  ok(tongsItem.avail(save) && save.crumbs >= tongsItem.price, 'tongs purchasable');
  save.crumbs -= tongsItem.price; tongsItem.buy(save);
  ok(save.tongs === 1, 'tongs charge added');
  const spray2 = SHOP_ITEMS.find((i) => i.id === 'spray2');
  save.crumbs -= spray2.price; spray2.buy(save);
  ok(save.sprayTier === 2, 'spray upgraded to tier 2');
  const spray3 = SHOP_ITEMS.find((i) => i.id === 'spray3');
  ok(spray3.avail(save) === true, 'tier 3 offered after tier 2');
  const spray2nd = SHOP_ITEMS.find((i) => i.id === 'spray2nd');
  ok(spray2nd.avail(save) === true, '2nd spray can purchasable');
  save.tongs = 3;
  ok(SHOP_ITEMS.find((i) => i.id === 'tongs').avail(save) === false, 'tongs capped at 3 charges');

  /* --- persistence round-trip --- */
  save.crumbs = 123;
  persistSave();
  const reloaded = JSON.parse(localStorage.getItem('antHeistPicnic.v1'));
  ok(reloaded.crumbs === 123 && reloaded.sprayTier === 2, 'campaign state persists to localStorage');

  /* --- report --- */
  console.log('\n' + out.join('\n'));
  console.log(failures === 0 ? '\nALL ' + out.length + ' CHECKS PASSED' : '\n' + failures + ' of ' + out.length + ' checks FAILED');
  process.exitCode = failures === 0 ? 0 : 1;
})();