# Glass rendering — an experimental 3D view of bubbles and mercury (plan)

## Question

The default view renders the simulation top-down: a terrain raster, film lines
and gas fills (`render.js` builds a 2D draw list, `webgpu.js` runs it through
six 2D pipelines). How do we render the gas figures as glass soap bubbles — gas
amount → pressure → a membrane that rises, tallest away from its pinned edges —
and the water figures as a mercury pool lying in a channel that is carved below
the surrounding ground, without touching the default renderer, the simulation,
the 2D interaction or the terrain?

## Why the material needs a camera and a light

A membrane has no thickness at screen scale and no colour of its own, so a
top-down orthographic image of one conveys almost nothing. Three cues carry
"glass", and all three are geometric:

- **The rim under rotation.** As the camera orbits, a shell's silhouette slides
  against what lies behind it and Fresnel reflectance brightens where the
  surface turns away. Rotation proves the surface is curved and
  three-dimensional.
- **The sun.** One bright specular lobe, and a darker side facing away. Without
  a light direction a membrane reads as a flat lens with no highlight.
- **The refracted background.** Terrain, film lines and farther shells bend
  behind the wall, and the bend shifts continuously as the camera moves. A
  static screen-space UV offset cannot rotate, has no depth order between
  overlapping bubbles, and leaves the 3D orbit cue absent.

Gas pressure still sets the membrane height, but that height displaces a real
3D surface viewed through a perspective camera.

## Decision

**A separate experimental view with its own camera, light, shaders and render
targets.** It reads the live simulation without mutating it, renders the same
world as glass and mercury in perspective, and is off by default. The existing
2D presentation, the CPU default backend and every existing suite stay
unchanged.

While mounted, the experimental view owns the canvas: `APP.drawFrame` calls
`GLASS.frame` instead of `APP.gpu.render`, and `APP.wireInput` bypasses its 2D
brush/gas pointer and wheel handlers so orbiting never mutates the simulation.

### Device sharing and single-encoder multi-pass rendering

Because WebGPU cannot sample a colour attachment that is currently bound for
writing in the same render pass, refraction of terrain, film lines and farther
shells uses **one command encoder** with multiple passes over glass-owned
targets matching the active swapchain/target `format` (`bgra8unorm` or
`rgba8unorm`):

1. **Opaque pass.** Renders the procedural sky, terrain heightfield mesh (or
   flat rounded dish for non-river scenes), film and wall ribbons, mercury water
   sheet, and optional river beads into a glass-owned 4× MSAA colour texture
   (`storeOp: 'store'`, simultaneous `resolveTarget: sceneTex`) and a
   glass-owned 4× MSAA `depth24plus` texture (`storeOp: 'store'`, usage
   `RENDER_ATTACHMENT | TEXTURE_BINDING`). Storing `msaaTex` while resolving
   into `sceneTex` preserves 4× MSAA crispness on opaque edges without an extra
   copy pass.
2. **Glass pass(es).** Loads `msaaTex` and binds `depthTex` as read-only
   (`depthReadOnly: true`, `depthWriteEnabled: false`, omitting
   `depthLoadOp`/`depthStoreOp`) so hardware depth testing rejects shells behind
   terrain while the fragment shader also reads `depthTex` as
   `texture_depth_multisampled_2d` (clamping refraction when an offset lands on
   closer opaque geometry). All texture lookups inside branches use
   `textureSampleLevel(..., 0.0)` to stay valid in WGSL uniform control flow.
   - **Live mode:** active bubble faces are sorted back-to-front by camera
     distance and grouped into `min(ceil(layers / 2), 3)` depth buckets. Each
     bucket draws far faces (`front` culled) then near faces (`back` culled),
     resolving intermediate buckets back into `sceneTex` so a nearer bubble
     bends both its own far wall and farther bubbles behind it, and resolving
     the final pass directly into the swapchain (or offscreen test view).
   - **Gallery mode:** one fullscreen triangle executes the analytical
     two-face `hollow_bubbles` crossing loop against the gallery shell buffer
     and resolves directly into the swapchain (or offscreen test view).

