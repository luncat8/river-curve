# River data viewer and network sketcher plan

## Scope

`archive/river-central-line-data-view.html` is the archived standalone viewer and overlay network sketcher for simulation reports produced by `REPORT.river` (optionally prefixed with `REPORT.settings`). Its features are ported into the main simulation (`index.html`, `balance.js`, `network.js`, `report.js`, `render.js`, `ui.js`, `main.js`), where `q` renders live per-station discharge unless drawn strokes, pinned nodes, inlet/outlet placement tools, or `ΔQ` are active, and pasted terrain heights guard `heights.set` on matching map dimensions. The archived file remains runnable offline (`file://`) and build-free by loading `../map.js`, `../law.js`, `../curve.js`, `../river.js`, and `../water.js` ahead of its single inline `<script>` tag, preserving the top-level `parseReaches(text)` contract used by `experiments/report_test.js`.

Design elements adopted from the companion prototypes:

- From the original data view: multi-reach parsing (`reach r=N open|closed|remnant`, `series` and `series#N`), exact station `x`/`y` geometry with `kappa` heading-integration fallback, distinct closed-leftover and retired-remnant styling, and a single shared color scale across all visible paths.
- From `prototype/curve/1.html`: panel/toolbar layout, Turbo and BlueRed colormaps with a vertical colorbar legend, `Color by` field selector, layer toggles (banks, centerline, direction arrows, value labels), background grid, `niceRound` scale bar, gradient-filled bank quads with hairline seam stroke, optional Catmull-Rom smoothing (default subdivision `1` so exact coordinates stay un-overshot), summary stats panel, debounced auto-build on paste, and PNG export.
- From `prototype/curve/draw.html`: freehand channel drawing with pointer capture, inlet/outlet placement and dragging with capture-radius ring, automatic inlet/outlet placement, undo/clear, planar graph splitting (endpoint merging, T-junctions via point-to-segment projection, X-crossings via segment intersection), nonlinear Manning head solver, exact point-to-segment hover lookup, and the channel results table with dead-end and disconnected-stroke diagnostics.

Omitted or replaced from those prototypes: single-reach-only parsing, `kappa`-only integration, vertex-only hover lookup, unguarded `drawMarker(null)` rendering, redundant outer `Hin` bisection, spread-based min/max on large arrays, and ignoring `dock`/`q0`/settings metadata or single-stroke self-intersections.

## Coordinate system and overlay model

- All geometry — pasted reaches, retired remnants, drawn strokes, and inlet/outlet markers — lives in a single world coordinate frame.
- World-to-screen mapping `{ ox, oy, pxPerUnit }` is aspect-preserving, centered inside the padded canvas, with `y` increasing downward so `x`/`y` reports match `index.html` and freehand drawing matches screen coordinates.
- When a report is built, the view fits all report paths; subsequent freehand strokes keep the view locked so the canvas does not jump mid-sketch. A `Fit view` action refits all report and drawn geometry. With no report loaded, the canvas initializes at `pxPerUnit = 1`, `ox = 0`, `oy = 0`.
- Screen-space tolerances (`SNAP_PX`, `MERGE_DRAW_PX`, `NODE_GRAB_PX`, `RESAMPLE_PX`) convert to world units via `px / pxPerUnit` so interaction feels consistent across both simulation-cell scales (e.g. `128×256`) and sketch scales (e.g. `1000×620`).
- Report paths keep their exact station coordinates (no resampling). Freehand drawn strokes are resampled to `RESAMPLE_PX / pxPerUnit` before graph construction to remove pointer jitter.
- `Clear drawn` removes only user strokes without clearing the pasted report; `Clear all` clears both strokes, report paths, and markers.

## Report parsing and defaults

