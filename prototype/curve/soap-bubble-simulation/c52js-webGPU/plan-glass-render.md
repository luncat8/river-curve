# Glass rendering — an experimental 3D view of bubbles and mercury (plan)

## Question

The film is drawn as a top-down image: a terrain raster, film lines and gas
discs (`render.js` builds a 2D draw list, `webgpu.js` runs it through six 2D
pipelines). How do we render the gas figures as glass soap bubbles — gas amount
→ pressure → a membrane that rises, so the middle of a cell stands higher than
its pinned edges — and the water figures as a thick, mercury-like liquid layer,
without touching the default renderer, the interaction or the terrain?

## Why the material needs a camera and a light

A membrane has no thickness at the scale of the screen and no colour of its own,
so a top-down orthographic image of one is nearly nothing. Three cues carry
"glass", and all three are geometric:

- **The rim under rotation.** As the camera orbits, a shell's silhouette slides
  against what is behind it and the Fresnel term brightens where the surface
  turns away. Rotation is not decoration here, it is the cue that proves the
  surface is curved and three-dimensional.
- **The sun.** One bright lobe, and a darker side where the surface faces away.
  Without a light direction the membrane is a flat lens shape with no highlight.
- **The refracted background.** The terrain and the film lines behind the shell
  are bent by the wall, and the bend changes as the camera moves. A still image
  can imitate this; only a moving camera makes it read as refraction.

An earlier draft of this plan kept the orthographic view and put the material in
a screen-space pass over the rendered image (offset the colour sample by
`(ior - 1) * ∇h`). That can fake a rim, but it cannot rotate, it has no real
depth order between two bubbles, and it leaves the requested interaction
unimplemented. It is dropped. The physics survives — gas pressure still sets the
membrane height — but the height now displaces a real surface seen through a
real perspective camera.

## Decision

**A separate experimental view with its own camera, its own light and its own
render targets.** It reads the live simulation, renders the same world as glass
and mercury in perspective, and is off by default. The existing 2D presentation,
the CPU default backend and every existing suite stay exactly as they are.

The experimental view owns the canvas while it is mounted: `WEBGPU.frame` is not
called, `GLASS.frame` is. One encoder, one render pass into the MSAA colour
target with the swapchain as resolve target — the same shape as today's pass,
which is the only way to keep the two presentations from fighting over the
canvas. Unmounting hands the canvas back and the next `WEBGPU.frame` redraws the
2D world with no residue.

## Isolation (hard rules)

The view is experimental and must not become a dependency of the default path.

- **New directory `glass/`.** Every file there belongs to the view, carries its
  own `// owns:` header and its own WGSL. Nothing in `webgpu.js`, `render.js`,
  `sim.js`, `map.js`, `mesh.js` or `banks.js` changes.
- **Touch points are enumerable and inert:** one `<script>` tag per glass file in
  `index.html`, one checkbox in the lab panel (`ui.js`), one guarded call in
  `APP.tick` (`main.js`), one script tag and one `ORDER` entry in
  `webgpu-smoke.html`, and the new `harness/suite-glass.js`. If a fifth touch
  point appears, the design is wrong.
- **Off means nothing runs.** The glass files are loaded eagerly because dynamic
  script loading is unreliable from `file://` (classic script tags are fine,
  module loading is not), so inertness is by design instead of by load timing:
  the files define `window.GLASS` and register nothing else. Flag off — no
  pipelines compiled, no buffers allocated, no encoder created, no frame hook
  taken.
- **The flag is explicit and never implied.** `?glass=1` in the URL, or the
  panel checkbox; no other flag turns it on. The default backend stays `cpu`,
  and `backend: gpu` does not imply the glass view.
- **Read-only toward the simulation.** The view copies a snapshot once per frame
  (film nodes and edges, per-face gas and pressure, wet mask and water depth,
  terrain grid) and never writes back. Orbiting the camera must leave the sim
  state hash unchanged.
- **Its own targets.** Today's single pass uses the depth-stencil attachment as
  a *stencil* buffer for the fill rule (`depthWriteEnabled: false`,
  `depthCompare: 'always'`, keep/invert/increment faces), so depth cannot be
  turned on inside it without breaking the 2D fill rule. The glass view
  therefore creates its own colour and `depth24plus` attachments; it never
  reuses or reconfigures the 2D ones.

## Camera

One perspective camera, its own state, independent of the sim's coordinate
convention: sim `(x, y)` maps to world `(x, h * scale, y)` with `+Y` up, so the
map lies in the XZ plane and terrain height becomes the vertical axis.