`GLASS.mount` borrows the caller's existing `GPUDevice`, `format` and resolve
target provider (`APP.gpu.device`, `APP.gpu.format`, `APP.gpu.ctx` in the app;
an optional `timestamp-query`-enabled device and offscreen `target.view` in the
browser suite). It never opens a second device and never calls `ctx.configure`.
`GLASS.unmount` removes its canvas listeners, clears its lazy controls host and
destroys only `GLASS`-owned textures, buffers and pipelines; the next
`APP.gpu.render` redraws the 2D frame with no residue.

## Isolation (hard rules)

The view is experimental and must not become a dependency of the default path.

- **New directory `glass/`.** Every file owns one responsibility, begins with
  the 2-line `// owns:` / `// edit for:` header, uses classic scripts (no
  modules, `file://`-friendly), guards `module.exports` for Node, and reuses
  existing `style.css` classes. Nothing in `webgpu.js`, `render.js`, `sim.js`,
  `map.js`, `mesh.js`, `banks.js`, `erosion.js`, `style.css` or `smoke.js`
  changes.
- **Exactly five touch points outside `glass/`:**
  1. `<script src="glass/...">` tags in `index.html` (before `main.js`).
  2. One `3D glass (experimental)` checkbox and one empty hidden controls host
     div inside the `View` section of `ui.js` (plus `UI.syncGlass`).
  3. Guarded `APP.glassOn` wiring in `main.js` (`?glass=1` read in `boot`,
     `onGlass` mount/unmount once `APP.gpu.ready` resolves, `drawFrame`
     dispatch, 2D canvas pointer/wheel bypass while active, camera re-frame on
     scene change, and `GLASS.unmount` in `destroy`).
  4. `<script>` tags for `glass/*.js` and `harness/suite-glass.js`, a `Run glass`
     suite entry, and `stageNote` handling in `webgpu-smoke.html`.
  5. The new `harness/suite-glass.js` (plus `tests/glass.test.js` for headless
     Node checks).
  If a sixth production touch point appears, revisit the design.
- **Off means nothing runs.** Because `file://` dynamic script loading is
  unreliable, the glass scripts load eagerly as classic tags and stay inert by
  design: they expose `window.GLASS` and allocate no GPU resources, DOM controls,
  listeners or scratch buffers at load time. With the flag off, zero extra
  pipelines, shaders, buffers, textures or encoders are created.
- **Explicit flag only.** Enabled solely by `?glass=1` in the URL (parsed safely
  when `window.location` or `URLSearchParams` is absent) or the `View` checkbox.
  The default backend stays `cpu`, and `backend: gpu` does not imply the glass
  view.
- **Read-only toward the simulation.** The view reads simulation arrays and
  `sim.getFaceLoops()` once per frame and never writes back to `sim`, `sim.map`
  or `sim.erosion`. Orbiting leaves the simulation state hash unchanged.
- **Dedicated targets.** The 2D pass uses `depth24plus-stencil8` solely as a
  fill-rule stencil (`depthWriteEnabled: false`, `depthCompare: 'always'`). The
  glass view owns separate 4× MSAA colour, resolved `sceneTex` and `depth24plus`
  attachments and never touches the 2D ones.

## Module map (`glass/`)

- `glass/camera.js` — perspective orbit camera, right-handed view/projection
  matrices (WebGPU `[0, 1]` depth), three-quarter defaults, `rayToGround(px, py)`
  and pointer/wheel drag controller.
- `glass/relief.js` — zero-alloc live-gas face classifier, per-face CPU Poisson
  solver (`∇²h = -p`, `h = 0` on boundary), and read-only wet-mask → sloped
  water-depth + meniscus field.
- `glass/geom.js` — zero-alloc 3D CPU mesh builders (terrain heightfield, flat
  vessel dish, exact-rim subdivided Poisson outer/inner membrane shells, film
  and wall ribbons, mercury water sheet + contact skirt, river beads, and
  gallery shell arrays for 1 / 4 / 32 presets).
- `glass/shaders.js` — shared `WGSL_COMMON` library (procedural sky, sun lobe,
  ambient gradient, Schlick Fresnel, guarded Snell crossing, Beer-Lambert, thin
  film, terrain ramps) plus opaque, water, live-glass and gallery analytical
  `hollow_bubbles` WGSL sources.
