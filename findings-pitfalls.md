# findings and pitfalls for LLM agents

notes from building the law prototype (`prototypes/law.js`, `prototypes/curve.js`, `experiments/law_probe.js`).
each entry: what went wrong or what worked, and the rule that follows.

## a centerline that shifts by its own local curvature is anti-diffusion

`x += (v * kappa) * n` with `kappa` from a three-point stencil is unstable at every resolved wavelength. the discrete Laplacian has eigenvalue `(2cos(q ds) - 2)/ds^2`, so subtracting it with a positive coefficient amplifies every mode; short waves grow fastest.

measured: a `2%` sine perturbation of a straight line grows in every mode, worst at the grid scale. this is the single most expensive mistake to make late — the whole bend loop is built on it.

three things are needed together, not one:
1. **non-local bend measurement** — a centered moving average over `winW` widths. without it, the sawtooth wins.
2. **an explicit stabilizer** — one diffusion sweep, `k <= 0.25` for stability, and `k >= migK * w^2 / ds^2` to beat the anti-diffusion. the window is narrow; check both ends.
3. **constant `ds` resampling** — a grid that follows `L` lets `ds` creep; every rate then creeps with it. meanders must not inflate the step.

with all three, the previous section law measured monotone growth in wavelength and **modes
below `lambda/w ~ 1.5` were damped** (0.46 at `lambda/w = 1.0`, 21.7 at `lambda/w = 24`). Those
numbers are historical, not acceptance bands for the current speed-scaled law. The current
migration response is linear in curvature magnitude and actual speed; it has no curvature
saturation and does not impose a preferred wavelength or width. Rerun the mode sweep before
changing the filter constants. The lag shifts the signal; the centered window is the stabilizer.

## turn damping must reach zero, not a floor

`gain = max(floor, 1/(1+(theta/thetaMax)^2))` keeps a hard bend migrating at `floor` forever. sinuosity then grows without bound because nothing stops the bend from winding. The old-law measurement was sinuosity 268 after 15k steps, 27 cutoffs, grid saturated.

vanishing gain (`(1-u)^2`, elastic mode) bounds it: sinuosity 20, **zero** cutoffs, drift 1.3e-9. the bend stalls and the reach relaxes around it. recommended default.

## width has no equilibrium target; speed controls erosion

the first width law had a `wEq` feedback band and curvature saturation. it pulled channels toward a target width and made the clear-water result depend on an extra controller. those rules are not part of the current design.

current section rates are `E = migK * (v/vRef) * abs(kappa*wRef)` and `D = min(supply * migK * abs(kappa*wRef) / (v/vRef), m/(d*dt))`. Clear source (`supply = 0`) has no depositional budget: all eroded load is carried to the sink. At constant Q, width can only grow from bank erosion; because `v = Q/(w*d)`, the positive erosion rate falls continuously as width expands. There is no `wMin`, `wMax`, width-relaxation term, dead band, or curvature saturation. The elastic turn gain remains an independent bend-resistance rule.

measured with a seeded clear-water reach and cutoff disabled: `w` 10 -> 15.338 over 10k steps, the mean growth rate fell from `1.255e-3` to `8.511e-4` cells per simulated time, and density-sum ledger drift was `2.4e-15`. At finite width `1e6`, the law still returns positive erosion (`2.0e-7` at the probe curvature). A Q change `20 -> 4` scales width by `0.447214` through the Manning reference width.

## mass ledger: density vs volume nearly cost a day

four distinct leaks, all from mixing units:
- `sumEro += (eOut+eIn) * d * ds` while `m[i]` was a **density** updated without `ds`. one side volume, one side density.
- `sumIn += flux[1] * ds` while the receiving segment got `flux[1]` as density.
- resample interpolates a density onto a new grid; the integral is not preserved, so renormalize to the measured total **after** interpolating, and guard `newTotal > 1e-12` (a `0/0` there silently injects mass every step).
- `ch.sumEro += sumE` / `ch.sumDep += sumD` were **dropped entirely** in a rewrite. mass appeared from nowhere for hours of debugging. `grep` the ledger keys after any rewrite of the step loop.
- the source ghost cell (segment 1) is refilled on each advection substep. Do not erode it: that load is overwritten before it can enter the reach, leaking mass at the inlet.

rule: pick one unit for the ledger (density sum), use it in resample, ledger, and advection. cutoffs retire sediment: `sumRetired` must be a ledger term or every cutoff looks like a leak.

## shore sediment lives on the spine sections, and retries scale amounts

The shore engine rebuilds its spine — and its section count — on every committed step, so a sediment array indexed by section belongs to the old spine. Working order (in `river.js`): snapshot widths, arc positions, and load; let `SHORE.step` commit geometry; apply `eroAmt - depAmt` and advect on the old grid; remap by arc length onto the new spine and renormalize the `i>=2` sum, exactly as `CURVE.resample` does. Advecting after the remap would need the same remap earlier and breaks the proven centerline step order.

Retry halving multiplies the displacement factor in `SHORE.step`; the per-section `eroAmt`/`depAmt` must be scaled by the same factor on commit. Scaling only the totals leaves geometry and every geometry test green while the ledger silently drifts by the retry fraction. A rejected step must scale nothing: amounts zeroed, sediment and ledger untouched, which `river_ledger.js` asserts byte-for-byte on the sediment array.

## measure the ledger as an absolute residual, not a ratio

`drift = residual / income` divides by zero when there is no erosion and no feed, and prints `4e11` for a channel that is perfectly conservative. print the absolute residual in the ledger's density-sum units and the ratio separately, and treat income below a threshold as "ratio undefined".

## verification order that would have been faster

1. unit-test the section law alone: erosion scales with actual speed and curvature; clear supply has no deposition; supplied deposition is inverse-speed and load-capped.
2. unit-test Q changes alone: `setQ()` scales width by the Manning reference-width ratio and updates actual speed without changing sediment.
3. unit-test advection alone: put a blob in a straight pipe, run, check `blob = out`. caught a 2x outflow bug immediately.
4. only then run the coupled loop. every coupled diagnostic was ambiguous until the halves were proven.
