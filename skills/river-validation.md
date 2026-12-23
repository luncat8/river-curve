# River geometry and ledger validation

Use small deterministic fixtures to separate geometry, hydraulics and mass before combining them. Keep fixed-key logs and a short before/after comparison; a green coupled run is not a substitute for isolating a failure.

## One-scope headless fixtures

- Derive classic-script load order from `index.html`; evaluate it in the same shared scope, as a browser does. Keep `module.exports` guarded; do not rely on top-level `let`/`const` appearing as sandbox object properties. Avoid a separate VM context per script when measuring performance.
- Cross-file classic scripts resolve `MAP`/`LAW` at call time, and CommonJS has no browser lexical scope: `require`-based fixtures must set those globals before requiring the dependent file. The load-order VM block still covers the browser path.
- Keep a stable seed and source list. Measure frame/step cost at representative point counts and terrain size. Report separate browser smoke for `file://`, canvas aspect/input, source controls, live tilt/noise, mode selector and pause/step/reset; headless DOM stubs cannot establish these pass.
- For graph assertions compare object identity with `assert.ok(a === b, 'short message')`; do not stringify cyclic reach/shore/graph objects on failure.

## Geometry and migration

- Start with a 0/1/2-point curve, then a straight reach, a mirrored seeded bend, an unequal-bank-sampling fixture and an exact zero-contact fixture. Check finite normals/widths and `Q=0` behavior; zero separation is a topology state, not a positive-width guard.
- Test a forced neck separately from an evolved one: aligned parallel/anti-parallel limbs, unrelated perpendicular pinch, and a bank-side swap. Assert surviving bank coverage, wet width, dry loop/water, Q/load and rollback, not just the splice return value.
- Detrend a curve and measure downstream displacement from cross-correlation against a known moving sine; verify the sign. Measure wavelength from inflection spacing, and amplitude/sinuosity separately. A single coarse hump and static sinuosity do not prove migration or wavelength. Run a weak and a strong seed: a seed whose curvature does not dominate the grid zigzag collapses its bend run and looks frozen.
- Before trusting a long run, run the small geometry/ledger fixtures it depends on; a green coupled run with a bounded residual can still hide a splice that dropped bank coverage or a moving-grid resample that is not flux-form. When a fixture fails, isolate the failing operator (resample, advect, junction transfer, shore step) rather than tuning constants.

## Shores

- Test the property, not the bookkeeping: at the middle of every shore edge, a point just left has winding 1 (water) and a point just right has winding 0 (land). This one check catches wrong merges, inner walls, crossings and inverted loops (`assertShores` in `experiments/shore_world.js`).
- Outflow against spring discharge, checked through the run, finds cut-off rivers that a mass ledger never sees.
- Look at pictures at several ages: `node experiments/dump_shore_png.js <steps> <out.png> <scene>`. Lakes, wall hugging and dead arms pass every numeric check.
- When a shore stands still or runs away, print each force per node; the sum hides which one is wrong.

## Ledger and flow

- Define `m_i` as section mass (or a consistently documented density convention); if concentration is diagnostic, derive it separately. For a blob shorter than one grid step, check that transport conserves `before - out + in` and that the sender's departure equals the receiver's arrival exactly once.
- Check section erosion/deposition, Q change and advection separately before coupling. With sediment-free water and sustained curvature/head at constant Q, erosion has no width cutoff and its drive falls as speed falls; a Q decrease applies the reference-width delta without resetting eroded excess. Q-only width change is not terrain erosion/deposition; do not book it twice.
- Assert `D <= locally available suspended load`. In `clear`, source input is zero; sediment-free water cannot deposit, but sediment acquired through erosion can deposit and narrow a downstream section. In recycle, return current sink export to active sources weighted by Q, once; if none are active, retain it in `pending`. Restore a source and verify pending is delivered without double-counting. Account for previously staged load separately from this export's allocation.
- Snapshot mass before and after split, merge, cutoff, rejected retry, accepted half-retry and section pruning. Check that a pruned loaded section is transferred, that parent lifetime erosion/deposition is archived, and that a dead loop retains explicit storage. At an interior split, shared endpoint samples must not each receive a full copy of the same interpolated load. A zero-drop edge must not flow; flat head must retain rather than use width-only routing.
- Keep terrain `Δh` (actual stored float deltas), uncarved virtual subsurface reserve, section mass, staged junction load, pending recycle, retained loops, and external sink export distinct. Global closure must include parent history and each amount's single owner; do not rebaseline a failed transaction into apparent success.
- Terrain fixtures: after a sub-cell carve/fill, assert visible height mass + remaining virtual reserve + all sediment storage/export is unchanged (within float precision). Test untouched flat terrain, revisits, overlap and partial coverage so virtual material becomes sediment exactly once; a fill target that must reach a waterline is stored at the rounded waterline plus one ulp; a plain terrain reset/seed change leaves water state untouched while an explicit regeneration re-carves live bodies and keeps cells outside the bed byte-identical to a generated map. A water-surface profile must be monotone non-increasing downstream and flat ground must not get an invented drop.
- Junction/network fixtures: build a chain of at least three faces and verify the fixed-point Q solve reaches every downstream face (one array-order pass leaves the last at zero); assert blocked/zero-drop outlets retain Q instead of splitting by width; assert each face's through-flow and stored pool are distinct owners; assert a removed face's state lands in its heirs once.
- Print both absolute residual and relative drift; mark the relative value undefined when income is effectively zero. Useful fixed keys: `steps`, `q_in`, `q_out`, `m_in`, `m_out`, `suspended`, `staged`, `pending`, `terrain_delta`, `residual`, `drift`, `w_mean`, `w_excess`, `sinuosity`, `migration`, `lambda_w`, `crossings`, `rejected_steps`, `ms_step`.

Branch-specific evidence and rejected approaches: [findings-pitfalls.md](../findings-pitfalls.md).
