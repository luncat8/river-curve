# Erosion modes plan

## Scope

Define fixed-bed and dynamic-bed erosion as separate options over the shared flow contracts. They are not water-solver modes; each can be used by compatible geometry modes. Fixed bed is the baseline; dynamic bed E1 is deferred until the shared contracts and tests are stable.

## Fixed river bed

- Erode only shores/terrain sideways; virtual depth `d` is fixed and shared for flow calculations. Bed height is equal between banks; no 3D bed geometry is required.
- Baseline terrain is 0 plus noise (~0.1) when using global inclination. Global tilt is live and does not rebuild terrain.
- Outer-bank erosion follows curvature times actual speed along the outward normal. Keep elastic turn resistance separate; no width cap or curvature saturation.
- Track `w_excess` separately from Manning reference width. A Q decrease changes wet width by the reference-width delta without resetting erosion history.

## Dynamic river bed — E1

- Add bed incision as an independent control; do not mix it into shore erosion. The terrain baseline may be 0.5 plus noise (~0.1), with optional 0…0.1 local inclination; avoid double-counting global tilt.
- Use a water-surface/bed relationship only where a compatible water model exists; a simple option is `h_bed = h_water - d`. Do not require 3D geometry for the fixed-bed baseline.
- Use fractional terrain-cell cut/fill and measured `delta_h` volume for both shore and bed changes; prevent double-counting when both controls are enabled. Book only the change actually written to terrain, including a fractional float-store difference, and do not add an estimated erosion or deposition volume for the same cells again.

## Sediment and controls

- Deposition potential is inversely proportional to speed; actual deposition never exceeds incoming suspended load. Clear sources inject zero sediment: `E = D + exported + delta_suspended`.
- Source sediment setting: `clear | Recycle sink sediment to sources`; default clear. Recycle returns sink sediment to active sources weighted by Q and retains pending load when no source is active.
- Expose erosion/deposition thresholds, but default them off so they do not impose a velocity-based width cutoff. Optional capacity `C = a*max(0,v-v_erode)^k` may inform deposition, not suppress baseline erosion solely because width grew.
- Separate shore and bed erosion controls; disable bed controls in fixed-bed mode rather than silently applying them.

## Acceptance

- Clear constant-Q curves widen without a hard upper bound; rate tends toward zero as speed falls. Q decrease preserves `w_excess` and changes wet width by the reference delta.
- Erosion, deposition, source input, sink export and suspended storage balance; `D <= incoming load` at every step. A Q-only width change is not erosion/deposition. A clear source has no depositional feed: a low-speed gate alone must not narrow a constant-Q clear reach.
- Fixed and dynamic modes do not double-count terrain changes. Bed incision remains off in fixed mode; optional E1 behavior is independently testable. Rejected geometry, retry scaling, station pruning and topology changes must preserve the same measured mass as an ordinary step.
