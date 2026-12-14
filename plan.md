# River curve — implementation plan

## Scope and order

Build a smooth, self-balancing 2D river game that runs offline from `index.html`. Start with one source in the center of the top half and an open bottom sink. Implement **shared flow math and GUI first**; after their contracts are stable, implement the water modes **in parallel**. Centerline is not a prerequisite for the other modes.

Centerline is rethought as **one clean curve per reach**. Width is virtual; virtual shores may intersect and are not drawn or topology-resolved by default. The two-shore mode remains the explicit physical-bank model; it uses a wet face/control volume derived from shores, not a standalone distribution node.

## Named plans

| Plan | Scope | Order |
| --- | --- | --- |
| [Shared flow math and GUI](plan-flow-gui.md) | Hydraulics, source/sink, sediment boundary, controls, renderer contracts and tests | First; common to all modes |
| [Central-line — one curve](plan-central-line.md) | One centerline per reach; virtual width/shores; optional flow-junction debug | Parallel mode track |
| [Two shores](plan-two-shores.md) | Explicit left/right banks, contact/merge topology, derived wet-face junctions | Parallel mode track |
| [Gas pressure P1](plan-gas-pressure.md) | Compressible gas between shores; pressure/terrain experiment | Parallel mode track |
| [Water body + extracted shores](plan-water-body.md) | Wet-region authority, local water profiles and contour extraction | Parallel mode track |
| [Spline flow path + contour-derived shores](plan-spline-contours.md) | Internal spline for migration; shores from wet-region contours | Parallel mode track |
| [Erosion modes](plan-erosion.md) | Fixed bed and dynamic bed E1; separate shore/bed controls | Shared option; can follow common contracts |
| [Tight-angle rules](plan-tight-angle.md) | Elastic banks, Sin law and Damp+cut; no local curvature saturation | Shared option; can follow common contracts |

## Prototype comparison

| Area | Fable / Plateau | Gemini / Membrane 2D | River decision |
| --- | --- | --- | --- |
| Topology | Planar graph; node-to-edge welding, crossing sweep, parallel-edge fusion, half-edge faces, cached even-odd holes. | Similar half-edge model; nested parents; acute degree-4 → two Y junctions. | Fable is primary. Gemini’s acute-contact idea is optional; river junctions need not use soap’s 120° equilibrium. |
| Curves/performance | Cubic midpoint subdivision, 4th-order smoothing, anti-kink, tangential spacing, bounded substeps, reusable scratch buffers. | Per-frame face rebuilding, many maps/arrays, 5-hop proximity exclusion and collision caps; “biharmonic” force is Laplacian-style in code. | Reuse Fable’s stability ideas, not constants. Dirty-only topology rebuilding, no hot-path allocations; do not suppress opposite-bank/distant self-contact or leave crossings unresolved. |
| UI | Aspect-preserving fit, live controls, hover face, junction markers, FPS/quality fallback. | Deterministic `pipes`/`nested`/`lattice`, drawing, pause/step/reset and pressure labels. | Reuse interaction/debug ideas; settings go on the right (Fable’s are on the left). |
| River suitability | Uniform gas pressure, global gas normalization, sliver leakage and redundant-film popping. | Uniform gas pressure; deletes drained small cells and drops tiny faces. “Water” changes rendering only. | Neither implements Q, terrain, erosion, sediment or directed flow. Do not copy gas normalization, film/cell deletion or a positive width floor. |

References: [Fable simulation](prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh/src/sim/Sim.ts), [Fable UI](prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh/src/App.tsx), [Fable rendering](prototype/curve/soap-bubble-simulation/claude-fable-5.2-xhigh/src/sim/render.ts), [Gemini collisions](prototype/curve/soap-bubble-simulation/gemini-4-hydrogen-xhigh/src/sim/remesh.ts), [Gemini topology](prototype/curve/soap-bubble-simulation/gemini-4-hydrogen-xhigh/src/sim/topology.ts), [Gemini presets](prototype/curve/soap-bubble-simulation/gemini-4-hydrogen-xhigh/src/sim/presets.ts). Both use React/Vite/TypeScript; the river stays build-free, classic-script and offline, with no external fonts or runtime dependencies.

## Shared geometry and hydraulics

- Explicit bank modes use arc-length-resampled curves and a planar graph. Only adjacent samples/edges are exempt from intersection tests. A crossing is a shared junction, not an overpass; zero separation is contact, not a floor. Preserve dry bank/history state and residual water.
- One cross-section solver computes outward displacements `dnL`, `dnR` and sediment `load`. Centerline mode applies `Δcenter = normal·(dnL−dnR)/2`, `Δw = dnL+dnR`; its shores remain virtual. Two-shore mode applies displacements to real banks using temporary medial/normal correspondence, not a stored centerline or bank-arc index pairing.
- Junctions use a wet face/control volume derived from shores; no standalone node or visible circle in physical-bank modes. Centerline may use a flow bookkeeping node; a circle is optional debug only. Balance `ΣQ_in = ΣQ_out + Δstorage` and `Σload_in = Σload_out + Δstored_load`; route only downhill using positive head drop and conductance (candidate `G ∝ w·d·√S/max(L,w)`, outlet weight `G·max(0, Δhead)`; all-zero weights retain inflow). Resolve junction discharge as a fixed point over chained faces (bounded and cycle-safe); one pass in array order leaves downstream faces at zero. Distribute sediment by outgoing Q; retain water in isolated/zero-drop loops.
- Fable's topology order is a good template: integrate → weld node-on-edge contacts → keep spacing (split long edges with a cubic midpoint, merge short edges) → resolve leftover crossings → rebuild faces only while dirty. When a node merge creates parallel edges between the same pair, fuse them and pick the surviving left/right labels by which side of the surviving edge the removed node lay; a higher-degree node keeps its position.
- `v = Q/(w·d)` for `w > 0`; zero-width contact has no through-flow. Virtual `d` is fixed and shared in the baseline; bed height is equal between banks. Fixed-bed head is terrain height plus global tilt. Manning reference: `w_ref = Q·n/(d^(5/3)·√S)` for `S > 0`, with roughness `n`; flat head means no flow.
- `w_ref` seeds reaches and tracks Q/tilt changes; never snap live width to equilibrium. A Q decrease changes wet width by `Δw_ref`, preserving eroded `w_excess`. Removing a source stops future input, not stored water. At flat head, retain water rather than routing it by width alone.

