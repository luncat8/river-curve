plan: central-line river — one source-to-sink curve
changed: `plan-central-line.md` — defines meander forcing and stronger bank erodibility
changed: `curve.js` — ramps broad meander amplitude and follows a damped traveling target
changed: `water.js`, `index.html`, `ui.js` — raises erosion baseline and exposes a 0–2× control
validation: `node --check` all six scripts; `node experiments/central-line-smoke.js` — passed, including explicit amplitude-growth check
validation: 10–200 s runs per rule stay at length 1.28–1.70 map units; meander span grows ~33% in 10 s; default erosion cuts up to ~0.12 height units
pitfall: amplified local curvature feedback caused folds; low-frequency forcing preserves one smooth centerline
next: visually check meander growth and bank cut in the live preview; adjust if the curve overtakes its banks
