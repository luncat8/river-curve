# River evolution investigation

## Observations

- The reported clear-water scene (seed 7, noise 0.2, tilt 0.2, erosion 0.05, capacity 0.76) reproduces after 41,390 steps: all 61 sections have both bank advances near their maximum, while mean asymmetric advance is about 0.0000012 cells per step. The terrain ledger closes, but the advance solver treats nearly depleted footprints as almost free to cross on both sides.
- The reported sediment-rich scene has a deposit strip up to 0.072 height units above terrain sampled three cells outward. The current fill target is the pooled waterline plus a constant, not the bank surface.
- Repeated arc-length remapping linearly interpolates positions, which can alter curvature and produces corners when sample counts change. The magnitude and impact require a controlled geometry fixture before changing interpolation.

## Stages

1. Replace the fixed-height deposit target with the adjacent bank surface, using a positive height difference and partial exchange toward it; test unequal heights, tilted terrain, repeated steps, overlapping footprints, sediment availability and ledger closure. Compare the reported sediment-rich setup, including straight sections and changes to the bank itself. A nearby current bank is an approximation, not an immutable original-bank record.
2. Trace geometric bank locations, virtual reserve and actual visible excavation independently. Build a clear-water fixture that measures per-side material and bank motion after depletion. Redesign the exchange and geometry together so movement cannot be fabricated by zero material cost, but can reach fresh shore material instead of simply freezing. Preserve mass and demonstrate sustained asymmetric bend migration on the reported settings and other seeds.
3. Measure curvature and position error during no-motion resampling and sample insertion/removal; compare candidate interpolation methods on straight, sinusoidal and tight bends, including endpoints and sediment conservation. Implement only a method that does not introduce loops or repeated smoothing shrinkage.
4. Run long comparisons for both reports, flat and noisy terrain, different sediment and discharge settings; inspect images and verify no hill above the adjacent bank, continued bend evolution, smooth geometry and ledger closure. Update diagnostics and documentation as needed.

## Progress

- Stage 1 started: deposit exchange samples the current terrain three cells outward per footprint cell and approaches that local height. This is not proof against deposits raising one another's reference, and does not restore the historic bank. Targeted static-bank and ledger fixtures pass.
- Preliminary 15,000-step sediment-rich run closes the ledger but leaves 389.5 mass suspended (capacity parameter 0.76, source 0.55). This indicates the reduced fill sink needs further investigation before the deposition stage is considered complete; no long-run visual claim is made.
- Stages 2–4 remain open; the bank-advance stall and resampling roughness are not yet fixed.

## Validation

Run syntax checks and targeted fixtures at each stage; at completion run the full experiment suite. Manual visual review is still required. Time-step, grid coverage, float precision, boundaries and overlapping sections must be included in the tests; do not infer correctness from a single maximum comparison or from ledger closure alone.
