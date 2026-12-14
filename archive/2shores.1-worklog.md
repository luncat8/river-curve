# 2shores.1 — worklog

## figure merge layer (adopted from the soap-bubble reference)
changed: prototypes/topo.js feature — curve mesh: touch merge, crossing connect, acute-junction resolve, length adapt, loop pop
changed: experiments/topo_merge.js feature — merge regression fixtures (cross, graze, touch, hop guard, figures, collapse, pop)
changed: AGENTS.md map — topo.js owner entry; 2shores.1-plan.md — curves-only mode design
validation: `node --check`; `topo_merge` pass. partial per task: only the new area ran; full suite not run.
decisions: adopted from `prototype/curve/soap-bubble-simulation/a` (fetched 2c74274): crossings become shared junction vertices, a grazing degree-4 becomes two Y junctions + bridge wall (`|x|` -> `|v| |^|`), side labels carry across splits so faces can re-derive later. faces re-derived per step with wall-length voting keeps merges conservative (phase 2).
pitfalls: a touch near an endpoint races both figures — creation order decides who acts first; fixtures must pin order. `adapt` eats leftover sliver stubs in the same call (reference behavior).
next: phase 2 — face extraction with wall-length voting (topology.ts port), wire the mesh into the shores mode, virtual lakes over junction blobs

## junction flow rule (draft: split by height difference x width)
changed: prototypes/node.js feature — junction split is now outlet head drop x width (`NODE.drive`)
changed: experiments/node_cross.js fix — bifurcation expectation follows the new split
changed: 0.4.0-plan.md, prototypes/README.md docs — node rule formula and wording
changed: AGENTS.md law — never run full tests without need, partial per task
validation: `node --check`; partial set for the touched area: `node_graph`, `node_cross`, `node_reach` pass. full suite not run.
decisions: `Q_out ∝ Δh × w` per draft and user; Δh read as the height difference an outlet spans (`S·L`). zero-drop rings still draw nothing.
	bifurcation flips: bigger drop takes more; length no longer resists. sill-based Δh (lake level − outlet mouth) pending user confirmation.
pitfalls: fixtures encode the split rule; re-audit junction assertions when the rule changes (full note to findings on settle)
next: user drawing of the touch → collapse → reconnect sequence; then 2shores.1-plan.md (curves-only model, droplet reconnection, virtual lakes) and the reconnection implementation