- Orbit: yaw and pitch by drag, dolly by wheel, `fov` and near/far fixed per
  view preset. Pitch clamped just above the ground plane so the camera never
  goes under the terrain.
- Target at the river scene's centre, distance defaulted to frame the wall.
- Reset button and a default three-quarter view, because a bug in the camera
  must never leave the user unable to get back to the default presentation.
- `rayToGround(px, py)` intersects the picking ray with the `y = 0` plane, so a
  click can still reach the brush in sim coordinates. Interaction mapping is a
  later phase, but the camera exposes it from the start.

## Light

- One directional sun (azimuth, elevation, intensity) — the lobe that makes the
  highlight, drawn from the same uniforms the material uses.
- A two-stop sky/ground ambient gradient sampled by the normal, so surfaces
  facing away from the sun still separate from the background.
- A cheap procedural sky sampled by the reflection vector, standing in for the
  reference shaders' environment cube. A real probe is deferred; the sun plus a
  gradient is enough to read glass, and it costs no texture.
- Everything is a uniform, not a `#define`, so tuning the material never forces
  a pipeline rebuild. The reference set warns about cold compiles from macro
  branching; a debug view cannot afford a one-minute first frame.

## Geometry from the simulation (read-only)

- **Gas → membrane shells.** For each live gas face, fit a lens whose rim sits
  on the film line and whose apex height comes from the membrane equation
  `∇²h = -p` with `h = 0` on the edges and the wall — the small-deflection
  membrane solve, driven by `p = min(PMAX, gas / max(area, A_MIN))`, which the
  sim already computes and conserves every substep. The solve runs on the CPU
  inside `glass/relief.js` (≤ the face count × a small grid, so a few thousand
  cells at most), which keeps it out of the default GPU pipeline and makes it
  testable in node. Each shell is two surfaces: outer, and inner at
  `(1 - wall)` of the size, which is what makes a crossing read as hollow glass
  rather than a solid blob.
- **Water → a thick sheet.** The wet region extruded to the waterline against
  the bed, with a meniscus lift at the contact line. `map.js` has terrain
  height, reserve and the erosion ledger but no per-cell water amount, so depth
  is derived here from the wet mask and the waterline; that derivation is the
  one real approximation in the plan and lives in one function.
- **Film lines → ribbons.** Thin tubes along the edges so junctions and the wall
  survive the change of view and still silhouette against the sky.
- **Terrain → a heightfield mesh** shaded with the existing ramps, so the view
  shows the same world rather than a different one.

## Material

Glass and mercury share one routine with different constants.

