plan: central-line river — one source-to-sink curve
changed: `plan-central-line.md` — clarified single-curve, downhill migration, erosion and tight-angle contracts
changed: `map.js`, `curve.js`, `water.js` — added deterministic terrain, channel migration, rules and bank cuts
changed: `index.html`, `style.css`, `render.js`, `ui.js`, `main.js` — added offline interactive watershed view
changed: `experiments/central-line-smoke.js`, `AGENTS.md` — targeted smoke and ownership map
validation: `node --check` all six scripts; `node experiments/central-line-smoke.js` — passed
validation: 300 ticks per rule — finite, pinned endpoints, arc length 1.086–1.175, mean movement 0.0085–0.0154
pitfall: local bend feedback was unstable; bounded gradient steering plus causal lag preserves smooth meanders
next: manually inspect file:// and narrow-screen controls; tune erosion and migration against the desired visual scale