- `parseReaches(text)` returns an array sorted by reach index: `{ index, closed, remnant, dock, q0, series }`. `parseNums` ignores empty strings, optional brackets/commas, and truncates at the first non-finite value.
- `parseHeader(text)` extracts optional metadata from `REPORT.settings` (`sim dt=`, `world depth=`, `river q= n= erode= bendX= depositTurn= curvKnee= curvScale= source= cap= deposit=`) and `REPORT.river` (`q0=`, `wMean=`).
- When a new report is built, hydraulic inputs (`Total Q`, `Brush width`, `Depth`, `Manning n`, `Scale = 1`) and the collapsible `Sim law` inputs (`dt`, `erode`, `bendX`, `κ knee`, `κ scale`, `deposit`, `dep turn`, `v_min`, `cap`, `source sat`) seed from the parsed header values when present. On a blank canvas, hydraulic defaults match `draw.html` (`Q = 120`, `W = 40`, `depth = 2.5`, `n = 0.03`, `scale = 2`), and `Sim law` + `Bend loss` initialize from the loaded `LAW` / `RIVER` defaults.
- Reported per-station discharge is derived as `Q_rep = v * w * depth` when `depth > 0` and `v`, `w` are finite (matching `LAW.speed = q / (w * d)`), otherwise falling back to the reach's `q0` when finite.
- Retired `remnant` reaches remain visible and hoverable as report segments, and are excluded from the hydraulic graph so they neither create spurious junctions nor divert flow.
- Top-level DOM setup runs only when a real browser document (`document.querySelectorAll`) is present, keeping `vm`-based parser checks working with a minimal `getElementById` stub.

## Combined graph construction

Active inputs are all non-remnant report reaches (exact stations, per-station `w`) plus all drawn strokes (resampled, constant `stroke.W`).

1. **Terminals**: register `inlet` and `outlet` as fixed nodes `nIn` and `nOut`.
2. **Endpoints**: snap each drawn-stroke endpoint to `nIn`/`nOut` within `SNAP` world units, otherwise merge into an existing node within `MERGE_DRAW`. Report-reach endpoints snap within the tighter report merge radius `MERGE_REPORT = max(0.6, 4 / pxPerUnit)` (and snap to `nIn`/`nOut` when within `SNAP` if `inlet`/`outlet` were placed manually near them).
3. **Interior terminal attachment**: if `inlet` or `outlet` lands within `MERGE_DRAW` of a polyline's interior (and neither endpoint of that polyline already snapped to that terminal), insert a cut at the closest projected point.
4. **T-junctions**: for every polyline endpoint, project onto every other polyline using `closestOnSeg`. Record only the single closest minimum per contiguous run below the merge radius so dense report polylines do not produce sliver edges.
5. **Crossings and self-intersections**: intersect segment pairs between distinct polylines (`i < k`) and within the same polyline (`i === k`, skipping adjacent segments sharing a vertex and pairs whose arc separation is `< 2 * mergeDist`) via `segInt`. Merge intersection points into `nodesG` and record cuts on both sides.
6. **Edge splitting**: sort each polyline's cuts by fractional index `k` and emit one edge per consecutive pair with distinct node IDs (or same node ID when arc length exceeds `2 * mergeDist`, marked `selfLoop = true` so pinched closed loops stay visible with `Q = 0`). Each edge stores `origin` (`'report' | 'drawn'`), source index, station slice `pts`, per-point width `wPts`, arc length `L`, mean width `W`, total absolute turn angle `turn`, equivalent radius `Rc = turn < 0.15 ? 0 : L / turn`, and (for report edges) start/end fractional indices `[k0, k1]` plus mean reported `Q_rep` and `v_rep`.
7. **Reachability and naming**: BFS from `nIn` over non-self-loop edges marks connected edges `active` when `nOut` is reachable. Active edges receive `C1, C2, ...`; active internal nodes receive `J1, J2, ...`.
8. **Auto nodes**: when building a report with no inlet/outlet set, seed `inlet` at the first station and `outlet` at the last station of the first open (else first active) reach. With only drawn strokes, cluster stroke endpoints within `SNAP` and pick the two largest clusters ordered left-to-right.

## Hydraulics and law comparison

Two conductance laws are supported, selected by the `Law` control, with an optional `Compare` checkbox that evaluates both on the same graph:

- **Manning hydraulic radius (`draw`)**:
  - `A = W * d`, `R = A / (W + 2 * d)`
  - `nEff = n * (Rc > 0 ? 1 + kc * (W / Rc) : 1)` (default `kc = 2`)
  - `K = A * R^(2/3) / (nEff * sqrt(L))`