- `glass/renderer.js` — WebGPU pipeline/buffer/target lifecycle, 16-byte-aligned
  (`vec4`/`mat4x4`) uniform packing, single-encoder multi-pass dispatch,
  optional per-pass `timestampWrites` and split CPU timing.
- `glass/panel.js` — lazy controls (live / gallery 1 / 4 / 32 selector, reset
  camera, sun azimuth/elevation/intensity, material dials, layers, mercury
  dials, timing readout) mounted inside the hidden host only while active.
- `glass/glass.js` — `window.GLASS` facade (`mount`, `unmount`, `frame`,
  `isMounted`, `params`, `setMode`, `resetCamera`, `frameScene`,
  `setGalleryShells`, `isBubbleFace`, `simStateHash`).

## Camera

One perspective camera, right-handed, `+Y` up, WebGPU clip `z ∈ [0, 1]`. Sim
`(x, y)` maps to world `(x, h * hScale, y)` (`hScale = 180` default for terrain
so `[-0.02, 0.15]` heights plus `±tilt` read as a gentle 3D slope across the
`512 × 1024` river box). Because `(x, y) → (x, 0, y)` flips 2D orientation, 2D
CCW triangles swap `(i1, i2)` so upward faces stay CCW in world space.

- **Orbit:** yaw and pitch by drag, dolly by wheel (clamped distance), fixed
  `fov` (42°) and near/far scaled from scene radius. Pitch clamped to
  `[0.08, 1.48]` rad so the camera stays above the terrain and avoids gimbal
  lock at zenith.
- **Target & reset:** centred at `(sim.cx, targetY, sim.cy)` with distance
  sized to frame `hypot(sim.hx, sim.hy)` in a three-quarter default view (and a
  centred preset for gallery mode). A reset button returns immediately to the
  default view.
- **`rayToGround(px, py)`** intersects the unprojected picking ray from canvas
  pixel `(px, py)` with a horizontal plane `y = planeY` (default `0`) and
  returns `{ x, y, t }` (in a caller-supplied scratch object, or `null` if the
  ray points away/parallel). Full brush interaction is deferred, while the API
  is present from V0.

## Light

- One directional sun (azimuth, elevation, intensity) driving terrain diffuse
  shading, the Blinn-Phong glass/mercury specular lobe, and the visible sun
  disc in the procedural sky.
- A two-stop sky/ground hemisphere ambient gradient sampled by the surface
  normal so shadow faces stay separated from the background.
- A procedural sky (horizon glow, zenith gradient, subtle studio rim and sun
  disc) sampled by the reflection vector in place of an environment cube map.
- Every parameter is a uniform (never a `#define`), so tuning never triggers
  shader recompilation.

## Geometry from the simulation (read-only)

- **Live-gas face classifier.** The simulation keeps a large outer ambient face
  touching the vessel walls (55–97% of `boxArea` in `lab`, `foam`, `void`,
  `drift`, `particles`, plus three ~30% wave bands in `strata`). A single
  predicate `isBubbleFace(sim, f, group)` selects only enclosed live gas cells:
  `SIM.hasLiveGas(sim.scene)`, `falive[f] === 1`, `friver[f] !== 1`,
  `farea[f] >= SIM.A_MIN`, excluding `farea >= 0.12 * boxArea` in `lab`
  (matching `webgpu.js` and `render.js`), and otherwise excluding
  `farea >= 0.45 * boxArea` or `(wallNodes > 0 && farea >= 0.22 * boxArea)`.
