# my idea (keep changes minimal, and short)

Goal: game river simulation, self-balancing, smooth behavior

River = two bank curves: left and right (no segments, no central curve) in the physical-bank modes. Optional centerline mode is rethought: one clean curve per reach, with virtual width; shores are not physical geometry.
River bed height is assumed equal between banks.
Water-surface slope along the flow direction drives speed.
River start from source in center of top half of map with Water amount Q

the river eats the heightmap sideways, along the normal of the outer curve: bigger
curvature (water wrapping toward the shore) → faster erosion.

- Erosion ~ bank curvature × actual water speed. Keep elastic bend resistance as a separate rule; do not add a width cap or curvature saturation to slow erosion. Erosion eats the shore heightmap, so the river moves faster in directions where the heightmap has no gradient: less height needs to be eroded to shift the river’s curve in that direction.
- Deposition potential ~ 1 / water speed, but actual deposition cannot exceed the incoming suspended sediment. Sediment carrying capacity and settling rate scale with discharge `Q` (relative to reference `Q`), so weak thin streams saturate quickly instead of cutting like big rivers, while still settling cleanly without choking. Sediment-free (clear) water has no depositional budget until it erodes something; acquired sediment may later deposit and locally narrow the channel. Deposition raises the heightmap slightly above river level. Generally, after meandering we can see flat heightmap in place of eroded terrain heightmap.
- water speed responds to the head difference along the flow; with depth and head slope fixed,  `v = Q / (w * d)`, so speed falls as width grows.
- at constant Q, sediment-free water in a curved channel widens through erosion without limit. With sustained curvature and head, the erosion drive tends toward zero as speed falls (or curvature become too big); later deposition can locally narrow the channel.
- Q sets the hydraulic width scale. When current decreases, wet width contracts by the change in the Manning reference width; the eroded widening history remains as a relative excess. Live `Q` changes enter at the source and flow downstream as a wave rather than jumping across the whole river at once, with width deltas evaluated against an anchored slope so flat eroded pools do not blow up width.

river bed in any case is virtually somewhat under heightmap surface, even if surface is 0. we do not model 3d river bed, this is why we have virtual water deep level - it is constant. so flat 0 heightmap virtually have to erode some height to move river bed. this is come to sediments.

Physical shore-curves cannot cross by construction; Virtual shores in centerline mode is for visual and may intersect, draw it as SDF or other fast way.

no disappearing of water or removing curves; small leftovers is ok to clean.

curve point count: resample by arc length;

## water solver modes

to make proper tests and architecture think what shores are. can shore be unconnected or intersected. how water flow by gradient. what forces prevent shores collapse and make them collapse.


### 2 shores mode

no 'center line'. shores = curves = only can surround water, collapse if no water or shrink, subdivide, merge with other shores. if you can do this without spawning 'distribution nodes' - this will be good. i told again any intersected lines connect and form proper curves, so no intersection possible by design.


### gas pressure mode P1

2 shores curves, between them compressible gas tha flow as heightmap cause pressure change or gravity. 
why not liquid:  without 3d geometry of river bed and shores liquid has no room to spread, but gas can compress.

no any unnatural 'nodes' on intersections, etc. shores curves just merging and relaxing by existing rule to smooth thin angles

other things similar to existing model : erosion and deposition depends on shores angle and speed of flow


### central_line mode — rethought: one curve

The river is one centerline curve per reach. Width is stored virtually at arc-length samples; the two shores may intersect and are never topology-resolved. Initially render only the centerline; later add optional water silhouette using an SDF or another fast method.
A crossing may still create a flow bookkeeping node for Q/sediment splitting (head difference and conductance); a circle is optional debug only, not part of the river geometry. This mode is a simple reference/debug model, not a prerequisite for the other modes.

i expect river as single curve start from source, flow y heightmap gradient, erode heightmap shores, meandering


### Water body + extracted shores mode

Water is the wet region of the heightmap. Each water body's two shores are extracted as its left/right boundary each step. Cannot cross by construction; collapse, shrink, subdivide and merge are just wet-region topology changes. No lake nodes for geometry. Biggest rewrite, most faithful to your description.
Each water body carries its own water-surface elevation profile that must be monotone non-increasing downstream (no uphill flow, ever). Wet = ground elevation below the local water level. Inclination sets the descent; noise moves the shoreline in/out.


### Spline flow path + contour-derived shores mode

Keep a spline per reach for migration/sediment math, but draw and validate shores from the actual wet region, so shores merge smoothly and respond to terrain/noise. Compromise: honest shores, existing meander tuning retained.


## this should not create tight angle.