- **Wide-channel bend loss (`repo`, via `RIVER.channelConductance`)**:
  - Evaluates `RIVER.channelConductance(samples, 0, n - 1, n, 1e-6)` with `RIVER.BEND_LOSS` temporarily bound to `Bend loss` (default `RIVER.BEND_LOSS = 0.5`), matching `W * d^(5/3) / (n * sqrt(max(L, 1e-6) + bendLoss * turn * W))`.
- Edge velocities call `LAW.speed(Q, W, d)`. Temporary overrides to `LAW` and `RIVER.BEND_LOSS` execute inside a save/restore wrapper so globals are never leaked across evaluations.

Zero or non-positive `W`, `d`, `n`, or `L` yield `K = 0` without `NaN`.

### Solver

Edge discharge is `Q = sign(h_a - h_b) * K * sqrt(|h_a - h_b|)`, which is positively homogeneous of degree `1/2` in `h`.

1. Iteratively peel degree-1 internal nodes (dead-end trees) onto a stack so their head matches their neighbor directly with exact `Q = 0`.
2. Solve the remaining internal nodes once for normalized boundary heads `h[nIn] = 1`, `h[nOut] = 0` via Gauss-Seidel with per-node bisection until `max |Δh| < 1e-9` (up to `600` sweeps).
3. Restore peeled dead-end heads in reverse order.
4. Compute unit inlet discharge `Q1`. Scale heads by `(Qt / Q1)^2` and discharges by `Qt / Q1` (or `0` when `Q1 <= 0` or `Qt <= 0`). This preserves relative precision across all flow scales without an outer bisection loop.
5. Per active edge store `Q = |q|`, `dir = q >= 0 ? [a, b] : [b, a]`, `share = Qt > 0 ? Q / Qt : 0`, `v = Q / (W * d)` (0 if `W * d <= 0`), and `dh = |h[a] - h[b]|`. Self-loops get `Q = 0`.

When `Compare` is enabled, both laws run and store per-edge primary and alternate `Q`, `v`, `K`, and `ΔQ = Q_repo − Q_draw`, plus summary `H_draw`, `H_repo`, and `max |ΔQ|`. Adaptive number formatting (`fmtNum`) prevents small simulation values (such as `0.020`) from rounding to `0.0`.

## Erosion–deposition balance debug views

All balance-factor view modes share a single fixed RGB scale: **`0` = red (erosion), `1` = green (neutral / no effect), `2` = blue (deposition)**. Modes whose domain is `0…1` or `1…2` use the matching half of the same ramp so `0`, `1`, and `2` keep identical colors across every mode.

Evaluation runs the exact main-simulation pipeline (`CURVE.measureSpacing`, `CURVE.updateCurvature`, `CURVE.lagCurvature`, `CURVE.bendGains`, `WATER.sectionLength`, `LAW.saturation`, `LAW.balanceFactor`, `LAW.depositionFactor`, `LAW.bendCurvature`, `LAW.erosionDrive`, `LAW.bendResponse`, `LAW.depositionBudget`, `WATER.elasticActivity`) in physical units (`x * scale`, `y * scale`, physical `w`, `d`). Because the offline viewer has no terrain heightmap, `E` and `D` are pre-terrain per-step budgets (excluding `MAP.advanceCost` and `MAP.fillCost`).