- **Gas → exact-rim Poisson membrane shells.** For each selected gas face, solve
  `∇²h = -p` with `p = clamp(fP[f], 0, SIM.PMAX)` and Dirichlet `h = 0` outside
  the polygon on a padded `21 × 21` local grid (even-odd scanline mask across
  all loops, fixed-iteration SOR `ω = 1.65` starting from `0` for strict
  determinism, pooled in flat preallocated typed arrays). Scale heights by
  `membraneGain / max(R_eff, 8)` (`R_eff = sqrt(area / π)`, `membraneGain = 2.0`
  default) so apex height is strictly linear in `fP`, scales proportionally with
  bubble radius (≈ `0.5 * p * R` for a circular cell), and avoids infinite rim
  slope. Triangulate the face's outer loop (with zero-alloc hole bridging when
  `loops.length > 1`) via `MESH.triangulateLoop` into preallocated scratch, then
  barycentrically subdivide every ear triangle (`K = 4`, or `K = 3` when
  `> 16` bubble faces). Stamped boundary edges force `h === 0` strictly on the
  film line; interior vertices sample bilinear `h` and central-difference
  gradients identically across shared diagonals for crack-free, smooth-normal
  meshes. Both outer (`h`) and inner (`(1 - wall) * h`) layers are emitted,
  with `wall` applied in the vertex shader so tuning `wall` (including `0`)
  requires no geometry rebuild.
- **Water → a mercury pool inside a carved channel.** Because `map.js` holds no
  per-cell water amount, `sim.erosion.wetMask` is refreshed only on smoothing
  steps, and `sim.erosion` is `null` in the `river` scene, `glass/relief.js`
  calls `EROSION.updateWetMask` into its own preallocated `wetScratch` (zero
  mutation of `sim`, exact match to `EROSION.measure` and `suite-terrain.js`).
  On wet cells, compute the chamfer distance `dist` to the nearest dry cell and
  a U-shaped cross-section from it: with `u = clamp((dist - 1) / poolWidth, 0, 1)`
  and `poolWidth = 0.8 * maxDist`, the carve is
  `freeboard + channelDepth * (1 - (1 - u)^2)` — steep at the shore, zero slope
  at the thalweg. The terrain mesh subtracts that carve on wet vertices only, so
  the bed drops below the banks, the dry ground keeps its height, and the
  wet/dry triangle becomes the visible cut wall. The water surface is
  `bed + tilt - freeboard`, i.e. below the surrounding ground, and the pool
  depth is `carve - freeboard` plus `meniscusAmp * exp(-dist / meniscusWidth)`
  at the contact line, floored by `baseDepth`; `depth === 0` strictly for
  `wet === 0`, closing the wet-cell ledger exactly (`count(depth > 0) ===
  count(wet === 1)` and interior 4-neighbor wet count equal to
  `EROSION.measure().wetCells`). The carve is versioned so the terrain cache
  rebuilds only when the wet mask or the channel dials change. Extruded quads
  carry the surface, with short rim skirts at wet/dry transitions.
- **Film lines and walls → ribbons.** Narrow bevelled 3D strips along live film
  and vessel wall edges sitting just above the local bed (or `y = 0` on
  non-river scenes) so junctions, pins and the rounded-rect wall stay crisp
  against the sky.
- **Terrain → a heightfield mesh** sampled over `sim.map` (`nx × ny`) shaded in
  WGSL with the same `height` / `total` / `delta` / `gradient` ramps as
  `webgpu.js` plus directional sun lighting. Non-river scenes receive a subtle
  rounded-rectangle studio dish with soft radial vignette and reference grid so
  refraction is immediately legible.

## Material

Glass and mercury share one `WGSL_COMMON` library with separate uniforms.

### Glass (`hollow_bubbles` crossing model)

Per crossing across a hollow wall (outer and inner faces):

1. Guarded Schlick Fresnel at the near face with
   `f0 = ((ior - 1) / (ior + 1))²`, scaled smoothly to `0` as `wall → 0` so a
   zero-thickness shell vanishes cleanly without reflection ghosting.
2. Guarded Snell refraction into the wall (`1 → ior`), traverse the chord `t`
   (exact analytic distance between `R` and `R * (1 - wall)` spheres in gallery
   mode; local slab thickness along the refracted ray in live mode), refract
   back out (`ior → 1`), handling total internal reflection without dividing by
   zero.
3. Beer-Lambert attenuation over the chord: `exp(-σ * density * t)` (with a
   subtle cool glass absorption coefficient `σ` that collapses to equal RGB
   when `dispersion === 0` and tint is neutral).
