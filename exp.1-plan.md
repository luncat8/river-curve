# exp.1 — headless scenario suite

The law is measured, not argued about. This plan turns the prototype probe into the permanent
suite: one scenario file, one runner, fixed-key logs, and a comparison script.

## runner

`node experiments/run.js [scenario...]` loads `index.html`'s script list, executes each script in
one VM context, and runs the named scenarios. Loading order comes from the page, so the suite
cannot drift from what the browser runs.

Each scenario is a plain object: map seed, source list, `Q`, number of steps, checkpoint interval.
No scenario contains a callback and no scenario reads another's state.

## log format

One line per checkpoint, `key=value`, fixed keys, fixed units, nothing a human has to parse:

```
scenario=clear step=6000 t=3000 n=483 amp=1.85 sin=1.00 w=13.54 wStd=2.67 v=0.764 speed=0.764 lamW=11.9 cuts=0 residual=-2.1e-12 drift=2.1e-15
scenario=clear done=1 steps=30000 ms=2058 cuts=0 oxbows=0
```

`v` is speed relative to the current Q's equilibrium; `speed` is actual speed relative to the
reference discharge and width. Keys never change meaning between scenarios. A key that does not
apply prints `na`, never `0`.

## scenarios

| name | purpose |
|---|---|
| `straight` | nothing must happen: `amp = 0`, `wStd = 0`, drift `1e-16` |
| `mild` | seeded bends grow and translate under the elastic bend rule |
| `strong` | larger initial bends exercise elastic resistance without a width bound |
| `lowq` | `Q = 4`: hydraulic width and actual-speed response |
| `flood` | `Q = 120`: hydraulic width and actual-speed response |
| `clear` | no feed: curved channel widens with a decaying positive erosion rate |
| `qdrop` | change `Q = 20` to `Q = 4`: width follows the Manning reference-width ratio |
| `hills` | resistant row: bends deflect, never enter |
| `confluence` | T junction: flow split and ledger |
| `switch` | engine conversion at step 5000 |

## comparison

`node experiments/compare.js a.log b.log` diffs two logs by key and flags `|delta| > 5%`. One
sentence with numbers goes to findings; the raw logs stay. Use it for engine A against engine B,
and for a law constant change against its baseline.

## decisions to keep measured

Every law change ships with before/after logs and a number that moved. The width regression
checks the current rules directly:

| behavior | check |
|---|---|
| clear curved reach | width grows at every checkpoint while the positive erosion rate falls |
| no artificial stop | at very large finite width, erosion remains positive and is lower than at reference width |
| lower discharge | `Q = 20 -> 4` scales width by `wEq(4) / wEq(20)` and lowers actual speed |
| conservation | clear-water ledger drift stays below `1e-9` |

Old width-equilibrium measurements are historical and are not acceptance bands for this law.

## validation

- the suite runs green on a fresh checkout with no setup.
- `node experiments/width_behavior.js` checks unbounded clear growth, a decaying rate, positive erosion at large finite width, Q scaling, and ledger closure.
- every scenario finishes inside 60 s.
- `compare.js` on a log against itself reports zero deltas at every key.

## not in this plan

- rendering tests. The manual pass list in each plan covers look and feel.