## Shared erosion and GUI rules

- Outer-bank erosion `∝ curvature × actual speed` along the outward normal; no width cap or curvature saturation. Separate elastic resistance grows softly near total turn `≈100°` (use a same-sign bend run's total turn; the taper must not recover past its reference). `Elastic banks` is default; `Sin law` and `Damp+cut` are alternatives. Causal downstream curvature lag starts at `L_lag ≈ 2.5w`; `λ ≈ 10–12w` is a diagnostic, not a guarantee. Smooth/relax the displacement field, never positions with a pass strong enough to cancel bend growth; keep width relaxation (Manning-reference delta) separate from erosion/deposition so a width change does not stamp terrain or feed the mass ledger as erosion.
- Deposition potential `∝ 1/v`; actual deposition never exceeds incoming load. Source sediment setting: **`clear | Recycle sink sediment to sources`**, with `clear` default. Clear: `E = D + exported + Δsuspended_storage`. Recycle: return exported sediment to active sources weighted by Q; if none are active, retain it in an explicit pending ledger rather than discarding it.
- At constant Q, curved clear-water reaches widen without a hard upper bound; rate tends toward zero as speed falls. Thresholds default off; optional capacity `C = a·max(0,v−v_erode)^k` may inform deposition, not suppress baseline erosion solely because width grew. `k` is the capacity exponent, separate from roughness `n`.
- Terrain: deterministic `128×256` `Float32Array`, values `0…1`; fixed/global-tilt baseline 0 plus noise (~0.1); dynamic E1 may use 0.5 plus noise and 0…0.1 local inclination. Global tilt is live without rebuilding terrain; do not double-count tilt. Fractional cell cut/fill accounts for erosion/deposition; shore and bed controls remain separate. Read cut/fill volume from the stored float cell deltas (`sum(heights) + sum(load)` invariant after any sub-cell step; a fill that must reach a waterline needs the float-rounded target plus one ulp); a water surface profile must be monotone non-increasing downstream with no manufactured epsilon drop from flat ground. Terrain regeneration (rebuild heightmap, re-carve live geometry) and watershed reset stay separate so noise/tilt changes do not erase rivers or their history.
- GUI: right-side settings (below canvas on narrow screens); source add/remove/select and nearby Q slider; speed, pause/step/reset, thresholds, tilt/noise, roughness, capacity exponent, migration, elastic limit and sediment setting. Debug views: speed, sediment, width, Q, slope and optional pressure. Mode selector lists all five water modes.

## Acceptance

- Straight reach: downhill flow; steady source Q = sink Q; `v = Q/(w·d)`; no uphill flow or NaN at contact. Junctions conserve Q and sediment at confluence, split, crossing and cutoff; blocked reaches retain water.
- Clear constant-Q curve: width grows without a cap and its rate tends toward zero; source deposits nothing. Q decrease changes wet width by `Δw_ref` without resetting excess. Seeded sediment never deposits more than incoming load. Open sediment residual target `<0.1%`; closed recycle drift target `<0.01%`. Report absolute residual as well as the ratio; a near-zero denominator must not imply failure.
- Centerline: one clean rendered curve per reach, virtual shores may overlap without topology surgery. Physical-bank modes: no stray crossings or disappearing geometry/water. Fixed-seed runs/reset agree; equivalent A/B fixtures share flow and mass behavior. Include an evolved/natural neck as well as a forced contact: a synthetic splice passing is not sufficient.
- Browser smoke: `file://`, source controls, live tilt without terrain rebuild, aspect-correct input/resizing, pause/step/reset and debug views. Manual: smooth bends, no jagged kinks, clear junctions, readable overlays and responsive UI. Measure frame cost at nominal terrain size and representative bank point counts; headless success does not replace this browser pass.

## Older suggestions

[Older notes](draft/outdated-draft-LLM-suggestions.md) contributed shared cross-section physics, downstream `κ_lag`, fractional terrain mass, unified junction balance, optional recycling and comparison tests. Not adopted: default recycling, graded source as a current GUI setting, `d = d0·Q^0.3` as the baseline, positive minimum-width guard, local curvature saturation, universal visible lake nodes and default `Damp+cut`. Elastic banks remain preferred; fixed wavelength and `0.5 ± 0.05` terrain are diagnostics/alternatives, not overrides of the latest defaults.
