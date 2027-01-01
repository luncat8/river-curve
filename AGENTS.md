# AGENTS.md

these are not strict rules, use best.

## style

- use a single tab indentation. LF end.
const $ = id => document.getElementById(id);
- avoid deep nesting of braces { } and long if-else; flatten with early returns, helper functions, or flat data tables.
- avoid duplication of code.
- avoid allocations in the hot path (per-frame loop, sim, render): no new {}, [], object literals, closures, or string concat in the frame loop; reuse preallocated buffers / typed arrays / scratch objects; allocate once at setup, mutate in place per frame.
- comments say why and decisions only. what-code-does belongs in names.
- 0-2 comments per function is normal. 3+ usually means names or structure are wrong — rename or restructure, don't comment.
- no banners, no commented-out code, no TODOs in code — that goes to plan or findings instead.

good:
	// 2x step: halves samples, still >60fps (plan 0.3, log 11-02)
not good:
	// increment i
	// loop over items

- no legacy support, no old versions, no outdated browsers, no leftovers and no over protecting from unreal edge cases. we need clean architecture.

good:
obj.action(obj.data)
obj.data.action()

not good:
getObj().data().action()

## runtime

- file:// friendly, classic <script> tags, no modules, no build.
- guard module.exports so files also run under node.
- no internet links: vendor any lib as a local js file.

## architecture

- index.html defines script load order. plain top-level globals, no per-file IIFE, no modules.
- one composer file owns root, $, shared objects and the boot tail. it implements nothing.
- feature files own their state and DOM refs. never reach into another file's internals.
- shared code gets a named owner. no junk drawers: no state.js, utils.js, misc.js, common.js.
- no definition-time cross-file reads: other files' code is called from inside functions only.
- top-level names must not collide with index.html ids (window[id] binding). check before adding any global. on collision: rename the newer binding; collision patterns -> findings.

## files

- every source file starts with a 1-2 line header:
	// owns: input handling and rebinding
	// edit for: key maps, bind changes
- relevance is decided from head -12. never read a full file just to learn what it is.

