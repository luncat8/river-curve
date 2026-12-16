prompt: in "erosion" scene particles somehow avoid hit to walls, that after some time limit meandering and over-stabilize river because particle do not get sediments from wall segments, and also segments too slow exchange with next. i expect sediments somehow flow by segments down this give more room for erosion, need think better how make river continue meandering. 

That topology report nailed it — reproducing `seed=6, noise=0.125` at `t=80s` exposed four concrete causes:

1. **Invisible `19 px` hover cushion keeping particles off the walls:** `applyRiverParticleForces` pushed wall nodes outward from `RIVER_PUSH_BAND = 20 px` (`+ radius ≈ 22.5 px`) away at full `wallPush = 235` while empty banks shrank at only `28 × 0.28 ≈ 7.8 px/s`. The equilibrium gap was `~18.7 px` on each side (`2 × 18.7 ≈ 37.4 px`, right where `meanWidth` locked at `40.1 px`). At `t=80s`, **98% of particles stayed `>15 px` from both walls** (`avgDist = 18.9 px`, `<5 px: 1%`, almost all hits were the single particle trapped in `face 4`). Inside `GLIDE_BAND_PX = 22`, that left `w² ≈ 0.02`, so particles barely exchanged sediment with banks.
2. **Slow alongshore drift that jammed on small bumps:** At `tilt = 0.25` (`slope ≈ 0.00196/cell`) and `bankDrift = 0.90`, `DRIFT_SLOPE_GAIN = 750` moved sediment at only **`12.6 px/s`** (`1.32 segs/s`, ~75 s top-to-bottom), and weak diffusion (`0.9`) let tiny uphill bumps or deposited bars stall it (`maxFill = 2.99`, `overCapEdges = 37`).
3. **Flat-bottomed canal cross-section:** Sampling the channel at `y = 492` and `y = 620` showed a nearly flat bed (`*55 *55 *55 *56`) with erosion centered `1.9` cells outside the wall and deposition `1.6` cells outside. With `bedSmooth = 0.28` and no calm inner-bank bar building, there was no transverse slope pulling flow into the outer bank.
4. **Low inertia + low bounce + stranded oxbow loops:** `inertia = 0.44` aligned particles straight down `tilt = 0.25` instead of carrying momentum across bends, and dry-dry pinched loops (`chain id=1`) could hold stranded `esed`.

---

### Changes (scoped to `"banks"` only — `"erosion"`, `"river"`, and classic scenes untouched)

- **Real wall hits instead of a `19 px` hover gap** (`prototype/curve/soap-bubble-simulation/c52/src/sim/Sim.js`, `banks.js`):
  - Added `BANKS_PUSH_BAND = 8` (down from `20`), `BANKS_SPREAD_RANGE = 24`, gentler soft push (`0.62×`, mobility gated from `w > 0.05`), and tightened `GLIDE_BAND_PX` to `16`.
  - Added zero-alloc direct collision impulses (`recordHitPush` / `flushHitPush`) inside `resolveParticleContact`, kicking hit segment endpoints `(1 - bestT, bestT)` outward by `wallPush * 1.25 + (-normalSpeed) * 3.0` gated by `bankMobility * nodeLoadMobility`.
  - Scaled per-hit `epress` by `0.42×` now that hits are frequent and real, and drained tiny detached puddles (`farea < 2600`) faster (`edgeShrinkFactor = 1.65`, particle drain mask `& 3`).
- **Stronger asymmetric particle ↔ bank exchange** (`banks.js`):
  - Raised carrying-capacity velocity exponent `1.25 → 1.8` (`vNorm^1.8`) and added an impact-shear pickup boost on head-on `exchangeParticleHit` collisions (`0.34×` pickup / `0.30×` unload) plus an approach boost on gliding. Fast outer-bank hits strip sediment off the cut bank into passing particles (freeing capacity to keep eroding), while slower calm inner-bank glides unload back onto the shore.
  - Stranded dry-dry edges (`rL === rR`, like pinched oxbow films) now call `releaseEdgeSediment(..., riverOnly = true)` to hand sediment only to live river edges or return it to the floodplain.
- **~7.5× faster, CFL-safe downhill bank drift** (`banks.js`):
  - Raised `DRIFT_SLOPE_GAIN` `750 → 3600` (`bankDrift` default `0.90 → 1.40`), running **4 internal substeps** per frame with stronger fill-gradient diffusion (`2.8`, boosted above `fill = 0.7`) so sediment streams across tiny local bumps without jamming, plus brisk bottom-border export.
  - At `tilt = 0.25`, alongshore advection jumps from **`12.6 px/s` → `93.9 px/s`** (`9.88 segs/s`).
