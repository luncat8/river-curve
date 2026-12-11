# exp.1 harness

headless node measurement, never loaded by the page. each script replays one scenario: a map, a seed, a settings row, `t` simulated seconds, and a fixed set of metrics in fixed keys and units.

## layout

	experiments/
		lib/vm.js       loads index.html's script list into one VM context
		lib/map.js      scenario maps: flat, tilted (x1, x4, x1/4), noise, hill
		settle.js       straight seed, 3/12/24/40 px starts, Q sweep, S sweep
		meander.js      seeded noise: wavelength, downstream translation, no cutoff on a legal bend
		oxbow.js        forced neck: cutoff, Q=0 loop, lake retained
		share.js        two rivers: crossing (no shared Q), confluence (Q sums), split if enabled, central-line circle node
		mass.js         eroded vs deposited vs exported, loop / graded / clear
		diff.js         two logs -> key deltas over 5%
		logs/           only runs that produced a decision

## keys

	mode=central|shores|gas|wet seed=straight Q=12 S=x4 t=600 w0=24 w_end=6.0 w_err=0.01 overshoot=0 k_max=0.11 cutoff=0 lake=0 fps_step=58 step_ms=1.9
	mode=shores seed=noise Q=12 lambda=9.8w mig=0.37 mass_err=0.0003

`w_err` relative error of settled `w` to `w_eq`; `overshoot` max px past `w_eq` before settling (must be 0 at `k_d = 2*k_e`); `lambda` in channel widths; `mig` px/min of thalweg; `mass_err` relative; `step_ms` from `process.hrtime`, not GPU.

## what the harness must answer

	does the width settle at w_eq at any Q, S, monotonically?     settle
	does a legal bend reach ~10w and translate downstream?         meander
	does a neck close to a lake and never to a crossing?           oxbow
	does a central-line crossing make a circle node with Q sums?    share --mode central
	do crossing / confluence preserve Q, load and width?           share
	does eroded = deposited + exported?                            mass
	do all modes agree at Q_ref, S_ref, straight seed?             diff on mode=
	stays finite at simSpeed 8, Q 32, longest curve?               settle --stress

a scenario that answers none of these is not written.

## baseline

`logs/baseline.log` is refreshed when `0.1` closes and is the reference for `diff.js`. a later plan changing `solver.js` or `hydro.js` diffs against it: over 5% on `lambda`, `w_err` or `mig` is a regression, on `step_ms` a performance one.

## cross-mode comparison

the reference state (`Q_ref = 3`, `S = S_ref`, straight seed, `w = w_ref`) must produce the same `w`, `v` and `lambda` in every mode within 5%. that is one `diff.js` run with `mode=` as the only changed key, and it is the invariant that keeps four solvers from becoming four rivers.

## comparison workflow

1. run mode A -> `logs/a.log`; mode B -> `logs/b.log`.
2. `node experiments/diff.js logs/a.log logs/b.log`.
3. one sentence with the numbers -> `findings-pitfalls.md`.
