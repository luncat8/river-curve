# prototypes

The shared section law and centerline engine are the current simulation prototype. `index.html`
is only a scaffold; the law probes run headlessly and use the same classic scripts as the browser.

```
law.js     owns hydraulics, section rates, sediment supply, and bend damping.
curve.js   owns centerline resampling, Q-driven width scaling, advection, cutoffs, and ledger.
spine.js   owns two-shore correspondence, paired widths, and arc-length spine sampling.
shore.js   owns two shore curves, resampling, section displacements, and neck diagnostics.
water.js   owns engine step dispatch and centerline-to-shore state conversion.
```

## run

```
node experiments/law_probe.js             # fixed-key scenario metrics
node experiments/law_probe.js clear      # clear-water scenario only
node experiments/width_behavior.js       # regression checks for widening and Q response
node experiments/spine_pairing.js        # correspondence, crossings, and spine resampling
node experiments/shore_geometry.js       # shore motion, Q scaling, and conversion
node experiments/shore_long_run.js        # 10k clear and low-discharge geometry stability
node experiments/engine_compare.js        # step-5000 engine switch and width continuity
```

## spine

`SPINE.pair(lx, ly, ln, rx, ry, rn, spine, window, ds)` returns the number of paired sections.
`ds` is optional; without it the output is capped at the denser shore's count. `leftPos` and
`rightPos` hold continuous shore positions for each section. `unmatched`, `maxGap`, and
`minSeparation` report the latest attempt; a failed attempt preserves the previous spine and
sets `valid = false`.
`SPINE.fromCenterline` offsets a centerline into shores; `SPINE.toCenterline` builds the paired
spine without re-simulating. `SPINE.scaleWidth` scales the paired separation about its midpoint.

## shores

`SHORE.initLine` builds a reach, `SHORE.step` applies the shared law to independent shores, and
`SHORE.setQ` applies the Manning width ratio. Failed geometry updates halve displacement and
retry; `rejected` counts steps that could not be committed. A second-difference filter acts only
on shared bank motion, smoothing the centerline without changing the law's differential width
motion. The 64-section monotone projection window preserves correspondence through long-run
shore drift. `SHORE.step` reports erosion and deposition totals but leaves source feed, advection,
and cutoff retirement to `river.js`.

## width behavior

- With clear-water supply (`supply = 0`), deposition has no incoming sediment budget. A curved
  channel can widen by erosion, but cannot narrow at constant Q.
- Erosion is proportional to actual water speed and bend curvature. As a clear-water channel
  widens, speed and the positive erosion rate fall; there is no width cap or width-dependent
  cutoff. The elastic bend rule still acts on turn angle.
- `CURVE.setQ(ch, q)` scales wet width by the Manning reference-width ratio. A Q decrease narrows
  the channel hydraulically, independent of sediment deposition.
- `supply = 1` enables graded source sediment and inverse-speed, load-capped settling. The
  ledger is kept in one density-sum unit, including advection and outflow.

The straight scenario is a control: zero curvature means zero bank erosion. A seeded curve is
used for the clear-water widening check.
