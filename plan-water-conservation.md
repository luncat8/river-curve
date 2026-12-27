# Water conservation on the endless ramp (central-line)

Scope: `flow_graph.js`, `water.js`, `river.js`, `bed.js`, `main.js`, `render.js`; state owner for amount is new (`water.js` section `WATER.amount`).
Replaces the lap-return contract of `plan-central-line-flow.md` and completes `plan-free-ends-sources.md`. Lakes remain `plan-lakes-central-line.md`, which this plan gives the amount ledger it needs.

## Model

The map is an endless ramp in Y (stored tile repeating `lapDrop` lower every lap, one monotone tilt) and a cylinder in X when X-wrap is on. Water is an amount, not a rate:

- **Springs** add water at one station.
- **Junctions** split the arriving discharge between connected streams.
- **A wrapping axis has no world edge.** A free tail on a wrapped axis holds what arrives; it never exports.
- **A plain axis has exactly one exit** per free tail that reached the border away from a source.

Nothing else creates or destroys water. There is no wrap-specific spring, no return, no lap accumulator.

## Ramp direction

The ramp falls with the live tilt, never with the tile's own relief: `MAP.lapSign` is `-1` when `map.tilt < 0` and `+1` otherwise, so erosion reshaping a few cells cannot flip the world under a running river. Every rule that used to assume "downhill is +Y" reads the sign:

- `MAP.seamRow` is the edge the flow leaves the tile on (`ny-1` uphill-to-downhill, `0` on a negative ramp) and `MAP.entryRow` is the opposite edge, so a tail exits at the top and re-enters at the bottom when the world tilts the other way.
- One lap down is one positive `lapDrop` in either direction. `MAP.lapOf` is signed (`+1` one lap down, `-1` one lap up), `MAP.lapRow(lap, row)` is its inverse, `MAP.rowStep` stays the positive step of one row, and no signed lap arithmetic leaks `-0` into readings.
- `BED.trace` ends at the downhill edge; its pit search looks downhill only. A pit with nothing lower pools on a wrapped axis and trenches to the downhill edge on a plain one; the sink row exists only where the ramp runs off the tile.
- A tile with no tilt keeps the historical `+Y` ramp, so a flat or level map behaves exactly as before.

## Contracts

1. **No water is created by geometry.** `FLOWGRAPH.total` equals the sum of live spring discharges, at every step, on every wrap combination. A branching network may split and rejoin; the total never grows by itself.
2. **Amount is a state.** Every station owns the amount of water in its section. The step books `in = out + Δstored + exported + pooled`, and the water ledger keeps its residual at round-off. A pulse is a stored excess that moves; switching a source off stops the inflow but does not delete the excess.
3. **The seam is ordinary.** A station one lap down reads the tile lowered by `lapDrop`; flow, growth, digging and drawing use that reading and nothing else. No code path may test "is this the wrap" to decide water.
4. **A free end is decided by the world, not by the wrap.** Growing tail: water leaves the graph into the new channel. Settled tail on a wrapping axis: a hold node, water stays pooled there. Plain axis at the border: the one exit.
5. **The source is the only inflow.** A reach with no junction is routed like any other, so a lone curve learns its discharge from the graph and dies when its source is zero.
6. **Growth is ordered by the amount.** A tail extends while the water arriving at it still carries the force to move the front (`tailQ` above the settle threshold); below that it holds, keeps its water and draws a pool. The tail re-arms when the amount at it grows, when it moves, or when the world changes (`Y-wrap`, dig toggle, source added or removed). There is no "endless ramp" versus "closed circuit" switch: the amount decides, and a very short leftover beside a channel never grows into it (the fold/absorb measures own that).

## Amount (new state, `water.js`)

Per station: `vol` (cells², `w · d · ds`). Kept in sync by the remap (`RIVER.remesh` already carries section mass), by the bank sweep (`applyWidth`), and by growth (new stations are born with zero `vol` and their birth width).

Step bookkeeping in `WATER.amount` (preallocated, no per-step allocation):

	spring    Σ source Q · dt injected this step
	moved     Σ |q| · dt crossing station interfaces (diagnostic)
	exported  Σ q · dt leaving at a genuine exit
	pooled    Σ q · dt arriving at a hold node (no lake state yet)
	stored    Σ vol over all stations
	ledger    input − exported − pooled − (stored − stored0) — must stay at round-off

`WATER.amountReconcile(river)` returns that residual, exactly as `ledgerReconcile` does for sediment. The Data tab prints `Water in / out / stored / residual` next to the sediment figures.

