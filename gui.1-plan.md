# Plan gui.1 — Interactive GUI, Clickable Water Sources & Debug Overlays

## Goal

Build the interactive control panel, live mode switches (`Engine`, `Source Feed`, `Tight-Angle Rule`, `Debug View`), canvas click-to-spawn/remove water sources with an anchored `Q` popup slider near the active source, and zero-alloc vector/pixel debug overlays.

## File Ownership

- `gui.js` — owns sidebar controls, source-popup DOM (`Q` slider + remove action), canvas pointer mapping (`screen -> 128×256 map coords`), and event-driven parameter mutation. Never read DOM inside `step` or `render`.
- `render.js` — add `debugMode` rendering (`'normal'` | `'speed'` | `'sediment'` | `'curvature'`) and source/selection indicators.
- `index.html` — add clean semantic control container and embedded `<style>` (no external CSS/fonts, check every element `id` for zero global-name collisions).

## UI Controls & Behavior (`gui.js`)

All controls write directly into `sim`, `terrain`, `hydro.params`, and `render` on `input`/`change`.

### 1. Mode Selectors

- **Channel Engine (`ui-engine`):** `Centerline (Segments)` | `Two Bank Curves` -> calls `sim.setEngine(val)` in place without resetting terrain.
- **Source Boundary (`ui-feed`):** `Sink → Source Loop` (default) | `Graded Equilibrium` | `Clear Water` -> sets `hydro.params.sourceFeed`.
- **Tight-Angle Rule (`ui-tight`):** `Damp + Cut` (default) | `Elastic Banks` | `Sin Law` -> sets `hydro.params.tightMode`.
- **View Mode (`ui-view`):** `Natural` | `Flow Speed` | `Sediment Load` | `Curvature & Normals` -> sets `render.viewMode`.

### 2. Primary Sliders

| Label | Target | Range | Default |
|---|---|---|---|
| Simulation Speed | `sim.speed` | `0 .. 8` (`0` = paused) | `1.0` |
| Map Slope `S` | `terrain.slope` | `0.002 .. 0.10` | `0.020` |
| Erosion Threshold | `hydro.params.vErode` | `0.20 .. 2.00` | `0.75` |
| Deposition Threshold | `hydro.params.vDeposit` | `0.10 .. 1.80` | `0.55` |

### 3. Advanced Hydraulics Group

| Label | Target | Range | Default |
|---|---|---|---|
| Roughness `n` | `hydro.params.manningN` | `0.012 .. 0.060` | `0.025` |
| Capacity Exp `k_exp` | `hydro.params.capExp` | `1.5 .. 3.5` | `2.5` |
| Migration Rate | `hydro.params.migRate` | `0.05 .. 1.00` | `0.35` |
| Elastic Limit (°) | `hydro.params.thetaMax` | `45° .. 160°` | `100°` |

Coupling guard: when `vDeposit` is dragged above `vErode - 0.05`, clamp or nudge so `vDeposit < vErode` (prevents simultaneous erode+deposit thrashing on the same threshold).

### 4. Click-to-Spawn / Remove Water Source + Floating `Q` Slider

- Map pointer conversion: convert `(clientX, clientY)` through `render.screenToMap(x, y)` into `(mx, my) ∈ [0..128, 0..256]`.
- **Click on existing `'source'` node (`dist <= Math.max(4, node.r + 2)`):**
	- Selects the source and anchors the floating source widget (`#ui-src-pop`) 14px beside the node in viewport space.
	- Widget contains:
		- `Q` range slider (`0.1 .. 5.0`, step `0.1`, live numeric badge) updating `node.qSrc` immediately.
		- `Remove` button (also triggered by right-click / `Shift+Click` on the source node): retires the source node (`qSrc = 0`, detaches outgoing pioneer reach if unshared, letting downstream channel drain/abandon cleanly).
- **Click on empty map (`my < H - 8`):**
	- Calls `graph.addSource(mx, my, defaultQ = 1.0)`, selects it, and opens `#ui-src-pop` right next to it for immediate `Q` tuning.
- **Seed & Reset:** numeric seed input + `Reset Map` button calling `sim.reset(seed)` (restores default source at `(64, 24, Q = 1.0)`).

### 5. Debug Overlays (`render.js`)

- `'speed'`: colors wet channel ribbons by `v / vEq` (blue slow `< vDeposit`, green balanced, orange-red fast `> vErode`).
- `'sediment'`: colors reaches by `load / (C + 1e-6)` (cyan hungry/eroding `< 1`, yellow equilibrium `≈ 1`, magenta overloaded/depositing `> 1`).
- `'curvature'`: draws spine/bank vertices, cross-section pairing ticks (in Engine B), normal vectors scaled by `kappaEff`, and bend turn `theta` heat near `thetaMax`.
- Throttled status readout (updated every 15 frames via `textContent`, outside inner loop): active engine, total `Q`, mass balance drift `%`.

## Validation

- **L0:** `node --check gui.js render.js main.js` and scan all `id="..."` in `index.html` against top-level identifiers across `*.js` (zero `window[id]` collisions).
- **L1:** DOM smoke script in Node (stubbing minimal element table or jsdom-free mock) verifying slider handlers mutate `hydro.params`, `sim.setEngine` toggles cleanly, and `screenToMap` round-trips `mapToScreen` within `1e-5`.
- **L2 (Manual Pass List):**
	- Click empty upper map -> new source spawns, pioneer river carves downhill and joins existing river at a circle lake node; floating `Q` slider appears beside source.
	- Drag floating `Q` slider from `0.5` to `4.0` -> river smoothly widens and accelerates downstream without width pop.
	- Remove source -> branch loses `Q` and retires cleanly; remaining source keeps flowing.
	- Switch `Centerline` ↔ `Two Bank Curves`, `Loop` ↔ `Graded` ↔ `Clear`, `Damp+Cut` ↔ `Elastic` ↔ `Sin Law`, and all 4 debug views while running at `4x` speed.
