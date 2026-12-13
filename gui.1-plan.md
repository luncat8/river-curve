# gui.1 — controls, sources, debug views

One settings panel, one row table, one canvas. Controls bind to named parameters; the panel owns
no simulation state.

## panel

| row | control | binds to | range |
|---|---|---|---|
| flow | Q slider | source `Q`, applied through `CURVE.setQ()` | 1 .. 200 |
| terrain | global tilt | map gradient | 0 .. 0.1 |
| terrain | noise amplitude | map noise | 0 .. 0.2 |
| law | bank erosion rate | `migK` | 0 .. 0.3 |
| law | turn limit | `turnMax` | 60 .. 200 |
| law | damping mode | `turnMode` | elastic / sin / damp+cut |
| supply | source sediment | `supply` | clear / graded |
| sim | speed | steps per frame | 1 .. 8 |
| view | mode | render layer | water / speed / width / suspended / pressure |
| action | reset | reseed map and reach | — |
| action | engine | centerline / shores | — |

Live tilt is a view rotation, not a heightmap rebuild: the gradient is applied at sample time, so
dragging the slider is instant and the heightmap is untouched. A Q change rescales wet width by
the Manning reference-width ratio; it does not snap the channel back to a target width between
Q changes.

## deferred lake-hold comparison

Add GUI settings to compare lake sediment retention visually without resetting the scenario:
settled-only retention at 5% and 20% per routed step, retention of 5% of total inlet load,
and per-lake settled-only fractions (default 5%). Show retained load and release per lake,
with a common oxbow and a chain of lakes; compare sediment plumes and conservation. The current
settled-only rule retains all stored load when flow or conducting outlets are absent. A total-inlet
mode must define and account for storage of incoming sediment rather than silently discarding it.

## sources

Click on the map spawns a source at that cell with the current `Q`; click on an existing source
removes it. A floating slider near the cursor sets `Q` while the source is being placed, so the
value is chosen before the reach exists. A source is a `node` of kind `source`, so removing one
is a node removal and the graph re-derives flow on the next order rebuild.

## view modes

| mode | what is drawn |
|---|---|
| water | shores filled, deposit bars tinted, oxbows painted by `h < level` |
| speed | per-section actual speed and `sNorm` through a cool-to-warm ramp |
| width | per-section `w` through a ramp, with the hydraulic reference width marked (not a target) |
| suspended | `m` through a ramp, log scale |
| pressure | node `Q_in` as circle radius, flow split as edge thickness |

Every mode draws the same geometry and differs only in the fill ramp. One draw path, a switch on
the ramp function, no per-mode loops.

## row table

Row specs are data: `{ key, label, min, max, step, kind }`. The panel builds itself from the
table, so adding a control is one row. Each row writes to its named parameter and nothing else;
the simulation reads parameters, never the DOM.

## frame budget

The step is the only heavy part. At `128 × 256` and a 400-point reach the step is about `0.4 µs`
per section, so eight steps per frame at 60 fps is inside budget with room for drawing. Keep the
draw path to two passes: fill, then overlays.

## validation

- dragging every slider while the sim runs: no NaN or stall; clear curved reaches widen while
  actual speed and erosion rate fall, with no positive width ceiling.
- lower Q on a clear reach: wet width contracts by the Manning reference-width ratio without
  adding or removing sediment in the ledger.
- spawn and remove 20 sources: graph order rebuilds, no leak in the node table.
- each view mode renders within one frame at 8 steps per frame.
- reset returns to the seeded state bit-for-bit from the same seed.

## not in this plan

- saving and loading scenarios.
- a graph editor. Nodes are created by the simulation, not by the user.