Transport stays the upwind kinematic wave already implemented (`WATER.advectFlow`), with one correction: the celerity is `dQ/dA` at the anchored slope (as today), and the wave carries `vol` — width follows `vol` while the reach is wet (`w = vol / (d · ds)`, never below the birth width and never above the bank-carved width), so a recession visibly dries and a pulse visibly holds its size.

Width contract, to keep erosion unambiguous:

- `wRef` = birth/normal width from Manning at the anchored slope (as today). It moves only with `q` and `n`.
- `wExcess` = bank advance from the sweep (as today). It moves only with measured erosion/deposition.
- `w = wRef + wExcess` for a wet station.
- A station whose `q` is below `WRAP_FRONT` and whose `vol` is zero is **dry**: it keeps its carved bed and its bank width for the terrain, but it draws no water and carries no sediment.

## Flow graph changes (`flow_graph.js`)

- **Delete** `isWrapLoop`, `planWrapReturn`, `noteWrapReturn`, `returnShares`, `returnNode`, `returnQ`, `river._wrapReturnNext/_wrapReturnUsed`, and the `qReturn` term in `addReach`. Nothing replaces them: a wrapped tail is a hold, not a source.
- **Always build.** `build` no longer returns early when no reach is docked: a river with one reach is a graph with a spring node and a mouth node, so `routeQ`, `s.qBase` and the total are defined for the simplest scene.
- **Node roles.** `outlet` (water may leave the graph) is decided by the world edge only:
  - wrapped axis → never an outlet; a free tail is a `hold` node;
  - plain axis at the border → outlet;
  - docked/cut ends → ordinary junction nodes (they hand water on, they do not export);
  - a growing tail is an outlet into the new channel segment (the channel is produced ahead of the wave and receives the water when the wave reaches it).
- **Hold nodes in the solve.** A hold node has no drain: its level is free and rises with the water it receives. While there is no lake state, the arriving discharge at a hold node is booked to `amount.pooled` and the level clamps at the pooled waterline of its stations — the visible result is a pool at the tail, which is what a pit looks like before lakes.
- **Open basins** (`openBasins`) stays for plain maps; on a wrapped map it must not invent a drain for a component that is otherwise closed (a lap that left the tile): the component's lowest hold node takes the water.

## Growth (`river.js`)

- The continuation route keeps the same rules (one downhill walk on live ground, per-cell lap reading, stops at the first channel met, exact crossing truncation, dock at the meeting, short-leftover refusal). What changes is what it means: the appended stations are the same chain crossing the seam, and the water that reaches them has crossed the fold — there is no separate hand-off.
- Settlement stays a pause, and the state it holds is the amount: `reach.tailState = 'grow' | 'hold' | 'exit'` is derived from `tailQ` against the settle threshold, never stored as a user mode. A hold tail still carries its water, still migrates, and re-arms on movement, on more water, on a world change (`Y-wrap`, dig toggle, source added/removed).
- The lap cap (`WRAP_LAPS`) stops *geometry*, never water: after the cap the tail is a hold node and the water stays in the chain.

## Dig on the ramp (`bed.js`)

- The walk reads `MAP.flowGround(map, x, y, shift, drop)` with the station's lap, so the bottom row of a tile is not a sink; the walk continues into the next lap.
- The pit jump (`lowerTarget`) searches in the lap frame and returns the *stored* cell of the lap it found (`x`, `y mod ny`, lap), so the dig writes the tile once and the reading repeats. A target is valid only if its ramp elevation is below the pit: `ground(target) − lap·lapDrop < pit level`.
- The bed envelope descends by `MAP.rowStep(map)` per row along the ramp (not the flat `MIN_GRADE` when the map has a tilt), so a dug channel descends with the global inclination; on a wrapped map a channel dug one lap down is the lap-0 channel's bed read one lap lower, never a fresh dig toward zero.
- With "Dig to nearest lower point" off, a pit is a hold: the tail pools (Case 4 of `plan-pulse-investigation.md`).
- A footprint straddling the seam already carves per-cell against the waterline of that cell's lap (`WATER.cellWl`); the bed envelope uses the same rule.

## Sources (`main.js`, `render.js`)

- Records are `{ station, reach }` keyed by the head station, resolved through the station after topology cuts (as today).
- Click on a live spring head removes that source (Q → 0) **even when Q is already 0**; the marker disappears. Click elsewhere adds a source: trace, dig, seed a reach dry, set its Q to the slider.
- The Source Q slider writes the last added source, then the newest remaining, then the scene's first spring.
- A source set to zero dries its reach from the head down at wave speed; the water already in the channel flows on and either reaches a junction, a hold tail, or the one plain-axis exit.

