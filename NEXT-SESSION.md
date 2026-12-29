# Next session: make the seam one topology (stages 2-4 of `plan-seam-topology.md`)

Branch: `arena/665731fa-river-curve`. Suite 31/31 green, including the new
`experiments/ring_flow_test.js`. Stage 1 of the plan shipped: one end model
(`RIVER.endKind` = `ring|link|exit|missing|pool`), structural ring detection, a ring's tail
feeds its head, `WRAP_SPAN: 1` (a chain may wind one lap — the whole tile — and no more), and
the dormant `LANDING_MAX` gate is gone.

## What is still artificial, in the order to fix it

1. **Two stations per ring vertex.** `wrapSelfDock` splits the reach in two at the contact and
   joins the pieces with `loopBack`/`loopForward` object pointers (`river.js:~1225`). One closed
   reach with `reach.ringAt` = the ring station index replaces it: `endKind` already treats a
   ring as one section, `fuseJoints` already links its two ends, and `WATER.endTarget` only has
   to read `ringAt` instead of the other end. Then delete `loopBack`, `loopForward`,
   `loopBackAt`, `loopForwardAt`, `dockVisit` and their staleness revalidation
   (`releaseStaleJoints`), which is the stale-handover family the previous branch chased.
   Watch: `FLOWGRAPH.isSpring`/`isOutlet` are `!closed && !cutFirst/!cutLast`, so a ring that
   carries a spring would stop being a source — split "closed" (topology) from "is a source"
   (`reach.discharge > 0`) before this step.

2. **The seam edge has no steady potential.** A lifted cycle cannot be one more pinned edge:
   `FLOWLEVELS` solves absolute levels, and a cycle with a one-lap drop has no fixed point. Give
   the ring edge a *forced* conductance: water that arrives passes, drop at least one
   `lapDrop`, no level unknown. Until then `FLOWGRAPH.addReach` returns before the outlet for
   `isPeriodicLoop` reaches, so a ring's share is inherited (`routeQ`) rather than solved, and
   the amount transport does the carrying.

3. **Docks are pseudo-junctions.** A docked mouth keeps two stations (mouth + host landing) and
   moves water with `divertFrac`/`handsOver`/`landingStation`. The real shape is a split host
   vertex: insert the junction station, bond the mouth to it, share one cross-section
   (`fuseJoints` already pools bed and transit amount). That retires `dock.to`, `land` and the
   `dockAt` identity (`plan-junction-fusion.md` defect 2; `plan-mesh-topology.md` items 2-3).

4. **The lap-frame meeting scanner** (`wrapScan`/`wrapHit`/`wrapMeet`/`wrapTouch`/
   `wrapSelfGraze`, `river.js:~947-1140`) exists because growth wanted a meeting the topology
   pass does not report to it. Measured on the default scene it fires once per run
   (`selfDock`) and never for cross-reach (`meet`/`touch`/`graze` = 0). Once stage 1 lands, a
   ring closure is a ring closure, and the topology pass can be told to report the remaining
   case; then the scanner goes.

## Measured baseline (do not re-derive)

- Default scene 64x128, seed 7, tilt 0.2, X+Y wrap, q 0.02: at t=8000 one ring reach
  (`kindF=kindL=ring`, both ends resolve each other), one docked merge, `amount.held=0`,
  `residual 2e-12`, `exported=0`, `stored` keeps every fed unit. Before stage 1:
  `held=1099.8` at t=8000, `10666` at t=12000.
- `WRAP_SPAN: 1` is a representation invariant, not tuning: a second lap retraces the same
  stored cells at one more lift, and ring detection now demands the tail exactly one lap down.
- A 2-lap chain still lands its head and tail on the same folded cell; if `WRAP_SPAN` is ever
  raised, `isPeriodicLoop` correctly refuses it and the tail becomes `pool` — do not read that
  as a regression.

## Standing acceptance (user's terms)

Source Q to max for a few seconds, then 0: water propagates downhill by height gradient, wraps
the seam, keeps flowing to infinity with the amount ledger closed; new rivers join existing ones
as real seamless merged topology (one station set per vertex, no width/angle steps). Old wrong
tests may be deleted; AGENTS.md house rules apply (single-tab indent, no hot-path allocations,
<=600 lines/file, L0 every batch, L1 smoke, bisect-friendly commits, worklog in `archive/`);
`git push` "Invalid username or token" is expected — the user applies it manually.

## Order of work

1. Split "closed" from "has a source" in `FLOWGRAPH.isSpring`/`isOutlet`; suite stays green.
2. `reach.ringAt`: ring closure as one reach; delete the `loopBack`/`loopForward` family and
   rewrite the two `wrap_test` fixtures that assert those fields.
3. Forced seam edge in `FLOWGRAPH` (+ `FLOWLEVELS`): a ring's cycle carries its solved share.
4. Real split vertices for docks; delete `divertFrac`/`handsOver`/`landingStation`/`land`.
5. Delete the lap-frame meeting scanner; `resolveTopology` reports the ring contact instead.
6. Full suite + a 20000-step wrapped run (`amount.held = 0`, `exported = 0`, width bounded) →
   visual check with the user (`archive/1.webp` scene) → P3 lakes per `plan-lakes-central-line.md`.
