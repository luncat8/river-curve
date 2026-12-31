# 2026-12-31 — dig rule switch, ramp-tied continuation routes

plan: `plan-initial-bed.md` (pit rule), `plan-flow-ends.md` (route ownership)

## changed

- `bed.js` — fix: `BED.stopAtPit`/`BED.isPit` own the pit rule for a path nobody walked;
  `BED.curvePath` reads `digPits`. `stopAtPit` treats `undefined` as "rule on" so the four-argument
  callers keep the old walk.
- `main.js` — fix: the `Dig to nearest lower point` checkbox rebuilds the world like the other
  terrain controls; the Curved preset and `Dig into sim` pass their path through the same rule.
- `river.js` — fix: a stored continuation route records `wrapSign` (the ramp) beside `wrapDig` (the
  rule); `growWrap` and the re-arm in `ensureWrap` re-trace when either moves. `wrapSettleSign` and
  the two new fields carried by the topology-cut clone.
- `plan-flow-ends.md` — new: ends are peers, the flow law decides direction, the seam is a
  continuation rather than a level edge. `draft/flow-ends-draft.md` keeps the user's statement.
- `plan-initial-bed.md` — the pit rule as a switch, on, off and the rebuild.
- `experiments/initial_bed_test.js`, `experiments/wrap_test.js`, `experiments/dom_smoke.js` — fixtures.

## validation

- `node --check` on every changed script.
- `initial_bed_test`, `wrap_test`, `dom_smoke`, then the whole suite: 32/32 green.
- Toggle, default 64x128 scene: boot path 103 cells at mass 416.260; off → 15 cells at 426.066
  (the channel stops at its first pit and the un-dug ground stays); on → 103 cells, 416.260 again.
- Ramp flip fixture: route traced with `lapSign = 1` (`wrapSeam` false) is re-traced at
  `lapSign = -1` with `wrapSeam` true, ledger closed.
- 20000-step baseline unchanged: `held = 0`, `exported = 0`, amount residual 2e-15, `stored` frozen
  at 6.8403, widest station 9.25, 2.07 ms/step.

## decisions

- The pit rule is a terrain rule, so a toggle rebuilds: the dug channel is terrain, and there is no
  honest un-dig. Redrawing only made the control look dead.
- The rule owns every dug path, not only the traced one. A preset meander and a drawn stroke are
  channels like any other; leaving them exempt is what made the switch look always-on.
- A route belongs to the rule *and* the ramp it was walked under. Same staleness machinery, one
  extra field, no new state machine.
- Stage 3 of `plan-seam-topology.md` is a transport change, not a solver change: a ring on a tilted
  wrapped tile has no steady level solution (the ramp injects `lapDrop` per lap while levels are
  single-valued), so the closure may not become a level edge. Full argument in `plan-flow-ends.md`.
- Head/tail are roles, not facts. Reversing reaches to keep stations "in flow order" stores a
  canonical direction nothing needs; direction is derived from the solve instead.

## pitfalls

- A helper that defaults to "on" must compare against `false`, not test truthiness: a four-argument
  preset call passes `undefined` and truncated every preset path until `stopAtPit` read `digPits !== false`.

## next

`RIVER.endFacts` for both ends, then `RIVER.growFrom` so either end can continue the curve, then the
seam pair in `FLOWGRAPH` (`plan-flow-ends.md`, order of work in `NEXT-SESSION.md`).