4. Thin-film interference from optical path `d` and view angle:
   `0.5 + 0.5 * cos(2π * (d * vec3(1.0, 0.82, 0.66) + phase))`, modulated by a
   smooth procedural band and scaled by `iridescence` (first toggle to zero if
   desired).
5. Per-channel IOR offsets (`ior + dispersion * 0.04 * vec3(+1, 0, -1)`) for
   chromatic dispersion (collapsing cleanly to identical RGB rays when
   `dispersion === 0`), plus a narrow Blinn-Phong sun lobe for the highlight.
6. In gallery mode, analytic ray–sphere crossings (outer and inner face of each
   shell) are insertion-sorted by distance `t` and traversed up to `layers`
   (default `6`, uniform-controlled), shading the exiting refracted 3D ray
   against the procedural sky and reference floor/stripe backdrop.

Defaults: `ior = 1.45`, `wall = 0.06`, `density = 0.7`, `iridescence = 0.55`,
`dispersion = 0.35`, `layers = 6`.

### Mercury water

Shared Fresnel, sky reflection, Beer-Lambert and sun-lobe helpers with
liquid-metal constants: `waterIor = 1.33`, metallic-weighted `mercuryF0 = 0.72`
(tunable `0.55–0.85`), high per-metre absorption (`waterAbsorption = 2.8`) over
derived `depth`, zero iridescence, a darkened Fresnel/grazing rim, and a bright
highlighted meniscus band within `meniscusWidth` of the wet/dry contact line.

The surface is **still**: no wave or ripple animation, because the shape has to
come from the carving rather than from noise. Mercury reads from the
combination of a flat near-black body where the pool is deep (absorption over
`depth`), the sky reflection rising at grazing angles, one narrow sun lobe, and
a damp-earth tint on the cut itself — `terrain()` compares the interpolated
vertex height against `groundAt(cell)` and darkens wherever the vertex sits
below the uncarved ground, so the channel walls and floor read as wet soil
instead of a hole. `channelDepth` and `freeboard` are panel dials, so the
recess can be tuned live.

### Gallery mode

Renders the same material on hand-placed hollow shells — `1`, `4` and `32`
objects — plus an optional programmatic `setGalleryShells` hook for automated
invariant tests without simulation state in the way.

## Phases and gates

- **V0 — skeleton, flag, isolation.** `glass/` modules, `window.GLASS`, camera
  and sun, terrain heightfield, `?glass=1` and `View` checkbox,
  `GLASS.mount` / `GLASS.unmount`.
  Gate: flag off creates zero extra pipelines/shaders/buffers/textures and
  reproduces the default 2D frame bit-identically; flag on renders terrain in
  perspective; changing yaw and sun azimuth each change the readback; unmount
  restores the default 2D frame bit-identically.
- **V1 — geometry.** Exact-rim Poisson membrane shells, film/wall ribbons,
  mercury water sheet, terrain mesh.
  Gate: one shell per classified live gas face, every rim vertex on/inside its
  face polygon within 1 px (0 px on exact loop nodes), apex height strictly
  monotone in `fP` and exactly `0` on boundary edges, water sheet absent on dry
  cells, and zero per-frame typed-array/object growth in steady-state builds.
- **V2 — glass material.** Crossings, Fresnel, chord absorption, dispersion,
  thin film, sun lobe, gallery mode (1 / 4 / 32).
  Gate (gallery readback invariants, never golden images): refraction offset
  points against the surface gradient; rim brightness is monotone in `ior`;
  `wall === 0` makes the shell invisible against the background (`maxAbs <= 1`);
  absorption is monotone in chord length / density; `dispersion === 0` (with
  `iridescence === 0` and neutral tint) collapses R/G/B channel differences to
  zero; every pixel finite; two runs byte-identical.
- **V3 — mercury water in a carved channel.** Depth → thickness, per-metre
  absorption, metallic `f0`, dark rim, meniscus band, concave carve on wet
  vertices only.
  Gate: absorption monotone in depth, dry cells untouched in height and colour,
  carve zero on dry cells and monotone/concave along the cross-section, water
  surface never above the bank, meniscus band width within 1 cell/pixel of its
  declared `meniscusWidth`, and the depth field closes against the wet-cell mask
  and `EROSION.measure().wetCells`.