settings selector Tight-angle rule  Sin law| Elastic banks | Damp+cut:
- sin law with max near 60 degree sounds ok but i prefer more natural calculation, maybe tight angles cause low speed, but i did not find good solution how to solve this without complicated differential speed across river width. same also for deposition speed.
- curves elastic (version E1), bending resistance grows as a bend's total turn angle approaches a soft limit ~200°, damping the runaway; resist to influence that cause bend shores -> slower erosion and sedimentation.




## intersections of rivers

see
prototype/curve/soap-bubble-simulation/
this is good examples, fable looks superior

No distribution nodes in most modes. pay attention how properly distribute current and calculate water speed in this case.
visually it is not difficult to connect intersected curves,
but without distribution nodes it looks like flow will break because we cant calculate river width properly in intersections. but if you can suggest something simple and good solve such cases without addition entities but with only 2 river shores curves - this will be good.  


Central-line mode may use a flow bookkeeping node at any intersection; a circle is optional debug only, not a physical river entity. The normal view remains one clean curve per reach. Virtual shore intersections are ignored. In physical-bank modes, use a wet face/control volume derived from the shores instead of a standalone distribution node. Old river leftovers and lakes may remain and reconnect to the active river.




### erosion modes:

- fixed river bed mode: shore erosion cuts visible heightmap and previously uncarved virtual material down to the constant water depth; both contribute sediment.
- dynamic heightmap (version E1): river dig bed - this change heightmap under river, but do not change river depth. i am not sure about complexity and is it worth to early prototypes. maybe deferred plan.

No 3D bed required.

amount of water -> river width : use Q + hydraulic geometry

**Conserve mass.** Eroded volume = deposited volume + flow out from the map + change in suspended storage.
- Source sediment setting: `clear | Recycle sink sediment to sources`; `clear` is default.
- Clear water sources inject no sediment; eroded load can deposit downstream or be carried to the sink. Recycle is optional and returns sink sediment to active sources weighted by Q; if none are active, retain it in a pending ledger.

## implementation sketch

- Implement common flow math and GUI first; then implement all water modes in parallel.
- Share hydraulics, sediment budgets, source/sink controls and rendering contracts. Mode-specific geometry stays separate.

## heightmap

- heightmap 64×128 (default) or 128×256, typed array (Float32Array), values 0...1
default is 0.5 (using dynamic river bed (version E1)) OR 0 when using global map inclination
+small 2d noise like 0.1 amplitude,  not block-looking
+linear inclination 0...0.1 toward screen bottom (version E1) OR 0 when using global map inclination

render scale to screen, keep aspect


### water height

Water level, — which physical model?
problem of water height - i afraid it will not good work without 3d river bed and detailed geometry. if we assume that water level = heightmap level and water flow by heightmap, and water depth is constant we simplify all. so water will have only 2 variables: width between shores and speed. and in this model water can erode shores and push curves in high precision positions instead of cell-grid. this is base idea or this project why to use shored as curves.

## GUI

- erosion threshold
- deposition threshold
- source sediment: `clear | Recycle sink sediment to sources` (`clear` default)
- water solver mode selector: central-line, two shores, gas pressure P1, water body + extracted shores, spline + contour shores
- simulation speed
- click to spawn/remove water source. slider near it to set Q
- heightmap slope angle (draw heightmap slope, easy to implement as editable triangle under other heightmap features, so slider may increase it across may according to Y), 
- global map inclination tilt slider is live change - work like rotate map in 3d space to increase angle without need to rebuild heightmap
- generation noise hightmap amplitude
- debug, view modes water speed/Suspended sediment/ width (for modes that has) / pressure (for modes that simulate it as gas) / other useful
  (plan extends with: Q, slope S, roughness n, capacity exponent k, migration rate,
  elastic limit, reset)

separate:

### map view modes

- height
- Total height gradient (including global lilt)
- plain (no heightmap color, to read river colors clearly)

### river view modes

- speed
- sediments
- curvature
- balance factors (0 red = erode, 1 green = neutral, 2 blue = deposit), `Q`, width, saturation, slope (in an always-open left sidebar with legend caption)


separate settings for erosion of shores and of river bed


canvas px-per-cell - fit to reasonable, keep aspect ratio; left column for view modes, right panel for IO (`Copy`/`Paste`/`Screenshot`) and `Sim | Loops | Draw | Data` tabs (including overlay sketching with `Dig into sim`, `Default | Curved | Wave` scenes, and small-loop cleanup)

## plan

Start with common flow math and GUI, then implement modes in parallel; centerline is not a prerequisite. Named plans: [overview](../plan.md), [shared flow and GUI](../plan-flow-gui.md), [central-line](../plan-central-line.md), [two shores](../plan-two-shores.md), [gas pressure P1](../plan-gas-pressure.md), [water body + extracted shores](../plan-water-body.md), [spline + contour shores](../plan-spline-contours.md), [erosion modes](../plan-erosion.md), [tight-angle rules](../plan-tight-angle.md).