- **Continuity and direction**: for report reaches at `scale = 1`, `series kappa=` and `series kappaLag=` are reused when present and `CURVE` fills missing curves/gains on the full continuous reach so splitting a reach at a drawn-stroke junction does not zero `κ` or reset `κ_lag` at the junction (unless solved flow reverses on that edge, in which case `CURVE` evaluates downstream along the reversed edge). Drawn edges evaluate downstream along their solved flow direction `dir[0] → dir[1]` and map scores back to `pts` order.
- **Velocity source (`v src`)**: `Auto` (default) uses `series v=` when viewing a report with no drawn strokes and solved `v` once strokes are drawn (or on a blank canvas); `Report` and `Solved` force the respective source when available.
- **Sediment source**: uses `series load=` (evaluated live against `cap`) or `series saturation=` when present on the reach, otherwise seeds `source sat * cap` matching `WATER.seedSediment`. In the ported main-simulation evaluator (`balance.js` and `network.js`), capacity and `depositRate` scale with local `Q / Q_ref` via `LAW.capacity(span, q)` and `LAW.flowScale(q)` (using per-station `s.q` or solved overlay `sol.Q[ei]`, defaulting to `1` when `q` is omitted); `bal_speed` keeps `v_eq² = depositRate / erodeRate`. `BALANCE.alloc` stores its internal array length under `out.bufCap` (not `out.cap`) so it never overwrites the `out.cap` `Float64Array`. The archived standalone HTML remains a frozen reference snapshot.

Modes (under `Color by`):

- `bal_net` (**Net balance, `0…2`**): `E = (straightDrive + bendDrive) * capScale`, `D = LAW.depositionBudget(load, v, dt, depositRate * depFactor * qScale, minSpeed)` (`qScale = LAW.flowScale(q)` in `balance.js`, `1` in the archived standalone HTML); `E + D > 0 ? 2 * D / (E + D) : 1`.
- `bal_curv` (**Curvature erode `κ_eff`, `0…1`**): `1 - clamp(LAW.bendCurvature(κ_eff) / curvScale, 0, 1)` (`0` optimal/max bend erosion, `1` zero bend erosion; `0` at open reach endpoints).
- `bal_curv_raw` (**Curvature erode raw `κ`, `0…1`**): same normalization applied to `κ` before lag, turn-run gain, and local share.
- `bal_speed` (**Water speed, `0…2`**): compares the pure speed coefficients `k_e * v` and `k_d / max(v, minSpeed)` where `v_eq² = depositRate / erodeRate`; `2 * v_eq² / (v * v_eff + v_eq²)` (`1` at `v = v_eq` where `k_e * v = k_d / v_eff`, `2` at `v = 0`, `0` as `v → ∞`).
- `bal_sat` (**Dissolved material, `0…2`**): `2 * sat` (`0` clear water, `1` neutral `sat = 0.5`, `2` saturated `sat = 1`).
- `bal_bend_dep` (**Bend deposit `r³`, `1…2`**): `1 + r³` where `r = LAW.bendResponse(|κ_eff| * w)`.
- `bal_gain` (**Turn-run gain, `0…1`**): `1 - gain` from `CURVE.bendGains`.
- `bal_local` (**Local curvature share, `0…1`**): `1 - (|κ| > 0 ? |κ| / (|κ| + 0.1 * |κ_lag|) : 0)`.
- `bal_cap` (**Capacity clamp, `0…1`**): `1 - capScale` (`0` unclamped, `1` blocked at capacity).
- `bal_elastic` (**Elastic activity, `0…1`**): `1 - WATER.elasticActivity(samples, i)`.

In any `bal_*` mode, report reaches render as per-station gradient bank quads, drawn edges render as per-segment gradient strokes (with optional bank outline and flow width), and the nearest-segment tooltip displays a full color-coded factor breakdown (active factor bolded, `v`/`load` source, `v_eq`, `E` straight/bend split, `D` with load-cap notice, `κ_eff`, `r`, and inner-bank weight). Non-balance modes show a single compact `balance` summary row.

## Rendering

