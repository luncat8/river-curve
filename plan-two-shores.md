# Two shores plan

## What a shore is

- A shore is the boundary between water and land: a closed directed curve with water on its left. An outline of water winds positive, an island winds negative.
- Left and right are not basic objects. They are a property of the flow: standing in the water and looking downstream, one shore is on each hand. A lake has no left shore, an island has two currents, and a confluence joins the left shore of one river to the right shore of another. No code stores a side or pairs the shores.
- A shore cannot end and cannot cross another. An open end would mean a place where water meets no land. A crossing would mean a place that is both. The only straight part of an outline that is not a shore is a mouth: where water meets the map edge.
- There is no centre line, reach, station or junction object. A confluence, a split and an island are just shapes of the same outline.

## What moves a shore

| Force | Rule |
| --- | --- |
| Cut | The outside of a bend erodes with curvature × speed, limited by sediment capacity and by the land in the way. Grip falls with v² below the valley's own speed, so still water cuts nothing |
| Silting | Slow, overloaded or inner-bend water drops load and builds the shore out, limited by the load present |
| Pressure | A section faster than the valley can sustain pushes its shores apart; a slower one draws them in as far as there is sediment to build with |
| Gravity | Water leans on its lower shore, so bends drift down the valley |
| Rounding | Fourth-order smoothing removes zigzag; corners sharper than 45° open. Still water is not rounded away: the tip of a dead arm stays |

- Only flow holds two shores apart. Depth `d` is fixed, so `v = Q / (w·d)`: a narrowing channel runs faster and reopens itself. Without `Q` nothing resists and the shores close.
- The balanced width follows from `Q` and slope; there is no width cap or floor.
- A shore pressed against a closed map side does not move and exchanges no sediment.

## Contact

- One rule joins and parts: swap the tails of the two facing curves. In one loop this makes two loops, across two loops it makes one.
- Land thinner than `NECK` is gone and the waters join. Water thinner than `PINCH` parts, unless it carries more than a fifth of the weakest spring. A sole channel carries all of it and stays; a silted side arm closes.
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

## Terrain and sediment

- The terrain follows the area the water takes or leaves in each map cell, whichever force moved the shore. A cell that is part wet holds the land of its dry part only, so nothing is cut twice.
- Taken land gives its height above the water and the virtual bed below, `d` deep, to the water beside it. A high bank therefore costs more per unit of advance: the river moves slowly into a hill and quickly into its own old bed.
- Water carries the load down the flow and mixes it across, from the shore that is cut to the one that grows. Clear water deposits nothing.
- Left land is filled as far as nearby load reaches, up to a bar slightly above the water and never above the mean of the solid land around it; the fill closes in on that height smoothly. Without enough load it stays an old bed: a hollow that is easy to take again.
- Slow side arms close first at the neck the river feeds with sediment, then at the other neck. The water between them stays as a lake, which dries slowly into a scar.
- The map edge keeps its first height for the outlet, so a bar at a mouth cannot lift the whole river.

## Views

A view is drawn where the thing happens. What the water does fills the water: speed, sediment, width, bend, saturation, slope, discharge, and the balance of speed, load and widening pressure. What a bank feels is a coloured band along that bank: net cut or fill, bend erosion with and without the flow, inside-bend settling, blocked cut, pull downhill, height of the bank.

Balance views keep the central-line meaning of the colours: 0 red = cuts, 1 green = balanced, 2 blue = builds. Gain, local term, elastic term and discharge difference exist only on a centre line, so they are not offered here; widening pressure, downhill pull and bank height exist only here.

Colours must be calm:

- A scale follows the river slowly. Its top is a multiple of the typical value, not the maximum, so one cell cannot recolour the river. Discharge and saturation have fixed scales.
- Bend fades out in still water, and saturation is measured against a small minimum capacity: a ratio of two near-zero numbers is noise.
- No rule may switch on a hairline difference. Which side of the flow a shore is on, which cell answers for it and how a thin rim cell counts all fade or need a clear margin.

The hover readout adds the water level and how much of the bed below is left. The height view tints old beds dark blue.

## Mass

`terrain + suspended load + exported + pending − input` is constant. Erosion and deposition go through the measured cut and fill of `MAP`. Sediment of a pool that dries goes to the water beside it or to the ground.

## Acceptance

- No shore crosses another; every shore has water on its left and land on its right, at the seed and through long runs.
- Channels that touch have one outline, with no edge inside the water.
- Outflow equals the spring discharge within 10% at every check of a run; a fed river is never cut off.
- Mass residual below 1e-7 in open and loop mode.
- Land 0.15 higher slows the retreat of the same bends clearly; taken land is lower, and part of the left land is rebuilt.
- Sediment concentration grows from spring to mouth when the spring is clear.
- A cut-off bend closes at both necks before its far side is dry.
- Without discharge the shores close. Twice the discharge gives a clearly wider river.
- A fed ring spills over its lowest rim and reaches the map edge.
- Switching to Two shores and back leaves the central-line state unchanged.
- Manual pass: `Cross`, `Rings`, `Curved`, `Default` and `Wave` at both map sizes. Look for smooth joints, even width and a steady frame rate.

## Open

- Pressure and gravity move shores through land at erosion rate 0 as well.
- Clear upper reaches cannot rebuild banks, so they stay slightly wide.
- Other ways to carry sediment: `plan-shore-experiments.md`.
- Long runs straighten slowly; meander amplitude depends on the balance of cut, gravity and pressure.
