### What was updated (`c748c6a`)

- **Shared contracts & physics (`plan.md`, `plan-flow-gui.md`, `plan-erosion.md`, `plan-initial-bed.md`)**
  - Recorded `Q / Q_ref` (`REF_DISCHARGE = 0.02`, defaulting to `1` when omitted) scaling on **both** sediment capacity and deposition settling rate, why cross-sectional area `w·d` is avoided (flat slopes and `w_excess` widening would create free capacity), `q <= 0` holding load idle, `saturation = 1` when `load > 0` and `capacity <= 0`, why thin streams are transport-limited while short wide high-`Q` reaches are detachment-limited (with `Q`-scaled `erosionDrive` left as an optional future knob), and fixed the stale `default 30%` source-sediment contradiction to **`0%` (clear water)**.
  - Recorded downstream CFL-subcycled kinematic-wave `Q` propagation (`c = (5/3)·v`, `qBase` minus `routeDips`) and symmetric Manning-reference width deltas against birth-anchored `slopeRef` (floored by reach-mean slope) from stored `qRef` to local `q` (holding width/refs across zero-head excursions).
  - Updated map sizes to `64×128` (default) / `128×256`, added the missing script owners (`bed`, `balance`, `network`, `report`), documented the 3-column studio layout (open left sidebar with `Height | Total | Gradient | Plain` + 19 river/balance views, always-visible colorbar + caption, IO bar with `Copy`/`Paste`/`Screenshot`, `Sim | Loops | Draw | Data` tabs, `Default | Curved | Wave` scenes, `Dig into sim`, anchored `q`/`width` colorbars, 4-decimal `q`/`load`/`cap` tooltips), and added matching acceptance checks.
- **Central-line, topology, tight-angle & data-view (`plan-central-line.md`, `plan-river-investigation.md`, `plan-tight-angle.md`, `plan-data-view.md`)**
  - Replaced stale `TURN_SCALE ≈ 100°` and zero-tail-only wording with `TURN_SCALE = 200°` and the smooth positive baseline `1 / (1 + 2·|turn|/TURN_SCALE)²`, plus `bendCurvature` (`0.02` knee → `0.1` scale) and `CLOSED_KINK_GUARD` (`tan²(π/n) + 1e-6` floor on closed loops).
  - Updated central-line topology/lifecycle specs: `WELD = √2`, closed-loop endpoint guards (`JOINT_R` / `DOCK_R`), `2 * DOCK_R` cross-reach mouth clearance, direct `TOUCH = 0.75` endpoint snap/dock (no `±WELD` shift across sibling edges), separate geometric pins (`toFirst`/`toLast`) vs acyclic primary `dock.to`, stale `joint`/orphaned `bond` release + remesh, re-reading `river.reaches[i]` after `resolveTopology`, routed closed-loop `routeQ` + `WIDTH_SEED_BLEND = 0.1`, `Tight` dry-only small-loop cleanup (`COLLAPSE_LEN = 18`, `COLLAPSE_RADIUS = 3.5`, `COLLAPSE_MERGE = 8`), and remnant dedup/cap/reconnect (`0.5`, `256`, `recaptured`). Explicitly noted that cross-bridge `routeFlow` still uses only `dock.to` until a multi-node graph solver is added.
  - Documented `Q / Q_ref` scaling in `balance.js`/`network.js` (keeping `bal_speed` at `v_eq² = depositRate / erodeRate`), live `q` off the overlay path, `Paste` `heights.set` dimension guard, and `BALANCE.alloc`'s `out.bufCap` rename (so it never overwrites the `out.cap` `Float64Array`), plus a matching note in `findings-pitfalls.md`.
- **Parallel mode plans (`plan-two-shores.md`, `plan-water-body.md`, `plan-spline-contours.md`, `plan-gas-pressure.md`)**
  - Propagated the shared `Q / Q_ref` capacity + settling-rate contract (not `w·d`), kinematic-wave `Q` + anchored `slopeRef` width delta, `64×128` / `128×256` inside the single `index.html` mode selector, and (for two shores) the endpoint-snap, separate geometric-pin vs routing-parent, and stale-joint-release topology lessons.
- **`draft/draft.md` (minimal changes) & `AGENTS.md`**
  - Made 6 brief targeted edits in `draft/draft.md` (`Q`-scaled capacity & settling, wave-propagated `Q` + anchored slope, `~200°` elastic turn, `64×128 (default) or 128×256`, leftover reconnection, and `plain` map view + left-sidebar / `Sim | Loops | Draw | Data` GUI note).
  - Updated `AGENTS.md`'s `law.js` / `ui.js` file-map entries and `current workstream` block.

---

### Note on finishing central-line mode

Central-line mode is in a solid, usable stopping point (`21/21` tests passing, 60k-step stress clean, `drift <= 1e-15`). Only a few optional/deferred items remain on it (`routeFlow` full multi-node routing for cross-bridges, multi-source add/remove/select, tight-angle rule selector `Sin law | Damp+cut`, erosion/deposition thresholds, optional `Q`-scaled `erosionDrive`, and SDF silhouette / dynamic-bed E1), none of which block starting the next mode.

### Prompt for next session

```text
We finished the central-line mode pass (through commit c748c6a; 21/21 tests passing, 60k-step stress clean) and want to move on to the next water-solver mode.

First, read AGENTS.md, plan.md, plan-flow-gui.md, findings-pitfalls.md, and briefly check the recent commits (5a158be, a326870, c748c6a) to confirm repo conventions and any obvious issues before starting.

Next, inspect the remaining mode plans — plan-two-shores.md, plan-water-body.md, plan-spline-contours.md, and plan-gas-pressure.md — and compare the best candidate to implement next (defaulting to Two shores from plan-two-shores.md, or Water body + extracted shores if you see a stronger reason). Ask me briefly to confirm:
1. Which mode to implement first (and whether to start straight from a minimal architecture/interface plan + mode selector in index.html, keeping central-line untouched and selectable).
2. Whether to leave the deferred central-line/shared items for later (multi-node cross-bridge routing, multi-source add/remove/select, Sin law / Damp+cut selector, erosion/deposition thresholds, optional dynamic-bed E1, and optional Q-scaled erosionDrive).

Then follow AGENTS.md workflow:
- Keep planning separate from implementation (review/tighten the chosen mode plan first, commit & push the plan before coding).
- Stay build-free, file:// friendly, classic <script> globals inside the single index.html entry page (no separate preset/mode HTML files), single-tab indentation, LF, zero-alloc hot paths, and no definition-time cross-file reads.
- Reuse the shared contracts rather than duplicating math: LAW (including REF_DISCHARGE, flowScale, capacity, saturation, and Q/Q_ref-scaled settling rate — never w*d capacity), kinematic-wave Q propagation with anchored slopeRef width deltas, MAP ground/tilt/reserve mass invariant (supporting both 64x128 default and 128x256), and the shared 3-column UI/BALANCE/RENDER pipeline.
- Apply the topology lessons from findings-pitfalls.md (separate geometric endpoint pinning from primary routing parent, snap endpoint hits within tolerance instead of shifting +-WELD into sibling edges, release stale joint/bond flags, keep BALANCE metadata keys disjoint from BALANCE_KEYS, and guard pasted heights.set on matching dimensions).
- Build in small, testable increments with deterministic Node fixtures (L0/L1 per step, L2 when touching shared/boot files or finishing) and start a live preview server with Cache-Control: no-store when ready for visual inspection.
```