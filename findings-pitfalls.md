# findings and pitfalls

notes for agents. one entry = the lesson, the numbers, what to do.

## plans / law

- width-rate vs bank-rate: the law's `balance` is a rate on `w`. applying it per shore (two-curve modes) doubles the width response against the single-curve mode and breaks cross-mode comparison. per shore: `e/2`, `a/2`; width changes by exactly `e - a` in every mode.
- thresholds gate at `v_eq`, not at 0: `thr_e = 0` settles at `w* = w_eq*(k_e + 0.5*k_d)/(0.5*k_d)`, not `w_eq`. the plain law is `thr_e = thr_d = 1`; each side of the error is then a one-sided exponential and no seed can overshoot on `w` alone.
- a depth cap in the hydraulics silently re-scales equilibrium width: with `d` clamped, settling lands at `Q/(d_cap*v_eq)` and `w_eq ~ sqrt(Q)` fails above the cap's Q. keep `d` uncapped while it is virtual; cap it only where a real bed exists (0.4, at 0.40).
- local `m ~ k` cannot translate a bend: a sinusoid grows or flattens in place (in-phase response). the causal downstream lag `kt_i += (k_i - kt)*ds/(2.5w)` shifts the cut past the apex and the wave travels downstream (measured 7-16 px/100s on a 3px/120px sine).
- migration sign: `k > 0` puts the outer bank on `+n`; `xy += n*m*dt` then grows bend amplitude (outer bank cut). verify with one bumped sine: amplitude must grow (3px -> 15px in 600s), never shrink.

## map

- heights are drawn 16x exaggerated ("1 elevation unit = 16 px"). physics gradients (`dH/ds`, tip steering) must use `nabla h / 16` or terrain noise (0.05 at 24px features) swamps the tilt gradient (S_ref = 1/2560) and the river runs the fall line instead of meandering.

## code

- top-level `const`/`let` in page scripts are NOT properties of a vm sandbox global; experiments cannot read them. page code uses top-level `var` and `function` (also the plain window bindings AGENTS wants).
- geometry on a 1-2 point curve: `theta[n-1] = theta[n-2]` reads `undefined`, `g_turn` returns NaN, and `0 * NaN = NaN` poisons `xy` — then the resample spreads NaN everywhere and growth stops appending. early-return geometry for `n < 3`.
- hump-blind metrics: a coarsened single bend, detrended, has zero sign changes and self-correlates at every lag — autocorrelation lambda and correlation shift both report 0 on the state that matters. measure wavelength by inflection spacing (`2 * mean gap`), translation by cross-correlation of detrended profiles with the lag sign checked against a known wave.

## multi-river / two shores

- the step scratch (`wtr`, `geo`) is single-river: after stepping N rivers it holds only the last one. the renderer must recompute geometry per river for the band and refresh `v` per river for the debug view, or river A silently draws river B's numbers.
- a cutoff must bridge `L`, `R` and `cv.c` together: the load array is indexed by section, so bridging the banks alone leaves `c` riding the looped sections and the next resample pairs each position with the wrong load.
- per-shore apply keeps `m`'s two terms exactly opposite (`rateL += mig`, `rateR -= mig` with the same value), so migration preserves `w` by construction — a `w` drift under a pure bend is a sign bug in that pair, not in the law.

## meander lifecycle (constants as calibrated)

- noise seed -> bend band selection at `lambda ~ 6-11w` (mean 8.4w, t~300s at Q=12) -> amplitude saturates at `~1.25w` where `k_eff` peaks -> belt coarsens toward map scale until the cutoff cycle (0.2) recycles it. a run that only looks at the end state sees one map-scale bend, not the selection.
