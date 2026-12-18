# Ant Heist Picnic

A complete, playable **cross-stitch maze tower defense** game — rendered entirely as large pixels where every pixel is an X-stitch on woven Aida fabric. Stop the ants from carrying crumbs off the picnic rug across a 10-level Aussie picnic campaign.

**Live:** [ant-heist-picnic.netlify.app](https://ant-heist-picnic.netlify.app) · SPA/PWA, installable, fully offline-capable.

## How to play

- The **11×11 gingham rug** holds the food plate at its center. Ants invade from the grass border edges marked with red stitched arrows (varies by level).
- **Setup phase:** freely place Sticks (1×2, rotatable), Rocks (ants climb them 2× slower than sticks) and Gum Leaves (walkable — ants cross at 50% speed), plus BBQ towers, then press **READY**.
- **No cooldowns.** Full inventory upfront; obstacles can be moved **at any time** (even mid-wave — that's how gate-switch traps work). Towers may only be placed/unpicked **between waves**.
- **Pathing AI:** ants always enter at the level's entry markers and follow 4-directional A* around obstacles — the grass border is never navigated. A walled-off entry just means the ants climb in over the blocker; with no route on the rug at all they stay in **Committed Climb**: crossing the obstacle mass in front of them and emerging into the open space nearest the food on its far side, locked in climb until they reach open ground again.
- **More to defend later:** levels 1-5 guard one plate; levels 6-9 guard **two plates** and level 10 guards **three**. Each plate holds 100 crumbs and shrinks on its own; ants head for whichever plate is quickest to reach.
- **Difficulty ramp:** ants gain +6% HP and +3% speed per campaign level and later waves field heavier mixes, so the back half of the campaign is the crunch — tuned (via `tools/balance-sim.js` simulations) so a competent player wins roughly 70% of levels.
- **Crumb relay:** an ant that reaches the plate detaches a crumb (10% / 5% / 25% by ant type) and retreats at 75% speed **back through the tile it first arrived on**, escaping through that same spot. Kill a carrier and it **drops** the crumb; the next empty-handed ant relays it. Wall off a carrier's exit mid-retreat and it climbs over the blocker — but still leaves through the same place. A crumb is only lost if it's carried **off the rug edge**. **BBQ Tongs** (consumable) zap a dropped crumb back to the plate.
- **Towers:** Bug Spray Can (directional burst that auto-aims at the closest ant in range), Citronella Candle (aura + Tier-3 heat pulse), Mosquito Coil (slow aura). Tiers are global upgrades bought in the pre-level **Picnic Basket shop** with crumbs.
- **Score & economy:** crumbs are banked after **every wave** (= the food % remaining at wave end, with a cumulative high-water mark per level so replays only pay the difference). Spend them mid-campaign with the **Shop** button between waves — waves ramp up across the five levels so later ones demand upgrades. Every crumb carried **off the rug** raises the **Heist Meter** permanently; crumbs left on the rug stay recoverable (tongs, or the next wave's relay), and beating your best end-% reclaims stolen crumbs. Reach 100/100 stolen crumbs and the picnic is ruined.

### Controls

| Input | Action |
|---|---|
| Click hoop → click rug | Place item |
| `R` / Rotate button | Rotate sticks (horizontal ↔ vertical) |
| Right-click / Snip tool | Unpick (instant refund) |
| `1`–`7` | Select tray item |
| `Space` / `Enter` / READY | Start wave |
| `Esc` | Deselect |
| `M` | Mute |
| Speed chip | 1× / 2× |

## Run locally

No build step — it's plain HTML/CSS/JS:

```sh
python3 -m http.server 8080   # or any static server
# open http://localhost:8080
```

(A service worker needs http(s), not `file://`, but the game runs fine from `file://` too.)

## Deploy (Netlify)

Static site, publish root `.`:

- **Git:** connect the repo — `netlify.toml` already sets `publish = "."`, SW cache headers and the SPA fallback.
- **Drag & drop:** zip the folder (excluding nothing — `tools/` is harmless) and drop it into Netlify, or `npx netlify deploy --prod --dir .`.

## Project structure

```
index.html            app shell: HUD, canvas, hoop tray, modals
style.css             stitched-fabric UI skin
game.js               everything else: stitch renderer, A*/CLIMB AI,
                      crumb relay, towers, waves, economy, audio, PWA boot
manifest.webmanifest  PWA manifest
sw.js                 service worker (cache-first app shell)
icons/                generated PWA icons (ant on a plate, gingham)
netlify.toml          Netlify config
tools/make-icons.js   regenerates icons (pure node, no deps)
tools/smoke-test.js   headless logic test harness (DOM stubs + VM)
tools/test-driver.js  68 gameplay/economy assertions
tools/balance-sim.js  bot-player balance simulator (win rates per level)
```

## Dev tools

```sh
node tools/make-icons.js   # regenerate PWA icons
node tools/smoke-test.js   # run the headless gameplay test suite
```