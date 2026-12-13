# prototypes

The law and one centerline engine, before any app scaffold exists. Classic scripts with a guarded
`module.exports`, so the browser and node run the same files.

```
law.js     section law, rating curve, damping modes. no geometry, no state.
curve.js   one centerline: resample, bend measurement, apply, advect, cutoff, ledger.
```

## run

```
node experiments/law_probe.js              # all scenarios
node experiments/law_probe.js straight     # one scenario
```

Log is `key=value` per checkpoint, fixed keys, fixed units. Keys that do not apply print `na`.

## what to expect

| scenario | reading |
|---|---|
| `straight` | `amp=0.00 w=10.000 wStd=0.00 v=1.000 drift=2e-17` — nothing happens |
| `mild` | width inside `10.01 ± 0.02`, bends grow and cut off, drift `~2e-4` |
| `lowq` | `w=4.48` at `Q=4`, same constants |
| `flood` | `w=24.60` at `Q=120`, same constants |
| `clear` | wide and ragged — the documented consequence of no sediment feed |

A number that moves outside these bands is a regression. `exp.1-plan.md` turns this into the
permanent suite.

## knobs that matter

`LAW.p.migK` bend migration rate · `LAW.p.turnMax` turn limit · `LAW.p.turnMode` damping mode ·
`LAW.p.supply` feed (0 clear, 1 graded) · `CURVE.opts.lagW` lag length in widths ·
`CURVE.opts.winW` window half-width in widths. Changing `winW` or `migK` changes the meander scale;
changing the others changes how bends stop.