- **Self-reinforcing meandering** (`banks.js`, `Sim.js`):
  - Shifted `FRONT_OFFSET_CELLS` `1.9 → 1.15` (`FRONT_RADIUS = 2.7`) and `BAR_OFFSET_CELLS` `1.6 → 0.85` (`BAR_RADIUS = 2.7`) so outer cut banks carve a groove right along the outer wall and inner banks deposit a sloped bar ramp that tilts flow back toward the outer bend.
  - Added a calm inner-bank bar-building term (`calmBuild` when `curFill > 0.30` and un-hit) and made `epressSmooth` persist slightly longer (`0.90/0.10`) with stronger outer-bank shrink dampening (`floor = 0.10×`) so hammered outer bends stay pinned open while calm stocked inner banks advance inward.
  - Updated `banksDefaults()` (and aligned the 6 bank keys in `defaultParams()`): `inertia: 0.74`, `bounce: 0.36`, `wallPush: 270`, `particleSpread: 115`, `shrinkSpeed: 28`, `erodeRate: 0.68`, `depositRate: 0.74`, `bankResistance: 40`, `bedSmooth: 0.14`, `bankSlump: 0.12`, `segCapacity: 0.05`, `shoreExchange: 3.0`, `bedExchange: 0.12`, `barHeight: 0.03`, `bankDrift: 1.4`, `bankUndercut: 0.022`.

---

### Verification

- **Before → after on your exact map (`seed=6, noise=0.125`):**
  - Wall contact: `avgDist 18.9 px` (`<15 px: 2%`) → **`12.7 px` (`<8 px: 33%`, `535` main-channel wall hits/s)** (with `w ≈ 61 px`).
  - Meandering (`m` = mean lateral centerline shift over the previous `30 s`): previously frozen at `w=40, sw=64.6, si=1.023` at `80.9 s` → now **`30s: sw=119 si=1.09 | 60s: sw=269 si=1.13 m=64 | 90s: sw=173 si=1.19 m=52 | 120s: sw=125 si=1.19 m=39`**, `dh=[-0.097, +0.050]`, `er=256/175`, `rf=1`, `esc=0`, `drift=-4.8e-5`.
  - *(A `180 s` pre-nudge check at `erodeRate=0.72, depositRate=0.62` also stayed active through 3 minutes: `m = 48 / 34 / 31 / 25 / 28 px` at `60/90/120/150/180 s`, `rf=1`, `esc=0`.)*
- **Multi-seed & flat-bed checks (all `esc=0`, `rf=1` at end, zero dead/wall/stranded dry-dry `esed`):**
  - `s=6, noise=0.10` (`120 s`): `bot=14.1s`, `4.48 ms/f`, `572 hits/s` (`<8: 33%`), `m = 23 → 30 → 42 px`, `dh=[-0.085, +0.035]`, `drift=-3.3e-5`.
  - `s=5` (`60 s`): `bot=12.8s`, `104 hits/s`, `sw=77`, `m=35 px`.
  - `s=8` (`60 s`): `bot=15.6s`, `175 hits/s`, `sw=127`, `si=1.09`, `m=54 px`, `dh=[-0.037, +0.033]`.
  - `s=9` (`60 s`): `bot=13.6s`, `127 hits/s`, `sw=104`, `m=34 px`.
  - **`flat` (`noise=0`, `60 s`):** `bot=10.3s`, `114 hits/s`, `sw=86 → 90`, `m=35 px`, `drift=4.0e-8` — spontaneously meanders even with zero initial hills.
- **Note on trade-off:** `bot` (time to first reach the bottom) rose from `~5–7 s` to `~12.8–15.9 s` because the softer `8 px` push band and higher inertia let the advancing nose meander and carve on the way down instead of shooting straight through.
- **Parity, invariants & build:**
  - `bench.mjs`: `shared=4 all_match=1 js_vs_ts_avg=0.965`; `particles` `4413472a finite=1`.
  - `erosion` parity (`3600 f`): `bot=5.4s n=71 er=59.69 dep=25.15 dh=[-0.0405,0.0113] drift=-3.54e-6` (exact).
  - `river` parity (`3600 f`): `bot=5.0s n=109 rm=1220 j=4` (exact).
  - 8 edge cases (`wallPush=0`, `erodeRate=0`, `depositRate=0`, `bankDrift=0`, `bankDrift=4`, `segCapacity=0.01`, `tilt=0`, max-rate + brush sweep) and 5 ledger transitions (`tilt`/`noise`/`seed`/`syncTerrain(true)`/`reset`) all passed with `esc=0` and `|drift| ≤ 7.3e-5` (`reset = 0.0`).
  - `npm --prefix prototype/curve/soap-bubble-simulation/c52 run build` → `dist/index.html 325.57 kB` (`106.72 kB` gzip); Vite on `0.0.0.0:5173` returned HTTP `200` on all updated modules.