# gui.1 controls

the draft's control list, plus the four showings it asks for. every entry is one row in a settings table read by the owning file; the UI never reaches into another file's internals.

## controls

| group | setting | range | default | owner |
|---|---|---|---|---|
| motion | simSpeed (step size, dt = simSpeed/60) | 0.25-32 | 8 | main |
| motion | pause / step / reset | - | - | main |
| source | click: add or remove a water source | - | one at the top | main |
| source | Q near the source (slider) | 0.5-64 | 3 | river |
| terrain | tilt (global map inclination, live 3-D rotation) | 0-4x `S_ref` | 1x | map + render |
| terrain | slope profile: editable ramp under the heightmap, may rise with Y | - | linear | map |
| terrain | noise amplitude | 0-0.1 of a cell | 0.05 | map |
| law | erosion threshold `thr_e`: `v/v_eq` must exceed it before a shore erodes | 0-2 | 1 | law |
| law | deposition threshold `thr_d`: `v/v_eq` must drop below it before a shore deposits | 0-2 | 1 | law |
| law | load scale `c_ref` | 0.2-5 | 1 | law |
| law | migration gain `k_m` | 0-2 | 0.5 | law |
| law | turn angle `theta_max` where `g_turn` halves | 60-150 deg | 100 | law |
| law | tight-angle rule: `damp+cut` / `elastic banks` / `sin law` | - | damp+cut | law |
| law | shore erosion: `k_e`, `k_d` | 0-0.2 | 0.05 / 0.1 | law |
| physics | depth factor `d0` | 0.2-1 | 0.5 | law |
| mass | sourceFeed: loop / graded / clear | - | loop | river |
| mode | water solver: central line / 2 shores / P1 gas / wet region | - | 2 shores (from `0.2`; gas and wet region join with `0.3`/`0.4`) | main |

the thresholds sit in `[0, 2]` because `thr_e = thr_d = 1` is the plain law that settles at `w_eq`: `thr_e` down or `thr_d` up shifts the settled width, `thr_e` above `thr_d` opens the hysteresis dead band (`index.md`'s calibration). bed erosion (`k_e_bed`, `k_d_bed`) joins the table with `0.4`, when the bed starts to carve.

the tilt slider is the draft's "global map inclination tilt is live change - work like rotate map in 3d space to increase angle without need to rebuild heightmap": one slider, one render transform, no heightmap rebuild.

## showings (debug, read-only)

- water speed `v`, suspended sediment `c`, width `w` (`w_eq` overlay where the mode has it), pressure `P` (`0.3` only), `k_eff`, `g_turn`, ground under each shore, and the central-line circle nodes (in-arrows and out-arrows with their share of `Q`).
- centerline view of `0.1` (and of the medial curve in `0.2`), which is the clearest view of `v` vs `v_eq`.
- cursor readout: `w`, `v`, `k`, `c`, `S`, `ground` at the nearest section.
- `d` toggles the panel; a showing that has no owner in the running mode is hidden, never shown disabled.

## sliders that must be live

all of them. no apply button, no rebuild of the heightmap on a slide, no pause-and-resume on a mode change (mode changes rebuild state from the current curves and continue).

## click sources

hover highlights the nearest shore or curve; click adds a source there with the slider's `Q`; a second click removes it. sources live in a small array `{x, y, Q}`; a click never spawns a river directly, the next step's network sees it.

## tests / manual pass

- every slider sweeps its range without a NaN or a freeze.
- `simSpeed = 8` at `Q = 32` on the biggest mode holds 60 fps (`exp.1` reports `step_ms`).
- reset returns to the seeded source and settings, bit-identical.
- switching solver mid-run keeps the drawn water continuous (no jump in `w`, no lost loop).
