# Central-line river — one source-to-sink curve

## Goal

Model a single river as one continuous centerline from a fixed source to an open sink. The centerline migrates down the heightmap's downhill direction, grows meanders, and cuts the terrain along its channel margins. The visible channel is a width-bearing ribbon derived from that one curve; its two edges are rendering offsets, not independently simulated shores.

The central-line implementation is a self-contained, offline browser model with deterministic reset. It is not a planar river network: crossings, bifurcations, sediment transport, and physical-bank contact resolution are outside this mode's contract.

## Representation and terrain

- One ordered series of centerline samples runs from `(0.5, 0)` at the source to `(0.5, 1)` at the sink. Each sample stores position, lateral migration velocity, virtual width, local speed, and bend turn. Samples remain ordered and share a uniform downstream coordinate scaffold.
- The terrain is a deterministic `192 × 320` `Float32Array`. Height is a global downhill grade plus smooth, multi-scale hills and ridges. Bilinear height sampling and central-difference gradients are shared by flow and erosion. Reset restores the exact same terrain and seeded centerline.
- Width belongs to the curve, never to a bank pair. Derive it from source discharge, local flow speed, and bend response; there is no positive-width topology floor, no bank matching, and no collision or welding pass.
- The renderer makes a filled channel ribbon from centerline tangents and the virtual width, then draws the centerline as a subtle highlight. The ribbon edges are display geometry only. Normal rendering shows one uninterrupted river, with source and sink markers; terrain contours provide elevation context.

## Downhill flow and meander

- Evaluate the heightmap gradient at every interior sample. Flow proceeds source-to-sink along the ordered downstream scaffold; local downhill slope sets speed, while the cross-slope gradient steers lateral migration toward lower neighboring terrain. Flat/reversed local slope is bounded for stable display and does not reverse the source-to-sink order.
- A slowly traveling, two-frequency meander target seeds and grows broad bends: `x* = 0.5 + A·sin(14.8y + phase + 0.3) + 0.009·sin(29.2y − 0.65phase)`, with `A` ramping from `0.050` to `0.075` over 10 seconds and phase advancing `0.0025` radians per tick. A damped lateral spring `(target − x)·0.02` with `0.84` velocity retention follows this target; the cross-slope term `−gradientX·0.000025` steers toward lower ground. Smooth the resulting velocity/displacement once with convex weights `(0.2, 0.6, 0.2)` to suppress grid-scale folds without freezing the broad bend. This explicit low-frequency forcing is intentional: local anti-diffusive curvature feedback was unstable at long runtimes. Cap lateral velocity at `0.001` per tick and position to the terrain interior; keep source and sink endpoints pinned.
- Measure tightness over an 11-sample half-window as signed tangent change; apply the selected gain to migration. Keep the selector labels and formulas explicit:
  - **Elastic banks** (default): `gain = max(0, 1 − |turn|/100°)²`; remains zero at and beyond `100°`.
  - **Sin law**: rise as `sin((turn/60°)·π/2)` through `60°`, then fall as `cos(((turn−60°)/40°)·π/2)` to zero at `100°`; remains zero beyond it.
  - **Damp+cut**: `gain = exp(−3.5·(turn/100°)²)`. Every twentieth simulation tick, if a bend exceeds `2.55` radians and its two limbs have lateral separation below `0.11` map units, replace the folded inner run with the endpoint chord, preserving one source-to-sink curve.
- A 30 Hz fixed simulation step limits elapsed-time catch-up. Animation of water flow is a traveling highlight along the centerline, not a second curve or a set of separate river segments.

## Bank erosion

- For each centerline sample, evaluate terrain cells inside `1.9 × width`. Lower terrain with a smooth distance-weighted profile: a dominant cut band centered near `0.62 × width` represents eroding shores; a weaker inner cut opens the channel bed. Scale cut rate by local speed and source discharge. Default erodibility is `0.00012` height units per 30 Hz tick at unit discharge, adjustable from zero to twice that baseline. Clamp only to the terrain's lower bound; do not cap channel width or curvature.
- Apply fractional cuts directly to the heightmap each tick, so the valley and bank relief evolve under the same gradient used by flow. Zero erosion pauses terrain change without freezing centerline flow. Reset is the only operation that restores the initial terrain and curve.

## Controls and rendering

- The right-side control panel provides pause/resume, deterministic reseed, source discharge, bank-erosion strength, and the **Tight-angle rule** selector: `Sin law | Elastic banks | Damp+cut` (Elastic banks selected by default). On narrow screens the controls stack below the map.
- Keep the canvas aspect-ratio matched to the terrain and map all drawing coordinates through the same normalized world transform. Show a compact status and terrain-height legend. No external runtime libraries, fonts, network calls, or build step.

## Implementation map

| File | Ownership |
| --- | --- |
| `map.js` | Heightmap generation, bilinear height/gradient sampling, shore and bed erosion |
| `curve.js` | Centerline samples, migration, turn gain, single-curve cutoff |
| `water.js` | Source discharge, fixed-step clock, flow/erosion sequencing |
| `render.js` | Aspect-preserving terrain and one-ribbon rendering |
| `ui.js` | Settings panel controls and status labels |
| `main.js` | DOM lookup, feature wiring, animation boot |

## Acceptance

- Opening `index.html` offline shows one continuous river from the fixed source to the sink on a visible heightmap. No independently simulated bank curve is created or drawn.
- The centerline responds to height gradients, remains ordered and finite, and develops a visibly sinuous shape; changing tight-angle rules affects migration without changing the single-curve representation.
- Erosion changes terrain preferentially along channel margins, increases with discharge/erosion setting and local speed, and is exactly repeatable after reseed. Disabling erosion leaves terrain unchanged while the river continues to flow.
- Pause/resume, discharge, erosion, all three selector values, rule help, and reset work. Narrow and wide viewports preserve the heightmap aspect ratio and keep controls usable.
- Validate with `node --check` for scripts and a targeted Node smoke test covering finite coordinates, endpoint pinning, terrain cuts, deterministic reset and rule gains. Manually check offline browser rendering, responsive layout, and the visible migration/erosion response.