- **V4 — live view and interaction.** Orbit, dolly, reset, sun/material/layers
  controls, live read-only snapshot each frame, split timing readout.
  Gate: orbiting leaves `simStateHash` unchanged; repeated frames at fixed sim,
  camera and sun are byte-identical; timings report CPU geometry build, CPU
  submit, queue-completion wait, and GPU pass timestamp (when supported) as
  separate labelled numbers.
- **V5 — suites.** `harness/suite-glass.js` behind `?run=glass` (added to
  `?run=all` `ORDER` only after V2 passes on a real WebGPU browser; skips
  cleanly without a WebGPU adapter), plus headless `tests/glass.test.js`.
  Gate: `node smoke.js` PASS with glass scripts loaded and disabled,
  `node --test 'tests/*.test.js'` PASS, `python3 -m unittest discover -s tests`
  PASS, and in a WebGPU browser `?run=glass` plus existing suites green.

## Validation rules (all phases)

- Acceptance uses invariants, never golden images: sign of refraction offset,
  monotonicity in IOR / thickness / depth / pressure, wet-cell ledger closure,
  finiteness, determinism.
- Bit-identical pixel equality is reserved for the flag-off and post-unmount
  isolation gates against the 2D path, and for identical-input determinism.
- Cost numbers state what they measure: timestamp-query intervals are GPU pass
  execution (only when enabled); `onSubmittedWorkDone()` is queue completion;
  `performance.now()` around `geom.build` is CPU build time. Experimental view
  cost is reported, not gated against the 2D renderer.
- Node tests validate CPU math, isolation, allocation stability, WGSL static
  rules and mock-GPU plumbing; shader compilation and pixel invariants require
  a real WebGPU browser (`python3 _run_webgpu-smoke.py --query run=glass` or
  serving the repo root to a WebGPU browser).

## Measured context (this checkout)

- Renderer: `render.js` builds a 2D draw list (`commands 39 · colour verts
  29 706` for `lab`, `93 · 64 587` for `foam`); `webgpu.js` runs six 2D
  pipelines (plus heightmap storage presentation), single pass, 4× MSAA resolve
  into the swapchain, `depth24plus-stencil8` used strictly for stencil.
  `mesh.js` is 2D tessellation only (ear-clipping `triangulateLoop` reused for
  face triangulation).
- Scenes: `lab` has 7 faces (1 outer land 87.4%, 1 river 8.7%, 5 bubbles
  0.4–1.1%); `foam` starts with 39 faces (1 outer 55.5%, 38 bubbles) and blooms
  to ~68 welded cells; `void` has 2 faces (1 outer 96.7%, 1 bubble); `strata`
  has 11 faces (3 wall-touching bands 30–34%, 8 bubbles); `banks` has 2 faces
  (land + river, no live gas).
- Gas: `Σgas` 523 899 with `fP` 0.836–1.185 in `lab`, conserved every substep.
- Water: `map.js` holds `heights`, `reserve` and erosion ledger with no
  per-cell water amount; `erosion.js` provides `EROSION.updateWetMask`
  scanline rasterization from `friver`.
- Reference: `hollow_bubbles` (32 objects, wall 0.06, two faces per shell, 6
  crossings, exact depth order), `thick_raymarch` (4 objects, 48 interior
  steps, 2 bounces), `thick_chain` (same 4 objects, 3 hops).

## Deferred, low priority

- **`thick_chain` hops** — re-injecting the refracted ray for 2–3 analytic hops
  for heavy glass-behind-glass cascades.
- **`thick_raymarch` interiors** — marched SDF of `smin`-merged touching
  bubbles.
- **Per-bubble swirl/spin** (`uSpin`) and 2×2 supersampling.
- **Environment probe** — static cube map or prefiltered radiance gradient
  replacing the procedural sky.
- **GPU relief solve** — moving the `∇²h = -p` solve to compute if live face
  counts grow by an order of magnitude.
- **Full 3D editing** — brush strokes, gas add/sink and UI parity through
  `rayToGround`.