Per ray, per shell (the reference's membrane-crossing model, ported to WGSL):

1. Fresnel at the near face with `f0 = ((ior - 1) / (ior + 1))²` (Schlick),
   reflection term added to throughput.
2. Refract in, traverse the chord through the glass wall, refract out — two
   separate faces, so near and far walls are separate events.
3. Beer-Lambert over that chord: `exp(-σ * density * t)`.
4. Thin-film interference from wall thickness and view angle, palette
   `0.5 + 0.5 * cos(2π (d * vec3(1, 0.82, 0.66) + phase))`, modulated by a swirl
   sample — decoration, and the first thing to turn off if it costs too much.
5. Per-channel IOR for dispersion, and one sun lobe (Blinn-Phong with a narrow
   exponent) for the highlight.
6. Crossings bounded by `layers` (6, as in the reference), so a ray through
   several bubbles terminates; depth order is exact because the crossing
   distances are sorted analytically rather than sampled.

Reference dials carried over: IOR 1.45, wall 0.06, absorption density 0.7,
iridescence 0.55, dispersion 0.35. Water: IOR 1.33 with a metallic-weighted
`f0` (0.55–0.85 — mercury, not a puddle), high absorption per metre, no
iridescence, a dark rim and the meniscus band at the contact line.

A **gallery mode** renders the same material on hand-placed objects (1, 4 and 32
of them, matching the reference variants' declared counts) so the material can
be judged and tested without the simulation in the way.

## Phases

- **V0 — skeleton, flag, isolation.** `glass/` files, `window.GLASS`, camera and
  sun on screen, terrain heightfield only, mounted from `?glass=1` and the
  checkbox, `GLASS.mount` / `GLASS.unmount`.
  Gate: flag off reproduces the default frame bit-identically (readback hash of
  the existing visual suite frame); flag on renders terrain from a perspective
  camera; changing yaw and sun azimuth each change the frame hash; unmount
  restores the default frame bit-identically.
- **V1 — geometry.** Membrane shells fitted to the live gas faces, film ribbons,
  the water sheet, terrain mesh.
  Gate: one shell per live gas face, every rim inside its face polygon within a
  pixel, apex height monotone in `fP` and exactly 0 on the film line, water
  sheet absent on dry cells, and no per-frame allocation in the build (counted,
  not assumed).
- **V2 — the glass material.** Crossings, Fresnel, chord absorption, dispersion,
  thin film, sun lobe, gallery mode.
  Gate, by readback of the gallery, never a golden image: the refraction offset
  points against the surface gradient; rim brightness is monotone in IOR; wall
  thickness 0 makes the shell invisible against the background; absorption is
  monotone in chord length; setting dispersion to 0 collapses the channels;
  every pixel finite; two runs byte-identical.
- **V3 — mercury water.** Depth → thickness, per-metre absorption, metallic
  `f0`, dark rim, meniscus band.
  Gate: absorption monotone in depth, dry cells untouched, band width within a
  pixel of its declared thickness, and the depth field closes against the
  wet-cell ledger the terrain suite already reports.
- **V4 — live view and interaction.** Orbit, dolly, reset, sun controls, the
  layers toggle, the live sim snapshot each frame.
  Gate: orbiting leaves the sim state hash unchanged; the frame stays
  deterministic across two runs at fixed camera and sun; cost is reported as a
  split (GPU pass time by timestamp, and the CPU geometry build separately), and
  nothing is compared against the 2D draw-list build as if it were the same work.
- **V5 — suite.** `harness/suite-glass.js` behind `?run=glass`, included by
  `?run=all` only once V2 is green, skipping cleanly with no WebGPU adapter.
  Gate: `?run=glass` green, the existing 70 tests still green, `node --test` 12
  pass, `node smoke.js` PASS with the glass files present but disabled.

## Validation rules (all phases)

- Acceptance is invariants, never bit-equality of pixels and never a golden
  image: sign of the refraction offset, monotonicity in IOR / thickness / depth,
  conservation of the wet-cell ledger, finiteness, determinism.
- The one bit-identical comparison allowed is the default path with the flag
  off — that is the isolation guarantee, not a rendering snapshot.
- Cost numbers are labelled as what they are: a timestamped pass is GPU exec, a
  wall number that waits on the queue includes the wait and says so. The glass
  view is experimental, so its cost is reported, not gated against the default.
- Node mocks validate plumbing only; the material needs the real-browser suite
  (`python3 _run_webgpu-smoke.py` or the `/tmp/br` recipe).

## Measured context (this checkout)

- Renderer: `render.js` builds a 2D draw list (`commands 39 · colour verts
  29 706` for lab, `93 · 64 587` for foam); `webgpu.js` runs six 2D pipelines
  plus the heightmap presentation pipeline, single pass, MSAA resolve into the
  swapchain, depth-stencil attachment used as a stencil buffer — no camera, no
  usable depth. `mesh.js` is 2D tessellation only (circles, rounded rects, ear
  clipping), so the 3D geometry is new work, not a reuse.
- Film: 618 nodes, 620 edges, 8 faces in the test river scene; the wall is a
  rounded rectangle, so the pinned-apex boundary is exact rather than
  approximated.
- Gas: `Σgas` 523 899 with per-face pressure 0.836–1.185 in the lab scene and
  the ledger closing every substep, so the relief solve is driven by a quantity
  that is already conserved.
- Water: no per-cell water amount in `map.js`; depth comes from the wet mask and
  the waterline, and that is the plan's single approximation.
- Reference: `hollow_bubbles` (32 objects, wall 0.06, two faces per shell, 6
  crossings, no marching, exact depth order), `thick_raymarch` (4 objects, 48
  interior steps, 2 bounces), `thick_chain` (same 4 objects, 3 hops).

## Deferred, low priority

- **`thick_chain` hops.** Re-injecting the refracted ray for 2–3 hops is what
  makes glass-behind-glass legible; it lands after the single-crossing model is
  accepted, and is the difference between 32 and 4 objects in the reference.
- **`thick_raymarch` interiors.** A marched SDF of smin-merged touching bubbles,
  for the case where several gas cells must read as one merged blob.
- **Per-bubble swirl and spin** (`uSpin`) for the thin-film bands, and the 2×2
  supersample option.
- **An environment probe.** A small static cube or prefiltered gradient would
  improve the rim at grazing angles; the procedural sky stands in until then.
- **GPU relief solve.** The membrane solve is CPU-side and bounded per face;
  moving it to compute only pays off if the face count grows by an order of
  magnitude.
- **Full interaction in the experimental view** — brush strokes, gas editing and
  UI parity through `rayToGround`, once presentation is settled.
