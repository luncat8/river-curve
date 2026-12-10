# gui.2 worklog

plan: gui.2-plan.md (open)

changed:
- gui.js — parameter registry (10 descriptors id/el/evt/get/set/fmt, defaults snapshotted at init), setSelect/setRange helpers, generic binding loop; exposed params/setParam/setStatus/resetMap; dropped bindSlider.
- share.js — new: checkpoint/diff, non-default-only URL hash (replaceState with location.hash fallback, rebuild on seed/noise), clipboard copies with button flash, rc1 river serialization (centerline x,y,w triples vs bank L/R lines, optional q/ld).
- index.html — Parameters + Serialize fieldsets (6 buttons, hints), .row full-width in the mobile grid, share.js script slot.
- main.js — share.init boot wiring; engine hotkey routed through gui.setParam (gui.1 review fix: E key left the select stale).
- experiments/gui-test.js — new L1 DOM-VM smoke (30 checks). AGENTS.md — ownership map lines for the registry and share.js.

validation: L0 node --check on gui/share/main; L1 gui-test ALL PASS (checkpoint diff, threshold clamp, URL round-trip + rebuild determinism, both engines' serialization, graph-off refusal, hotkey sync); graph-test ALL PASS; git diff --check clean; 29 unique ids, no top-level collisions.

decisions: registry lives in gui.js so controls keep the single write path and share only reads; defaults snapshotted from live state instead of a second table; URL omits defaults per spec and rebuilds the map only when seed/noise is present; button flash carries copy feedback because the status line reverts every 15 frames.

pitfalls: graph.initReach stamps the source lake into the heightmap — terrain determinism checks must replay initReach, not just terrain.reset.

next: browser pass per gui.2-plan §Validation (clipboard on file://, URL restore, both engines' paste, mobile layout), then close gui.2-plan.md.
