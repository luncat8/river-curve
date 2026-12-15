# Erosion modes plan

## Scope

Define fixed-bed and dynamic-bed erosion as separate options over the shared flow contracts. They are not water-solver modes; each can be used by compatible geometry modes. Fixed bed is the baseline; dynamic bed E1 is deferred until the shared contracts and tests are stable.

## Fixed river bed

- Erode shores sideways; virtual depth `d` is fixed and shared for flow calculations. The bed is virtually `d` below the local water level, equal between banks; no 3D bed geometry or separate bed-incision solver is required. Newly occupied shore area must also cut its previously uncarved virtual subsurface material, even when the visible heightmap is flat.
- Baseline terrain is 0 plus noise (~0.1) when using global inclination. Global tilt is live and does not rebuild terrain.
- Outer-bank erosion follows curvature times actual speed along the outward normal. Keep elastic turn resistance separate; no width cap or curvature saturation. A width response (Manning-reference delta) is not erosion/deposition: it moves water edges and must not stamp terrain or book into the sediment ledger.
- Track `w_excess` separately from Manning reference width. A Q decrease changes wet width by the reference-width delta without resetting erosion history.
- Deposition potential `∝ 1/v` is capped by locally available suspended sediment, including sediment picked up upstream or earlier. Sediment-free water cannot deposit; a clear source injects no sediment but can deposit downstream after erosion, so local narrowing is possible. Deposit slightly above the local water level, limited by the actual stored fill and available load; book the stored cell delta once.
- Couple bank motion to the material in its swept footprint: flatter terrain or a previously carved path requires less material per unit of displacement, so the same erosion drive moves it farther. The erosion drive is proportional to curvature times actual speed; do not replace terrain resistance with a width cap or curvature saturation. Even initially flat terrain has an uncarved virtual depth `d` below the waterline. Transfer that virtual material to sediment as the shore advances, in addition to the visible terrain cut; do not cut the same material twice where paths overlap. A previously carved flat path can have a smaller resistance than untouched flat ground.
- Track fractional carved coverage/subsurface reserve per cell (or an equivalent conservative representation) separately from visible `Float32Array` heights. The baseline invariant is visible terrain mass + remaining virtual subsurface material + suspended/staged/pending/retained load + exported sediment = initial total plus external input. Scale by cell area consistently. Measure visible cuts/fills from actual stored deltas; transfer only newly cut virtual material, and do not count the same volume in both terms. Preserve this history through meandering, Q-only edge changes and topology transactions; a Q-only change neither cuts the reserve nor books sediment. Reset/regeneration must explicitly define and conserve or rebaseline both terrain and reserve together.
- Specify a finite displacement solver for exhausted/already-carved footprints before implementation: zero material cost must not cause infinite or NaN motion. Its finite mobility must still scale with the erosion drive, not stop it at a width threshold. Test flat untouched terrain, revisiting carved terrain, raised banks, partial cell coverage and a rejected retry separately.
- Apply erosion/deposition on the paired/centerline sections and advect on the pre-move grid, then remap by arc length to the moved grid and renormalize the conserved sum; a refused displacement step commits neither sediment nor terrain nor ledger.

## Dynamic river bed — E1

- Add bed incision as an independent control; do not mix it into shore erosion. The terrain baseline may be 0.5 plus noise (~0.1), with optional 0…0.1 local inclination; avoid double-counting global tilt.
- Use a water-surface/bed relationship only where a compatible water model exists; a simple option is `h_bed = h_water - d`. Do not require 3D geometry for the fixed-bed baseline.
- Use fractional terrain-cell cut/fill and measured `delta_h` volume for both shore and bed changes; prevent double-counting when both controls are enabled. Book only the change actually written to terrain, including a fractional float-store difference, and do not add an estimated erosion or deposition volume for the same cells again. The invariant includes visible heights, remaining virtual subsurface reserve and all sediment storage/export, plus external input; a fill target that must touch water needs the float-rounded waterline plus one ulp so the stored cell reaches it.
- Dynamic bed E1: keep the water surface monotone non-increasing downstream; where ground rises the surface pools at the upstream level rather than flowing uphill. A station moved by migration/resampling can land on ground its own demand never carved, so fold a bed guarantee `bedNeed = max(0, ground − (hWater − d))` into the cut demand for the whole band, and book the measured cut to that station's load before advection.

## Sediment and controls

- Deposition potential is inversely proportional to speed; actual deposition never exceeds locally available suspended load. Clear sources inject zero sediment: `E = D + exported + delta_suspended`.
- Source sediment setting: `clear | Recycle sink sediment to sources`; default clear. Recycle returns sink sediment to active sources weighted by Q and retains pending load when no source is active.
- Expose erosion/deposition thresholds, but default them off so they do not impose a velocity-based width cutoff. Optional capacity `C = a*max(0,v-v_erode)^k` may inform deposition, not suppress baseline erosion solely because width grew.
- Separate shore and bed erosion controls; disable bed controls in fixed-bed mode rather than silently applying them.

## Acceptance

- With no locally available sediment and sustained nonzero curvature/head, constant-Q erosion has no width cutoff: its drive falls toward zero as width grows. This is a constitutive-law test, not a promise of infinite width on a finite map or after curvature/head changes. Q decrease preserves `w_excess` and changes wet width by the reference delta.
- Erosion, deposition, source input, sink export and suspended storage balance; `D <= locally available suspended load` at every step. A Q-only width change is not erosion/deposition. Sediment-free water cannot deposit or narrow due to deposition; test that locally eroded sediment can subsequently deposit and narrow downstream. Test visible cuts plus newly consumed virtual reserve against the exact load increase, including overlap and revisits.
- Fixed and dynamic modes do not double-count terrain changes. Bed incision remains off in fixed mode; optional E1 behavior is independently testable. Rejected geometry, retry scaling, station pruning and topology changes must preserve the same measured mass as an ordinary step.
