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

with all three the law is stable: measured growth is monotone in wavelength and **modes below
`lambda/w ~ 1.5` are damped** (0.46 at `lambda/w = 1.0`, 21.7 at `lambda/w = 24`). there is no
upper cutoff. a true preferred wavelength needs the migration term to fall off for gentle bends
too, which `attack()` does in `kw` but reach-scale geometry dominates at long wavelength.
consequence: judge the behaviour by bounded sinuosity, not by "the growth peak is at N widths" —
that claim is easy to make and false. the outdated draft called the lag filter "mandatory"; the
lag alone is not enough, the centered window is the stabilizer.

## turn damping must reach zero, not a floor

`gain = max(floor, 1/(1+(theta/thetaMax)^2))` keeps a hard bend migrating at `floor` forever. sinuosity then grows without bound because nothing stops the bend from winding. measured: sinuosity 268 after 15k steps, 27 cutoffs, grid saturated.

vanishing gain (`(1-u)^2`, elastic mode) bounds it: sinuosity 20, **zero** cutoffs, drift 1.3e-9. the bend stalls and the reach relaxes around it. recommended default.

## width balance is exact when supply is matched to capacity

a channel whose speed exceeds equilibrium erodes both banks, which widens it, which slows it. that is negative feedback and it works. but deposition is capped by locally suspended sediment, so **clear water widens forever** — measured: `w` 10 -> 15.2, `wStd` 5.8, speed 0.66, never settling.

`'graded'` source feed (inject what the flow can carry near equilibrium) fixes it exactly: `w = 10.01`, `wStd = 0.02`, `v = 0.998` over 30k steps, drift 1.6e-4. this was the expected result, confirmed by measurement, not by argument.

## mass ledger: density vs volume nearly cost a day

four distinct leaks, all from mixing units:
- `sumEro += (eOut+eIn) * d * ds` while `m[i]` was a **density** updated without `ds`. one side volume, one side density.
- `sumIn += flux[1] * ds` while the receiving segment got `flux[1]` as density.
- resample interpolates a density onto a new grid; the integral is not preserved, so renormalize to the measured total **after** interpolating, and guard `newTotal > 1e-12` (a `0/0` there silently injects mass every step).
- `ch.sumEro += sumE` / `ch.sumDep += sumD` were **dropped entirely** in a rewrite. mass appeared from nowhere for hours of debugging. `grep` the ledger keys after any rewrite of the step loop.

rule: pick one unit for the ledger (density sum), use it in resample, ledger, and advection. cutoffs retire sediment: `sumRetired` must be a ledger term or every cutoff looks like a leak.

## measure the ledger as an absolute residual, not a ratio

`drift = residual / income` divides by zero when there is no erosion and no feed, and prints `4e11` for a channel that is perfectly conservative. print `residual` in volume units and the ratio separately, and treat income below a threshold as "ratio undefined".

## verification order that would have been faster

1. unit-test the section law alone with hand values (`w < wEq` widens, `w > wEq` narrows, bend shifts without widening).
2. unit-test advection alone: put a blob in a straight pipe, run, check `blob = out`. caught a 2x outflow bug immediately.
3. only then run the coupled loop. every coupled diagnostic was ambiguous until the two halves were proven.