## Rendering (`render.js`)

- Water is drawn where `vol > 0` (or `q > 0` while the pulse passes); a dry station draws its bed and banks without water.
- The widths drawn are the station width; source markers show `Q > 0` on, hollow off.
- Folded drawing is unchanged: unwrapped stations fold home; the seam band shows the crossing, not a cut.

## Validation

Fixtures (new file `experiments/water_amount_test.js`, plus updates to `wrap_test.js`):

1. **Pulse, X-wrap + Y-wrap.** Default scene, `Q = 0` → `Q = 0.08` for 300 steps → `Q = 0` for 3000. Assert `|gTot − Q| < 1e-9` while on, `gTot == 0` after; `amount.stored` rises only while the source injects above what leaves; the peak `vol` station moves downstream monotonically and crosses the seam; `pooled` holds the tail's arrival; ledger residual < 1e-9 relative.
2. **No seam special case.** Same probe on `wrapX` only, `wrapY` only, both, neither: the pulse trajectory, the drying profile and the reach count match modulo the axis that exists.
3. **Single reach.** A curve with no junction: `routeQ` defined, `gTot == source Q`, `Q = 0` dries it to zero within the wave time, no growth after the channel is dry.
4. **Hold, not drain.** A tail settled on a wrapped map: no `exported`, `pooled` receives the arrival, the graph total does not grow over 20000 steps.
5. **Leftover near a stream.** A short cut piece beside a live channel never grows; reach count bounded; its load held.
6. **Pit jump on the ramp.** Synthetic 16×32 tilted tile, Y-wrap, a source whose walk ends in a pit: with dig on, the target is one lap down, the dug envelope descends by `rowStep` and no stored cell goes below its lap-0 bed by more than `lapDrop`; with dig off, the tail holds.
7. **Sources.** DOM-driven: add, slider writes only that source, click removes, `Q = 0` source removable, removing does not delete geometry.
8. **Ramp direction.** `experiments/ramp_direction_test.js`: `lapSign`, `seamRow` and `entryRow` follow the tilt; `lapOf`/`lapRow` are inverse on either sign and never return `-0`; a lap down reads lower by `lapDrop` in both directions; a negative ramp grows across the top seam one lap down; the walk pools in a pit on a wrapped axis and trenches to the downhill edge on a plain one; a negative-ramp scene steps with a closed ledger. The mirrored positive cases must pass unchanged.
9. **Regression.** `flow_graph`, `topology`, `wrap`, `routing`, `sediment_*`, `erosion_*`, `main_view`, `dom_smoke` stay green; the lap-accumulation fixtures of `wrap_test.js` are replaced by case 1 and 4.

Acceptance scene (manual): default 64×128, X-wrap + Y-wrap, Source Q 0 → max → 0 at 4× speed. Expected: one visible pulse of wide water runs the whole channel, reappears at the top and continues; the width behind it returns to the birth width; at `Q = 0` the channel drains from the source down and the tail pools; the Data tab shows `Water: in = out + stored`.

## Phases

- **P1 — conservation of flow (done).** The lap return is deleted: `FLOWGRAPH.total` equals the live springs at every step on every wrap combination; `wrap_test.js` asserts no lap accumulation. A source at `Q = 0` is removable. The dig no longer falls back to the sink row on a wrapped axis (a pit stalls the walk and the seam re-entry owns the lap). Deliberately not changed: a reach with no junction is still not solved by the graph — routing it makes the steady solve flatten the seeded profile that the wave scene depends on, so the source boundary stays the reach's own; the graph owns junctions.
- **P1.5 — ramp direction (done).** The seam is direction-neutral: the ramp falls with the tilt, the walk ends at the downhill edge, the pit search follows it, digging stops at an edge with no sink row, and the app places its boot source at the uphill end of the row. Proven by `experiments/ramp_direction_test.js`, a mirrored negative-tilt storyboard (`--tilt=-0.15` on `pulse_frames.js`) and a probe run whose channel climbs three laps with a closed ledger.
- **P2 — amount.** `vol` per station, the wave carries it, widths follow it, the water ledger closes, Data tab shows it. This is what makes the pulse keep its size and lets a dry reach draw dry.
- **P3 — lakes.** Hold nodes become basins with the stage–volume fill of `plan-lakes-central-line.md`; `pooled` becomes `lake volume`.

P1 and P2 are the user-visible fix; P3 is the next track.
