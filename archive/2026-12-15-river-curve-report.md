1. Connect erosion output to suspended sediment.

2. Implement deposition and complete the sediment mass ledger.

3. Add simulation playback, pause, step and reset controls.

4. Implement live source discharge and width adjustment.

5. Continue into centerline migration.

All 5 recommended items are implemented and pushed as separate commits. Let me present the preview so you can inspect visually, and summarize:

The recommended-next list is done and pushed to `arena/4bf8868d-river-curve` as separate commits (docs/plans commits first, per AGENTS.md):

**Docs first**
- `b5daf29` plans: initial bed generator, deposition law, section footprints, migration
- `9fb149f` plans: deposition bar height, zero-cost fill rule, ledger terms
- `293ae69` plans: initial bed carves the channel band; reach seeding details

**Implementation**
1. `29e0056` + `6b61a8b` **initial bed generator and live sections** — new `bed.js` owner (8-connected downhill walk with pit jumps, monotone bed envelope, band carve), live waterline/slope/`w_ref` seeding and footprint strips in `river.js`, bilinear `sampleGround`/`justAbove` in `map.js`, normals in `curve.js`
2. `58df058` **erosion → suspended sediment** — `erodeReach` books outer-bank carved `visible + virtual` into the section's `load`, curvature sign picks the bank
3. `b88285e` **deposition + complete ledger** — `1/v` potential capped by local load, inner-bank fill (+ both banks on straight reaches) to `wl + bar height`, `ledgerStart`/`ledgerReconcile` with drift ~1e-15, recycle/pending source feed, `setReachQ`/`setTilt` reference-delta width response with `w_excess` preserved, elastic bend gain
4. `060ad0e` **playback controls** — play/pause/step/reset buttons, speed slider, `advance()`/`stepRiver()`, fixed-step loop
5. `a024f16` **live source Q + roughness** — reference-width response controls in the panel
6. `fb82289` **centerline migration** — causal κ lag, squared elastic taper (0 at 100°, no recovery), 2-pass convex smoothing on the signed displacement only, in-place arc remap carrying geometry/width/load conservatively
7. `eb99cc8` worklog, `d0a19cc` pacing, `83af122` workstream update

**Validation**: `node --check` on all changed scripts; new `initial_bed_test`, `sediment_ledger_test`, `migration_test` plus the existing seven fixtures all pass. A 1000-step live run closes the ledger with drift 5.5e-15 at 0.68 ms/step, waterline monotone, no NaNs.

A preview server is running on port 8000 (`index.html`). Please check that the river now flows, erodes bends, deposits bars and meanders — does it look as expected? If you want to continue, the natural next steps are the sediment/width/Q/slope debug views and threshold/capacity/migration sliders from `plan-flow-gui`, or starting the mode selector.