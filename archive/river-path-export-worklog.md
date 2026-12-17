## River path export follow-up (2026-12-17)

- changed: `report.js` serializes retired `river.remnants` as indexed paths and reports active/remnant totals; `river-central-line-data-view.html` parses and styles remnants distinctly.
- changed: `experiments/report_test.js` checks active + remnant report round-trip through the viewer parser; `experiments/topology_test.js` covers the live shrink/periodic-merge sequence.
- validation: `node experiments/report_test.js`, `node experiments/topology_test.js`, and `git diff --check` pass; live-shrink fixture reaches merge size before timeout.
- decision: remnants count as visible river paths because the app renderer draws them after absorption; omitting them made copied reports diverge from the canvas. Small loops are detected by `closed` plus arc length, shrink toward their vertex mean with a capped per-step displacement, then transfer load to the dock target while preserving a shrunken visual remnant.
- next: inspect the exported paths in the browser with a mature run containing both closed leftovers and retired remnants.
