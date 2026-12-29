# Junction fusion: one section per vertex, one width law

## Defects (default scene, 64×128, seed 7, tilt 0.2, X+Y wrap, q=0.02, t=3000 — `width_probe.js`)

1. **Seam bed ratchet.** Reach 0's tail station reads `bed=15.12` against `5.61` one station
   upstream, and the wet width there (5.74) is 2.7× its neighbour's. Three mechanisms add up:
   - `applyReachFlow` stamps `bed := w` whenever `q > 0 && w > bed`. A transient width spike —
     a pooled seam carrying a pulse, or a pooled volume momentarily sitting on a party whose
     span the pool missed — is stamped into the carved bed, and the bed only comes back down
     by deposition, so the bulge is permanent.
   - the seam pool raised `wRef := max(wRef, bed)`, so the stamp also poisoned the reference
     width and with it `wExcess` (bed − wRef), the erosion/deposition drive term.
   - pool membership was found by distance (`JOINT_POOL_R = 0.5`). A party that migrated or a
     landing station that slid misses the scan; the delivered pooled volume then sits on one
     small-span station and `w = (5/3)·vol/(d·span)` explodes — fuel for the stamp.
2. **Two stations at one junction vertex.** A docked mouth and its host vertex, two bonded
   crossing visits, a loop piece and its junction are separate station objects rewritten to
   agree each step. Drift, double booking and membership misses are structural, not bugs.
3. **45° staircases.** Grown continuations append the monotone trace's cell centres resampled
   without the birth-time smoothing passes (`samplePath` smooths, `growWrap` does not), so
   every turn of the trace is a hard corner; joints are excluded from elastic anti-kink, so
   the corners persist and the bank ribbons kite (48°/45° turns mid-reach in the probe).
4. **Segments keep their birth curve's width.** A grown station is born at the mouth's
   *reference* width of the moment (`wrapWRef`), not at the carved width the channel it
   continues from actually has: a pulse running while a tail grows writes wide children that
   never narrow back, so the river's width records when each piece was born.
5. **Near-dry collapse.** A station with a film of water (`vol > 0`, tiny) renders at the
   film width while the carved channel (bed 1.5–1.9) still exists: the reach vanishes into a
   hairline instead of showing its channel.

## Design

### One section per vertex (identity seams, `RIVER.fuseJoints`)

Replaces the per-step distance scan (`shareJoints`). Membership is by construction, not
proximity: every step, before anything moves, the stations topology welded to one point are
found through their links — a mouth's exact `dockAt` vertex, the graph's landing station
(`land`), bonded visit pairs, a loop piece's closing station (`loopBackAt`/`loopForwardAt`),
a periodic loop's tail on its head — and fused into one section:

- the parties pool the carved **bed** they were dug into (mean over parties), one number;
- a seam that hands water end to end (two reaches, all parties at their ends, one giving, the
  gift landing inside the seam — the same gate as before) also pools **amount and load** and
  re-splits them by the arc each party owns, so every party reads one width
  `w = (5/3)·vol_pooled/(d·Σspan)`;
- every other meeting (a take-off onto an interior station, a confluence, a crossing) shares
  the bed and keeps its own water, slope and reference discharge.

Link liveness is O(1): a per-step stamp marks every station of every reach, so a link to a
station a cut removed is dropped instead of pooled. A party's reach and index ride on the
station (`fuseR`/`fuseI`), so no search is needed to size its arc.

### One width law

`applyReachFlow` derives, per station:

- wet width from the stored amount: `wet = (5/3)·vol/(d·span)`;
- the section width: `w = max(wet, bed>0 ? bed : (wRef>0 ? wRef : DEFAULT_WIDTH))`.

The carved channel is the floor of the rendered river: a pulse widens the water above
bankful, a recession returns it to the channel it carved, a film of water still shows the
trench it runs in. `bed := w` is gone — the carved bed is terrain state; it widens by
measured bank cuts, narrows by measured fill, and never chases the water. `wRef` stays the
Manning reference of the arriving discharge and is never raised to terrain.

### Children born into the channel they continue (`growWrap`)

A grown station takes the mouth's **bed** as its bed (the dig continues the same trench), and
its width starts there; `wRef` still seeds from the mouth's reference. The appended chunk is
smoothed with the same passes a seeded path gets (`SMOOTH_PASSES`, ends held) before
resampling, so the monotone trace's staircases never reach the stations.

## Validation

- `experiments/seam_fusion_test.js` (new): default scene, wrap X+Y —
  - no station's bed exceeds 1.6× the largest bed of its non-joint neighbours within 6
    stations (the ratchet), after 3000 steps at q=0.02;
  - `w >= bed` wherever water or a bed exists, and a near-dry station renders its channel;
  - no interior turn steeper than 40° away from seam pins after growth;
  - the pulse (q 0.08 for 240 steps, then 0): amount ledger closes at round-off, exported
    stays 0, the pulse crosses the seam and keeps circulating, and behind it the width
    returns to the carved bed.
- `experiments/long_balance_test.js`: same assertions under the fused seam pass
  (`fuseJoints`, pooled parties agree on water per unit channel, nothing stranded).
- Full suite; `width_probe.js` / `seam_probe.js` for the station tables.
