# River geometry and ledger validation

Use small deterministic fixtures to separate geometry, hydraulics and mass before combining them. Keep fixed-key logs and a short before/after comparison; a green coupled run is not a substitute for isolating a failure.

## One-scope headless fixtures

- Derive classic-script load order from `index.html`; evaluate it in the same shared scope, as a browser does. Keep `module.exports` guarded; do not rely on top-level `let`/`const` appearing as sandbox object properties. Avoid a separate VM context per script when measuring performance.
- Keep a stable seed and source list. Measure frame/step cost at representative point counts and terrain size. Report separate browser smoke for `file://`, canvas aspect/input, source controls, live tilt/noise, mode selector and pause/step/reset; headless DOM stubs cannot establish these pass.
- For graph assertions compare object identity with `assert.ok(a === b, 'short message')`; do not stringify cyclic reach/shore/graph objects on failure.

## Geometry and migration

- Start with a 0/1/2-point curve, then a straight reach, a mirrored seeded bend, an unequal-bank-sampling fixture and an exact zero-contact fixture. Check finite normals/widths and `Q=0` behavior; zero separation is a topology state, not a positive-width guard.
- Check mutually ordered fractional shore positions and fixed source/outlet coverage against the *previous committed* geometry, not the candidate's shortened ends. Reject/halve an invalid update without losing history. Keep arc spacing tied to arc length, not raw pair count.
- Test a forced neck separately from an evolved one: aligned parallel/anti-parallel limbs, unrelated perpendicular pinch, and a bank-side swap. Assert surviving bank coverage, wet width, dry loop/water, Q/load and rollback, not just the splice return value.
- Detrend a curve and measure downstream displacement from cross-correlation against a known moving sine; verify the sign. Measure wavelength from inflection spacing, and amplitude/sinuosity separately. A single coarse hump and static sinuosity do not prove migration or wavelength.
- For face extraction use the ring predecessor of a half-edge twin to keep the body on the left, reclaim labels after every rebuild, and test two bodies, a crossing lens, an island and repeated merge/split. Use paired shore samples at junction mouths; test that the chord equals paired width instead of a diagonal.

## Ledger and flow

- Define `m_i` as section mass (or a consistently documented density convention); if concentration is diagnostic, derive it separately. For a blob shorter than one grid step, check that transport conserves `before - out + in` and that the sender's departure equals the receiver's arrival exactly once.
- Check section erosion/deposition, Q change and advection separately before coupling. At constant Q, clear curved water widens with a falling positive erosion rate; a Q decrease applies the reference-width delta without resetting eroded excess. Q-only width change is not terrain erosion/deposition; do not book it twice.
- Assert `D <= available incoming/suspended load`. In `clear`, source input is zero and a low-speed gate alone cannot narrow a constant-Q reach. In recycle, return current sink export to active sources weighted by Q, once; if none are active, retain it in `pending`. Restore a source and verify pending is delivered without double-counting. Account for previously staged load separately from this export's allocation.
- Snapshot mass before and after split, merge, cutoff, rejected retry, accepted half-retry and section pruning. Check that a pruned loaded section is transferred, that parent lifetime erosion/deposition is archived, and that a dead loop retains explicit storage. At an interior split, shared endpoint samples must not each receive a full copy of the same interpolated load. A zero-drop edge must not flow; flat head must retain rather than use width-only routing.
- Keep terrain `Δh` (actual stored float deltas), section mass, staged junction load, pending recycle, retained loops, and external sink export distinct. Global closure must include parent history and each amount's single owner; do not rebaseline a failed transaction into apparent success.
- Print both absolute residual and relative drift; mark the relative value undefined when income is effectively zero. Useful fixed keys: `steps`, `q_in`, `q_out`, `m_in`, `m_out`, `suspended`, `staged`, `pending`, `terrain_delta`, `residual`, `drift`, `w_mean`, `w_excess`, `sinuosity`, `migration`, `lambda_w`, `crossings`, `rejected_steps`, `ms_step`.

Branch-specific evidence and rejected approaches: [findings-pitfalls.md](../findings-pitfalls.md).
