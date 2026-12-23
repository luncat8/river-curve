# Two shores plan

## What a shore is

- A shore is the boundary between water and land: a closed directed curve with water on its left. An outline of water winds positive, an island winds negative.
- Left and right are not basic objects. They are a property of the flow: standing in the water and looking downstream, one shore is on each hand. A lake has no left shore, an island has two currents, and a confluence joins the left shore of one river to the right shore of another. No code stores a side or pairs the shores.
- A shore cannot end and cannot cross another. An open end would mean a place where water meets no land. A crossing would mean a place that is both. The only straight part of an outline that is not a shore is a mouth: where water meets the map edge.
- There is no centre line, reach, station or junction object. A confluence, a split and an island are just shapes of the same outline.

## What moves a shore

| Force | Rule |
| --- | --- |
| Cut | The outside of a bend erodes with curvature × speed, limited by sediment capacity. Grip falls with v² below the valley's own speed, so still water cuts nothing |
| Silting | Slow, overloaded or inner-bend water drops load and builds the shore out, limited by the load present |
| Pressure | A section faster than the valley can sustain pushes its shores apart; a slower one draws them in |
| Gravity | Water leans on its lower shore, so bends drift down the valley |
| Rounding | Fourth-order smoothing removes zigzag; corners sharper than 45° open |

- Only flow holds two shores apart. Depth `d` is fixed, so `v = Q / (w·d)`: a narrowing channel runs faster and reopens itself. Without `Q` nothing resists and the shores close.
- The balanced width follows from `Q` and slope; there is no width cap or floor.
- A shore pressed against a closed map side does not move and exchanges no sediment.

## Contact

- One rule joins and parts: swap the tails of the two facing curves. In one loop this makes two loops, across two loops it makes one.
- Land thinner than `NECK` is gone and the waters join. Water thinner than `PINCH` parts, unless it carries more than a small share of the spring discharge.
- A step is: move, respace, contact, repair crossings, drop inverted or dry leftovers. The crossing repair is a net for a fold that closes within one step.
- Seeding takes the union of the drawn channels, so rivers that already touch start as one body of water.

## Water

- The outline is cut by a half-cell grid into exact wet areas and exact open lengths between cells. Water finds every opening, so no junction needs routing rules.
- Level drives flow: `u = C·√slope`, `C = d^(2/3)/n`. The level equation is solved implicitly with a tiny storage term, which keeps a pool without an outlet solvable.
- Solver: conjugate gradients, incomplete Cholesky with cells in flow order, and an exact solve of 8×8 tiles that carries a change from spring to mouth at once.
- Flow is solved every few shore steps; a shore moves far less than a cell in between.
- Sediment and bend memory move in one downhill sweep, implicit for any time step and any split.

## Springs, mouths, overflow

- A spring is a fixed point with a discharge. The shore holds still beside it.
- Water leaves wherever it meets an open map side. The low side of the map is open, and so is the side a channel is drawn to.
- Fed water without a mouth fills its hollow and leaves over the lowest rim. The route is a flood of the map from its open sides, lowest land first. The front covers `Q / d` of new land per time unit until it reaches the edge.

## Mass

`terrain + suspended load + exported + pending − input` is constant. Erosion and deposition go through the measured cut and fill of `MAP`. Sediment of a pool that dries goes to the water beside it or to the ground.

## Acceptance

- No shore crosses another; every shore has water on its left and land on its right, at the seed and through long runs.
- Channels that touch have one outline, with no edge inside the water.
- Outflow equals the spring discharge within 10% at every check of a run; a fed river is never cut off.
- Mass residual below 1e-7 in open and loop mode.
- Without discharge the shores close. Twice the discharge gives a clearly wider river.
- A fed ring spills over its lowest rim and reaches the map edge.
- Switching to Two shores and back leaves the central-line state unchanged.
- Manual pass: `Cross`, `Rings`, `Curved`, `Default` and `Wave` at both map sizes. Look for smooth joints, even width and a steady frame rate.

## Open

- River views (speed, load, curvature) and the hover readout for Two shores.
- Long runs straighten slowly; meander amplitude depends on the balance of cut, gravity and pressure.
