# 2shores.1 — worklog

## shores-mode water-body wiring (phase 3)
changed: prototypes/faces.js fix+feature — fixed broken `wetLoop`/`solvePhase` ray-cast; added `addSource`/`addSink`/`addJunction`/`addReach`, `sync`, `deliver`, `drainLoops`, `cut`/`detachAll`, `crossScan`/`intersect`/`crossAll`, and `step`
changed: prototypes/topo.js fix — removed unused vertex `sideA`/`sideB`; guarded `v.kind` (`source`/`junction`/`sink`) vertices in `merge`, `adapt`, and `relax`
changed: prototypes/river.js, prototypes/shore.js feature — added `RIVER.bindFace` (`setQ`), `RIVER.splitAt`, `RIVER.cutAt`, and `SHORE.pairGap`
changed: prototypes/water.js, prototypes/world.js, prototypes/render.js, prototypes/map.js, index.html feature — wired `WORLD.mesh` sources and `FACES.step` in `shores` mode, union-of-faces + outer-wall rendering in `RENDER.draw`, and `topo.js`/`faces.js` script tags
changed: experiments/face_vote.js, 2shores.1-plan.md, AGENTS.md, prototypes/README.md, findings-pitfalls.md — added `FACES` ray-cast pop check and `faces_shores` source/setQ/cutoff/crossing/render checks
validation: L0 `node --check` on all scripts; L1 `topo_merge` and `face_vote` (`faces_shores sources=2 cut_islands=1 cross_reaches=4 exitQ=36.00`); L2 full experiment suite (`index.html` touched) pass.
decisions: `FACES.sync` samples paired `s.leftPos[si]`/`s.rightPos[si]` starting at `mJoint` past multi-reach junctions so `FACES.chord` equals paired width and branch walls stay outside `snapDist`; `RIVER.splitAt`/`cutAt` and `SHORE.pairGap` live in their owners so `FACES` never calls `NODE` (`NODE` is central-line mode only); `RENDER.draw` fills `state.faces` and strokes only half-edges whose twin is land (`heFace[h ^ 1] < 0`).
pitfalls: phase 2's `FACES.wetLoop` called an undeclared `solve2` (`solvePhase` leftover) when passed `FACES` directly — replaced with horizontal ray-cast; raw bank indices at junctions distort mouth chord and trigger cross-branch snaps (full note in findings).
next: implement the deferred lake-retention comparison controls and per-lake diagnostics in `gui.1-plan.md`, or begin gas pressure mode `P1`.

## figure merge layer (adopted from the soap-bubble reference)
changed: prototypes/topo.js feature — curve mesh: touch merge, crossing connect, acute-junction resolve, length adapt, loop pop
changed: experiments/topo_merge.js feature — merge regression fixtures (cross, graze, touch, hop guard, figures, collapse, pop)
changed: AGENTS.md map — topo.js owner entry; 2shores.1-plan.md — curves-only mode design
validation: `node --check`; `topo_merge` pass. partial per task: only the new area ran; full suite not run.
decisions: adopted from `prototype/curve/soap-bubble-simulation/a` (fetched 2c74274): crossings become shared junction vertices, a grazing degree-4 becomes two Y junctions + bridge wall (`|x|` -> `|v| |^|`), side labels carry across splits so faces can re-derive later. faces re-derived per step with wall-length voting keeps merges conservative (phase 2).
pitfalls: a touch near an endpoint races both figures — creation order decides who acts first; fixtures must pin order. `adapt` eats leftover sliver stubs in the same call (reference behavior).
next: phase 2 — face extraction with wall-length voting (topology.ts port), wire the mesh into the shores mode, virtual lakes over junction blobs

## water bodies over the mesh (phase 2)
changed: prototypes/faces.js feature — half-edge face trace, wall-length voting, end finding, one-step junction routing
changed: prototypes/topo.js feature — vertex side labels, ring-ordered pop with a dry-neck guard, junction relax (2shores.1 plan)
changed: experiments/face_vote.js feature — derive, vote, route, pop, relax and 60-step cycle fixtures
changed: AGENTS.md map, 2shores.1-plan.md design, findings-pitfalls.md
validation: `node --check`; `node experiments/face_vote.js` pass — derive `faces=1 area=240`, crossed squares `faces=3 area=175`, vote merge `q=18 sed=4.75` exact both ways, routing `8.0/2.0` of `10` by mouth width with `held=10`, flat map `held=10` and `0` out, relax spread `1.834 -> 0.000` with length `49.374 -> 44.463`, cycle `steps=60 fed=60 carried=185 held=1 starved=0`. `topo_merge` still pass. partial per task; full suite not run.
decisions: the face walk takes the ring predecessor of the twin (left side inside); wall voting claims the new labels back on every rebuild or the next vote reads ghosts; ends come from a far sweep anchored at the farthest boundary point, mouth width is the neighbour chord; one routing pass, face = conveyor, pool = storage, pools processed top-down; no conducting outlet books retention instead of dividing by zero; a dry loop in water is a neck cutoff and does not pop.
pitfalls: a text patch anchored on a comment that had already moved silently dropped a helper (`solve2 is not a function`) — grep the anchor after each patch; a second `FACES.build` in a fixture votes against the labels of the first. Full notes in findings.
next: wire the bodies into the shores mode — face id on the reach, face `Q` through `RIVER.setQ`, union-of-faces drawing, sources as vertices

## collision split endpoint guard
changed: prototypes/topo.js fix — endpoint-aware edge splitting reuses a near crossing endpoint without producing a self-loop
changed: experiments/topo_merge.js test — endpoint split guard plus a dense 5×5 contact grid settled through repeated bounded passes
validation: L0 `node --check`; L1 `topo_merge` passes — grid settles in 5 passes to 25 degree-4 junctions, 60 edges, one component, zero crossings; `face_vote` passes.
decisions: use the selected shared junction on both crossed edges, but split only edges that do not already end there; this handles either segment orientation and preserves `sideA`/`sideB`.
pitfalls: the prototype `remesh.ts` endpoint-reuse branch always rewired `v1`, which self-looped when reusing `v0`; reference commit `2c74274`.
next: stress repeated merge with near-tangent contacts, junction-adjacent crossings, and post-relaxation geometry.

## junction flow rule (draft: split by height difference x width)
changed: prototypes/node.js feature — junction split is now outlet head drop x width (`NODE.drive`)
changed: experiments/node_cross.js fix — bifurcation expectation follows the new split
changed: 0.4.0-plan.md, prototypes/README.md docs — node rule formula and wording
changed: AGENTS.md law — never run full tests without need, partial per task
validation: `node --check`; partial set for the touched area: `node_graph`, `node_cross`, `node_reach` pass. full suite not run.
decisions: `Q_out ∝ Δh × w` per draft and user; Δh read as the height difference an outlet spans (`S·L`). zero-drop rings still draw nothing.
	bifurcation flips: bigger drop takes more; length no longer resists. sill-based Δh (lake level − outlet mouth) pending user confirmation.
pitfalls: fixtures encode the split rule; re-audit junction assertions when the rule changes (full note to findings on settle)
next: user drawing of the touch → collapse → reconnect sequence; then 2shores.1-plan.md (curves-only model, droplet reconnection, virtual lakes) and the reconnection implementation
