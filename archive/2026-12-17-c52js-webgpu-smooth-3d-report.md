>> 3D air bubble has too low-poly looking

### What caused the low-poly look
1. **Staircased Poisson grid & `C⁰` sampling:** Each bubble solved `∇²h = -p` on a `21×21` binary mask (Manhattan staircase rim) and sampled height/normals with bilinear interpolation + finite differences.
2. **Coarse, skinny ear-clipped triangles:** `MESH.triangulateLoop` created long diagonal chords across rounded bubbles subdivided at only `K = 2..4`.
3. **Vertex-interpolated normals:** Normals were evaluated only at mesh vertices and linearly interpolated across triangles, amplifying faceting under sharp specular (`pow(ndh, 220)`) and refraction.

### Changes (`e15f775`)
- **Sub-cell Shortley-Weller Poisson + `C²` cubic B-spline** (`glass/relief.js`):
  - Upgraded the per-face grid to `25×25` with `MARGIN = 2`, recording horizontal/vertical sub-cell cut-cell fractions (`MIN_THETA = 0.14`) and solving irregular Shortley-Weller SOR (`SOR_ITERS = 44`, `30` when `> 64` faces, `SOR_OMEGA = 1.68`) over a compact `activeIdx` list with pre-scaled reusable scratch weights (zero steady-state allocations).
  - Added 2-ring linear-tangent ghost extrapolation (`extrapolateGhost`) outside the mask so the 4-tap B-spline preserves rim contact slope without flattening into a brim.
  - Replaced bilinear sampling with `sampleBSpline` (`C²` uniform cubic B-spline height clamped `>= 0` + analytical `(gx, gy)` gradient).
- **Centroid-anchored polar radial fan** (`glass/geom.js`):
  - For strictly star-shaped single-loop bubbles, emits symmetric radial wedges around the continuously moving centroid (falling back to the apex if needed, and to bridged ear-clipping for non-star/holed faces) so fan centers do not snap across Poisson grid cells while drifting.
  - Raised adaptive subdivision to `K = 8 / 6 / 4 / 3` (`<= 8 / <= 24 / <= 64 / > 64` shells, `GRID_V_MAX = 80`, `MAX_GLASS_VERTS = 180000` / `7.2 MB`) with shared rim-clustered radial spacing (`1 - (iu / K)^1.25`), keeping rim vertices (`iu = 0`) pinned to exact simulation edges at `h = 0` (`rimMaxH === 0`) and watertight across shared spokes and neighbor rims.
  - Packed the integer relief `slot` into vertex `attr.z` (keeping the 40 B/vertex stride unchanged) and initialized `triOff` to `-1`.
- **Per-pixel `C²` B-spline relief in WGSL** (`glass/shaders.js`, `glass/renderer.js`, `glass/glass.js`):
  - Added `reliefH` and `reliefInfo` read-only storage bindings (`@group(1)` bindings `3` and `4`) with unrolled `sampleRelief` evaluating `(h, dh/dx, dh/dz)` per pixel in `shadeLive` (`fs_glass_outer` and `fs_glass_inner`, scaling gradient by `shellFactor`), reading `pressure` from `reliefInfo` and falling back to `i.normal` if out of bounds.
  - Added pooled `reliefInfoData` scratch, buffer allocation/destruction, `bgScene[0..1]` rebuild on resize, clamping against both `maxBufferSize` and `maxStorageBufferBindingSize`, and `relief` forwarding from `GLASS.frameInstance` (defaulting to `null` if omitted by callers).
- **Tests & worklog** (`tests/glass.test.js`, `archive/c52js-webgpu-glass-worklog.md`):
  - Added coverage for Shortley-Weller circular paraboloid accuracy/azimuthal gradient smoothness, analytical-vs-finite-difference gradient match, non-star fallback, `slot` packing, zero steady-state allocations, `sampleRelief` WGSL bindings, direct `cacheTriangulations` ambient-skip, and `maxStorageBufferBindingSize` clamping.

### Measured results & verification
- **64-gon circle accuracy** (ideal apex `25.00`):
  - Apex: `26.70` (+6.8%) → **`24.98`** (-0.08%)
  - `r = 0.50`: `|g|` CV `1.11%` → **`0.11%`**, max angle error `1.25°` → **`0.16°`**
  - `r = 0.75`: `|g|` CV `3.11%` → **`0.21%`**, max angle error `3.40°` → **`0.41°`**
  - `r = 0.90`: `|g|` CV `7.58%` → **`1.39%`**, max angle error `7.29°` → **`1.57°`**
  - `r = 0.98`: max angle error `16.01°` → **`3.52°`**
- **CPU / WGSL parity:** `maxDH = 2.43e-6`, `maxDG = 9.09e-8` (float32).
- **Sizes & Node VM timing:** `lab` / `void` / `particles` / `foam` (`536×900`) all used the polar fan with `rimMaxH = 0` and `0` steady-state allocations (`0.34–1.77 MB` vertex, `2.4–87.9 KB` relief). On `foam` `1450×862` (seeds `1`, `7919`, `15838`, 200 frames), peaks stayed at `5.65–5.75 MB` vertex (`148k–150k` verts) and `390–400 KB` relief; steady Node VM timing was `3.12 + 2.80 ms` on `lab` (5 shells) and `26.97 + 13.29 ms` on `foam` f100 (160 shells, vs `14.54 + 39.05 ms` previously).
- **Checks run (all passed):**
  - `node smoke.js` — `SMOKE PASS scenes=10 passes=20 draws=451 textures=0`
  - `node --test 'tests/*.test.js'` — `25/25` pass (including WGSL reserved-word and balanced-brace checks)
  - `python3 -m unittest discover -s tests` — `5/5` OK
  - `git diff --check` — clean; preview server responded `HTTP 200`.
- **Not run here:** Real-browser WebGPU compilation/rendering (this sandbox has no browser, GPU, or standalone WGSL validator).