- An offscreen buffer caches the static canvas whenever geometry, settings, or layer toggles change. Hover movement blits the cached buffer and draws only the hover highlight.
- Background grid (`40 px`) and `niceRound` scale bar in bottom-left; vertical colorbar with min/mid/max ticks in top-right (Turbo for sequential fields, diverging BlueRed for signed `κ` and `ΔQ (repo − draw)`), with a wrapped regime-description card (`MODE_DESC`) drawn directly beneath the colorbar (or at the top-right when no data is loaded yet). `fitBounds` reserves `padR = 224` so fitted rivers stay clear of the colorbar and caption card.
- Always-open `Color by` button list (`#cmodeList`) placed to the left of the canvas (with inline ramp swatches, `title` tooltips, and `ArrowUp`/`ArrowDown` navigation; collapses above canvas below `720 px`), grouped into `Flow & geometry` (`Q (solved)`, `v (report)`, `v (solved)`, `w`, `κ`, `|κ|`, `load`, `saturation`, `slope`, `ΔQ (repo − draw)`) and `Balance (0 R · 1 G · 2 B)`. Drawing the first freehand stroke on top of a report switches `Color by` from a report-only field to `Q (solved)` so the solved split is immediately visible.
- Report edges and raw report paths render as gradient-filled left/right bank quads (with `0.75 px` midpoint hairline stroke to avoid anti-alias seams) scaled by `Width scale`, optionally smoothed with Catmull-Rom (`Subdiv`, default `1`, capped so total vertices stay bounded). Drawn strokes render as smoothed centerline strokes (or flow-scaled when `Flow width` is on), with unconnected strokes muted grey. Closed leftovers use a dashed centerline; retired remnants use a muted brown dashed centerline and `rN remnant` tag.
- Layer toggles: `Banks`, `Center`, `Arrows`, `Labels`, `Flow width`, `Nodes`.
- Node markers appear for `INLET`, `OUTLET`, junctions of active degree `>= 3`, degree-2 nodes joining distinct origins/strokes/reaches, and active degree-1 endpoints.
- `drawMarker` returns early when its point is `null`.

## Tooltips and hover interaction

- Tooltips are hidden while drawing a stroke or dragging a marker, and clamp inside the viewport (flipping left/up near edges).
- **Modes**: `Draw`, `Inspect`, `Set inlet`, `Set outlet`. Dragging within `NODE_GRAB_PX` of `INLET` or `OUTLET` repositions it in any mode and re-solves on release. `Ctrl/Cmd+Z` undoes the last stroke outside text fields; `Esc` cancels an active stroke.
- **Node tooltip (priority 1)**: triggers within `14 px` of a node marker (`16 px` for inlet/outlet). Displays:
  - Node name, kind (`Inlet` / `Outlet` / `Junction` / `Dead end`), degree, coordinates, and solved head `h` (plus alternate `h` when comparing).
  - **Incoming (`IN`)** list: edge name, upstream node, source tag (`rN` or `drawn`), `Q`, share `%` of node inflow, and `v` (plus alternate `Q` and `ΔQ` when comparing).
  - **Outgoing (`OUT`)** list: edge name, downstream node, source tag, `Q`, share `%` of node outflow, and `v` (plus alternate `Q` and `ΔQ` when comparing).
  - **Zero-flow** list when stagnant/self-loop edges attach to the node.
  - **Balance row**: `ΣQ_in`, `ΣQ_out`, and `ΔQ = ΣQ_in − ΣQ_out` (tagged `source` at inlet, `sink` at outlet).
  - **Reported currents** block when all incident edges carry `report` data, listing incident `Q_rep` along reach index direction (`rN` upstream/downstream) and reported `ΣQ_in` / `ΣQ_out`.
  - Hover highlight draws a ring on the node, highlights incoming edges in cyan/blue, and highlights outgoing edges in amber/orange matching the tooltip badges.
- **Nearest-segment tooltip (priority 2)**: uses exact `closestOnSeg` over both raw report reach segments (including remnants) and graph edge segments. Triggers within `max(22, halfWidthPx + 10) px` in `Draw` / `Set inlet` / `Set outlet` modes, and at any distance across the canvas in `Inspect` mode. Displays:
  - Edge/reach title, direction or kind (`open` / `closed` / `remnant` / `drawn`), segment index `i→i+1`, arc position `s`, and cursor offset distance when off-center.
  - For report segments: interpolated `w`, `v (rep)`, derived `Q_rep` (noting `v·w·d` vs `q0`), and every other present series (`κ`, `load`, `saturation`, `slope`, `κ_lag`, `migration`).
  - For graph edges: solved `Q` (`%` of total), `v`, `L`, mean `W`, `R_c`, `turn`, `n_eff`, `K`, `Δh`, local segment length `ds`, and alternate `Q` / `ΔQ` when comparing (or `unconnected` when not part of an inlet–outlet path).
  - Hover highlight tints the parent edge, emphasizes the exact local segment `i→i+1`, draws a crisp dot at the closest projected point, and draws a faint dashed leader line from the cursor when farther than `6 px`.