- keep this map updated when ownership changes:
	map.js     — owns heightmap, noise, hills, ground sampling, true gradients, ero(g), the wrap fold (`deltaX`/`deltaY`), the ramp (`lapDrop`/`lapOf`/`flowGround`). edit for map size, noise field, slope model, erodibility, wrap arithmetic.
	law.js     — owns the law constants (`REF_DISCHARGE`) and the rates of one section (`flowScale`, `capacity`, `saturation`, `erosionDrive`, `depositionBudget`, `celerity`). edit for rate formulas, thresholds, turn damping.
	bed.js     — owns the connection-map minimum path, the monotone initial channel dig and the geometric scene path builders (cross, rings). edit for path search rules, grade floor, channel band width, scene shapes.
	curve.js   — owns one curve's section series, signed curvature, tangents/normals, curvature lag and bend gain. edit for arc-length grid, curvature/lag formulas, resampling.
	flow_levels.js — owns node levels of the central-line flow graph: Manning resistance over the heightmap, Newton solve. edit for channel resistance, solver limits.
	flow_graph.js — owns the water split between connected central-line reaches: junction graph, seam pairs (ring continuations, never level edges), downhill sweep, steady shares and mouth divert fractions on reaches (never station discharge — amount rides `vol`). edit for junction rules, seam boundaries, which curves can carry water.
	water.js   — owns the step pipeline, stored-amount transport (`advectVolume`) and the water ledger, erosion/deposition and centerline migration. edit for step order, hydraulics, amount delivery at ends, shore rates.
	mode.js    — owns active solver mode selection and adapter dispatch. edit for the mode catalog and mode-step routing.
	shores.js  — owns shores as closed directed loops (water on the left): node pool, contour seed, contact/reconnect, crossing repair, spacing, loop cleanup. edit for contact rules, spacing band, seeding.
	shore_solver.js — owns the linear solver for the water level (flow-ordered Cholesky, tile solve, conjugate gradients). edit for tolerance, preconditioner.
	shore_flow.js — owns the water between the shores: exact wet areas, level equations, velocity, sediment and bend transport. edit for rasterization, flow law, transport.
	shore_land.js — owns the exchange between terrain and the water between the shores: cut land, bars, old beds, bank resistance. edit for bar height, fill reach, how much high land holds.
	shore_spill.js — owns overflow of fed water without a mouth. edit for overflow route and front speed.
	two_shores.js — owns the two-shores step: springs, bank forces, mass ledger. edit for what moves a shore and step order.
	shore_metrics.js — owns the numbers behind the Two shores river views: per water cell, per bank, their scale, captions, data-tab figures. edit for what a view means and how its scale moves.
	shore_view.js — owns drawing of those views: coloured water, bank bands, outlines, hover rows, old-bed tint. edit for how they look.
	river.js   — owns central-line reaches, the end model (`endFacts`: ring/link/exit/missing/pool per end, `isRing`), stored amount per station (`vol` → derived `q`/`w` in `applyReachFlow`), live waterline/slope/width seeding, bank footprints, growth from either end across the seam, local subdivide and the junction seam pool (`fuseJoints`). edit for reach seeds, sample spacing, section footprints, subdivide rules, what an end hands over, what a shared vertex pools.
	balance.js — owns the 19-mode river view catalog, balance-factor ramps/captions and zero-alloc erosion–deposition factor evaluation via CURVE/LAW/WATER. edit for view modes, ramps, balance scores, legend copy.
	network.js — owns planar overlay graph splitting (T/X/self-intersections), dual-law conductance (Manning + RIVER.channelConductance), unit-head solver, junction IN/OUT currents, hit-testing and 4-connected polyline rasterization. edit for overlay graph/solver rules and dig rasterization.
	render.js  — owns canvas, aspect-preserving draw, map/river views (incl. Plain), centerline bank ribbons (mitered, bend-aware offsets), overlay layers, colorbar legend with caption and enriched tooltip. edit for draw layers, colors, debug views, tooltip, how a bend offsets.
	ui.js      — owns the 3-column studio DOM (left #views sidebar, right #ioBar and Sim/Loops/Draw/Data tabs) and the row table. edit for controls layout, tabs, row specs.
	report.js  — owns compact plain-text reports, clipboard copy/paste and report parsing into river snapshots. edit for report fields, formatting, parser.
	main.js    — owns boot, tab/panel wiring, pointer tools (Inspect/Draw/Inlet/Outlet/Source), paste and overlay/dig glue. edit for load order, boot, wiring.
	experiments/ — node measurement scripts.
- new code goes to its owner, never appended "because the file is already there". no owner exists -> new file + header + map entry.
- Keep files under ~600 lines where practical. Go beyond that only with a reason
- moves are pure moves: contiguous ranges, snap to enclosing declarations, no behavior change.
- refactor or dedup mixed into a move = defect. separate plan, record the idea as a finding.

- findings-pitfalls.md — notes and pitfalls for LLM agents.
- skills/ — write if found a good way to do something.
- archive/ — implemented plans, worklogs.

## plans

- plan*.md is NOT the implementation log. final plan = standalone design artifact, written as if implemented today: no references to chat, to what was tried, or to what was done. usable for a fork or reimplementation.
- plan numbers (0.1, gui.1) identify subjects, not version or execution order. ok to continue old numbers by subject and implement in any useful order.
- drafts (0.1.x-draft.md) — human thoughts about goals and design. user prompts may be stored as drafts to keep a reference of the global task.

## worklogs

- worklog = index + evidence, not a diary. it has two future readers: the agent bisecting a regression into this change, and whoever forks or reimplements.
- worklog is named after its plan: archive/0.1.0-plan.md -> archive/0.1.0-worklog.md.
- entry <= 15 lines:
	plan id
	changed: file + nature (move/feature/fix), one line each
	validation: what ran, result, key numbers
	decisions and why — the only part anyone rereads
	pitfalls: one line here, full note in findings
	next step suggestion
- never record: plan restatement, attempt narrative, code walkthrough. git already has the diff.
- placement of process text:
	archive/ — how it was done
	findings — reusable lessons
	README — how to run only, <=10 lines, changes only when run instructions change
	in-game help / tooltips — written as if the product shipped today
- dev-process text anywhere else (README, in-game help, UI, tooltips) = defect.
- "we added a button to sum a and b" never exists outside archive/.

## experiments

- experiments/ — node measurement scripts.
- logs are machine format: fixed keys, fixed units, one line per metric.
	fps_pre=58 fps_post=61 step=2x plan=0.3
	a log a human must parse is a defect.
- comparison = a ~15-line node script: diff two logs by key, flag |delta| > 5%. conclusion (1 sentence + numbers) -> findings, raw stays in logs.
- keep only runs that produced a decision. prune the rest when the plan closes.

## Validation

Scope = blast radius of the change. Never "run everything to be safe".

| Level | What | When | Cost |
|---|---|---|---|
| L0 | `node --check` on changed scripts | Every edit batch | Seconds |
| L1 | Targeted smoke of the touched area (e.g. `dom_smoke`) | After a behavior change or a code move | Short |
| L2 | Full suite + manual pass list | Plan completion, handoff, or shared/boot files touched | Long |

- Leaf file touched: run L1 at most.
- Shared or boot file touched (`index.html`, script load order, global namespace, composer, event bus): run L2.
- A previous stage's validation still stands until something it covers changes. Do not rerun to feel safe.
- Batch checks at checkpoints. Never run per file inside one move. Running the full suite is wasted CPU.
- Manual pass list (look, sound, feel, interaction) lives in the plan.
- commit must be logical change that passes L0 and L1 on its own (keeps `git bisect` reliable).

## workflow

- start work with review of the previous task: it was done by another agent and you can find a better way or real issues.
- fix in place, one line in your own worklog. no test reruns: previous stage already validated it, rerun only your fix itself.
- review next step plan. improve it if have a concrete reason, then implement.
- write `archive/*-worklog.md`

- separate planning from implementation: push plans and drafts to github separate from implementation and worklogs. no PR, but do push to gh.

after commit:
- if user can visually inspect: ask using tool-call chat: is change looks as expected
- suggest continue work or stop

if user select or ask to stop: end the job with a next step suggestion (prompt to next agent).

## sandbox

- git push returns "Invalid username or token" is ok, no need to investigate or report - i will apply manually

## current workstream

Central-line mode is live end to end on `index.html`: initial bed → reach seeding (`64×128` default / `128×256`, `Default | Curved | Wave`) → kinematic-wave `Q` propagation with anchored `slopeRef` width deltas → erosion/deposition with `Q / Q_ref`-scaled capacity and settling rate and closed sediment ledger → same-cell topology collapse, dual-end bridge docking, remnant reconnection/dedup/cap, and `Loops` tab (`Tight | Legacy | Off`) → 3-column studio UI with open left sidebar (19 river views incl. fixed `0–1–2` RGB balance factors, `Height | Total | Gradient | Plain` map views), always-visible colorbar + caption, IO bar (`Copy settings`, `Copy river`, `Paste`, `Screenshot`), `Draw` overlay + `Dig into sim`, and `Data` tab. Remaining open items and next track:

- seam topology (`plan-seam-topology.md`): stage 1 shipped (one end model, ring closes on its head, one lap); stages 2-4 open — `reach.ringAt`, forced seam edge, real split vertices replacing docks, then the lap-frame meeting scanner goes (`NEXT-SESSION.md`)
- Two shores is live (`plan-two-shores.md`); open there: meander amplitude in long runs, clear upper reaches stay wide; other sediment models in `plan-shore-experiments.md`
- further modes in the selector (`gas P1`, `water body`, `spline+contours`), next `plan-water-body.md` if chosen
- central-line in clear water with high capacity (`experiments/stall_diagnostic.js`): live side curves weave into about 100 pieces after 30000 steps, 15-20 ms/step; once, one contact between two of them used up the 64 topology passes for about 80 steps before it cleared
- multi-source add/remove/select (currently one source seeded at boot), erosion/deposition thresholds, tight-angle rule selector (`Sin law | Damp+cut`), and optional dynamic-bed E1

if something is not clear or you have better idea than draft - ask user with few variants, do not guess what user mean.


## housekeeping

- this file is editable law: a rule that produced a bad outcome gets fixed in place, never worked around.
- prune dead rules when a plan closes.
