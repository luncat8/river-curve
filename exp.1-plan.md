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
scenario=mild step=24000 t=12000 n=6929 amp=106.73 sin=14.41 w=10.01 wStd=0.02 v=0.998 lamW=30.1 cuts=21 drift=1.6e-4
scenario=mild done=1 steps=30000 ms=24748 cuts=38 oxbows=38
```

Keys never change meaning between scenarios. A key that does not apply prints `na`, never `0`.

## scenarios

| name | purpose |
|---|---|
| `straight` | nothing must happen: `amp = 0`, `wStd = 0`, drift `1e-16` |
| `mild` | seeded bends grow, translate, cut off |
| `strong` | gross over-turn: damping holds, width stays |
| `lowq` | `Q = 4`: narrow channel, same constants |
| `flood` | `Q = 120`: wide channel, same constants |
| `clear` | no feed: channel widens, documented and expected |
| `hills` | resistant row: bends deflect, never enter |
| `confluence` | T junction: flow split and ledger |
| `switch` | engine conversion at step 5000 |

## comparison

`node experiments/compare.js a.log b.log` diffs two logs by key and flags `|delta| > 5%`. One
sentence with numbers goes to findings; the raw logs stay. Use it for engine A against engine B,
and for a law constant change against its baseline.

## what a decision looks like

A tuning change ships only with a before/after pair of logs and one number that moved. The
prototype already produced three such decisions:

| decision | evidence |
|---|---|
| centered window, not lag alone | short-wave growth 4.3 -> 0.39 with window on |
| elastic damping, not a gain floor | sinuosity 268 -> 20, cutoffs 27 -> 0 |
| graded feed, not clear water | `wStd` 5.8 -> 0.02, speed 0.66 -> 1.00 |

Anything that cannot be shown this way is a preference, and preferences are cheap to reverse.

## validation

- the suite runs green on a fresh checkout with no setup.
- every scenario finishes inside 60 s.
- `compare.js` on a log against itself reports zero deltas at every key.

## not in this plan

- rendering tests. The manual pass list in each plan covers look and feel.