## Stats and results panel

Below the canvas:

- Status messages (auto-placed nodes, disconnected network, auto-switched color mode).
- Summary metrics: head drop `H` (and `H_alt`, `max |ΔQ|` when comparing), junction/intersection counts, `Q inlet`, `Q outlet`, and report totals when a report is loaded (reach/remnant counts, total length, width/velocity ranges, max `|κ|` and min radius).
- Active channel table: `Channel`, `Origin`, `Direction`, `L`, `W`, `R_c`, `n_eff`, `Q`, `Share`, `v` (plus `Q_alt` and `ΔQ` when comparing), and `Q_rep` when present.
- Diagnostics for disconnected drawn strokes and near-zero-flow dead-end or self-loop edges.

## Acceptance and validation

- `node experiments/report_test.js` passes without modification.
- `experiments/data_view_test.js` loads the root simulation scripts (`map.js`, `law.js`, `curve.js`, `river.js`, `water.js`) and the viewer script in `node:vm` and verifies:
  1. `parseReaches` and `parseHeader` handle `dock`, `q0`, empty series, brackets/commas, trailing `NaN`, and all `REPORT.settings` law fields.
  2. T-junctions, X-crossings, and single-stroke self-intersections split into expected nodes and edges.
  3. Overlay combining a real `REPORT.river` reach + closed docked loop + drawn bypass stroke creates junctions and connects to inlet/outlet; retired remnants stay excluded from the active graph.
  4. Both `draw` and `repo` conductance laws match hand-computed `K` and `RIVER.channelConductance`, solving accurately at both large (`Q = 120`) and small (`Q = 0.02`) scales with `|ΣQ_in − ΣQ_out| < 1e-8 * Q` at every internal junction and `Q_in ≈ Q_out ≈ Q_tot`.
  5. Peeled dead-end chains carry exact `Q = 0`.
  6. `nodeCurrents` reports exact incoming, outgoing, zero-flow, and balance entries; `hitTest` prioritizes nodes over segments and finds exact closest projected point on the nearest segment.
  7. Balance-factor evaluation matches `LAW`, `CURVE`, and `WATER` directly (including `bal_sat` at `0 / 0.5 / 1 → 0 / 1 / 2`, `bal_speed` at `0 / v_eq / high → 2 / 1 / →0`, `bal_curv` straight → `1` and tight bend → `→0`, `bal_net` neutral at `sat = 0.5` straight, global `LAW` restoration after `withSimLaw`, and continuous `κ_lag` across a junction split on a report reach).
- `node --check` passes on the extracted viewer script and test script.

### Manual pass list

1. Open `archive/river-central-line-data-view.html` directly via `file://` or HTTP server: verify no console errors with empty canvas (null inlet/outlet).
2. Sketch two crossing/branching strokes, confirm auto-nodes place `INLET` and `OUTLET`, drag both markers, verify flow splits update and `Export PNG` downloads the canvas.
3. Paste a full `REPORT.settings` + `REPORT.river` output (with closed reach and remnant): verify centered top-down rendering, hydraulic defaults seeded from header, remnants dashed brown, and colorbar matches channel colors.
4. Draw a shortcut channel directly across/onto the pasted reach: verify new `J#` junctions appear, flow diverts into the shortcut, `Clear drawn` removes only the shortcut while keeping the report intact.
5. Toggle `Law` between `Manning (draw)` and `Repo (river.js)`, enable `Compare`, and inspect `ΔQ (repo − draw)` coloring, table columns, and tooltips.
6. Hover `INLET`, `OUTLET`, and each `J#` node: verify incoming (blue/cyan) and outgoing (amber/orange) edge highlights, per-branch `Q`/`%`/`v`, and balanced `ΣQ_in`/`ΣQ_out`/`ΔQ`.
7. Hover near a segment in `Draw` mode and across empty space in `Inspect` mode: verify nearest-segment highlight, projected point, leader line, interpolated report values, and tooltip clamping near viewport edges.
