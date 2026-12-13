# my idea (keep changes minimal, and short)

Goal: game river simulation, self-regulating, smooth behavior

River = two bank curves: left and right (no segments, no central curve). Optional mode (version E1): centerline + per-segment width (is segments good?).
River bed height is assumed equal between banks.
Water-surface slope along the flow direction drives speed.
River start from source in center of top half of map with Water amount Q

the river eats the heightmap sideways, along the normal of the outer curve: bigger
curvature (water wrapping toward the shore) → faster erosion.

- erosion ~ bank curvature × actual water speed. Keep elastic bend resistance as a separate
  rule; do not add a width cap or curvature saturation to slow erosion.
- deposition potential ~ 1 / water speed, but actual deposition cannot exceed incoming
  suspended sediment. A clear-water source has no depositional budget; eroded load is carried
  to the sink, so constant-Q clear water cannot narrow the channel.
- water speed responds to the head difference along the flow; with depth and head slope fixed,
  `v = Q / (w * d)`, so speed falls as width grows.
- at constant Q, a curved clear-water channel widens through erosion without an upper bound.
  Since erosion ~ speed, the widening rate tends toward zero but is never cut off by width.
- Q sets the hydraulic width scale. When current decreases, wet width contracts by the change in
  the Manning reference width; the eroded widening history remains as a relative excess.

shores cannot cross by construction; zero separation is contact, not a positive width floor.

no disappearing of water or removing curves

curve point count: resample by arc length;

## water solver modes



### 2 shores mode

no 'center line'. shores = curves = only can surround water, collapse if no water or shrink, subdivide, merge with other shores. if you can do this without spawning 'distribution nodes' - this will be good. i told again any intersected lines connect and form proper curves, so no intersection possible by design.


### gas pressure mode P1

2 shores curves, between them compressible gas tha flow as heightmap cause pressure change or gravity. 
why not liquid:  without 3d geometry of river bed and shores liquid has no room to spread, but gas can compress.

no any unnatural 'nodes' on intersections, etc. shores curves just merging and relaxing by existing rule to smooth thin angles

other things similar to existing model : erosion and deposition depends on shores angle and speed of flow


### central_line mode

it cant simulate river properly in general scope. but it may be easy and simple to implement.
Centerline good for first because we can debug erosion rate and see visual behavior of just central line without care of shores intersection.
crossing node split flow:
according to width and speeds of streams 
or
according to height difference
probably both approach will work


### Water body + extracted shores mode

Water is the wet region of the heightmap. Each water body's two shores are extracted as its left/right boundary each step. Cannot cross by construction; collapse, shrink, subdivide and merge are just wet-region topology changes. No lake nodes for geometry. Biggest rewrite, most faithful to your description.
Each water body carries its own water-surface elevation profile that must be monotone non-increasing downstream (no uphill flow, ever). Wet = ground elevation below the local water level. Inclination sets the descent; noise moves the shoreline in/out.


### Spline flow path + contour-derived shores mode

Keep a spline per reach for migration/sediment math, but draw and validate shores from the actual wet region, so shores merge smoothly and respond to terrain/noise. Compromise: honest shores, existing meander tuning retained.


## this should not create tight angle.

settings selector Tight-angle rule  Sin law| Elastic banks | Damp+cut:
- sin law with max near 60 degree sounds ok but i prefer more natural calculation, maybe tight angles cause low speed, but i did not find good solution how to solve this without complicated differential speed across river width. same also for deposition speed.
- curves elastic (version E1), bending resistance grows as a bend's total turn angle approaches a soft limit ~100°, damping the runaway; resist to influence that cause bend shores -> slower erosion and sedimentation.




## intersections of rivers


visual example of curves intersection:
one river with one shore curved:
|>
2 rivers with some curve:
|| ||
|| <<
||  \\
then shores touch:
|><|
then collapse to point:
|x|
then form new smooth curves by same rules that gradually smooth angles by adjust erosion/deposition:
|v|
|^|
...
|| //
||//
| |
||\\

No distribution nodes in most modes. pay attention how properly distribute current and calculate water speed in this case.
visually it is not difficult to connect intersected curves,
but without distribution nodes it looks like flow will break because we cant calculate river width properly in intersections. but if you can suggest something simple and good solve such cases without addition entities but with only 2 river shores curves - this will be good.  


keep distribution nodes for simple mode with central line - create just circle node and calculate currents split. this is not special case: any intersection create such node (you may think about it as a lake) until we found better way to draw and represent it) then calculate in-out as current flow. rivers old leftovers and lakes possible. 




### erosion modes:
- fixed river bed mode : erosion eat only shores heightmap. river has zero deep with only virtual constant deep (same across all rivers) to calculate current.
- dynamic heightmap (version E1): river dig bed. i am not sure about complexity and is it worth to early prototypes. maybe deferred plan.

amount of water -> river width : use Q + hydraulic geometry

**Conserve mass.** Eroded volume = deposited volume + flow out from the map
- source loop with out of map sink to keep mass.
- clear water source, lost out of map dissolved in water

## implementation sketch

- both models share code when possible

## heightmap

- heightmap 128×256, typed array (Float32Array), values 0...1
default is 0.5 (using dynamic river bed (version E1)) OR 0 when using global map inclination
+small noise like 0.1 amplitude
+linear inclination 0...0.1 toward screen bottom (version E1) OR 0 when using global map inclination

render scale to screen, keep aspect

### water height

Water level, — which physical model?
problem of water height - i afraid it will not good work without 3d river bed and detailed geometry. if we assume that water level = heightmap level and water flow by heightmap, and water depth is constant we simplify all. so water will have only 2 variables: width between shores and speed. and in this model water can erode shores and push curves in high precision positions instead of cell-grid. this is base idea or this project why to use shored as curves.

## GUI

- erosion threshold
- deposition threshold
- simulation speed
- click to spawn/remove water source. slider near it to set Q
- heightmap slope angle (draw heightmap slope, easy to implement as editable triangle under other heightmap features, so slider may increase it across may according to Y), 
- global map inclination tilt slider is live change - work like rotate map in 3d space to increase angle without need to rebuild heightmap
- generation noise hightmap amplitude
- debug, view modes water speed/Suspended sediment/ width (for modes that has) / pressure (for modes that simulate it as gas) / other useful
  (plan extends with: Q, slope S, roughness n, capacity exponent k, migration rate,
  elastic limit, reset)

separate settings for erosion of shores and of river bed


canvas px-per-cell - fit to reasonable, keep aspect ratio, right side on horizontal layout

## plan

you may start with central line mode, make universal river formula that determine how curves behave and meandering, then add heightmap and ensure start water gradually frow by smooth height gradient.





