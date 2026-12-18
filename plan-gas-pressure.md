# Gas pressure mode plan — P1

## Scope

P1 is an optional compressible-gas experiment between two explicit shores. It explores how terrain/gravity and pressure change can move a compressible medium without a 3D river bed. It is not the default river solver and can be implemented in parallel after the shared flow/GUI contracts are ready.

## Representation and physics

- Reuse two-shore geometry and topology, including zero-contact handling and derived wet faces. No standalone distribution node or visible circle in normal operation.
- Track gas amount and area/volume per connected region; a simple starting pressure relation is `P = amount/area` in normalized 2D units (with a positive area floor only for the pressure division, never for water width). Pressure is not water discharge and a uniform face pressure alone is not a river-flow solver. Gas amount, gas density and common water Q must have explicit units and separate ledgers; reference-state calibration must not hide a mismatch. If the box is rigid and total gas is conserved, pressure is a ratio, not a quantity to renormalize each step; if the domain is open, add an explicit ambient source/sink term with its own ledger entry.
- Add directed flux between neighboring regions/sections from positive effective head differences, including terrain head and pressure contribution. Keep the default river convention of no uphill flow in effective head; any pressure-only experiment must still be explicitly labeled and must not route against effective head. Flat effective head holds state instead of falling back to width-based flow. A pressure gradient may be large at first; cap only the per-step displacement/velocity (as Fable caps integration speed), not the pressure or curvature.
- Moving film samples use Fable's stability kit, but only as geometry operators: cubic midpoint subdivision on long film segments, merge nodes closer than a minimum spacing (except wall-wall), a 4th-order smoothing term on film nodes, tangential spacing equalization (`KE`), and an anti-kink term active only beyond a sharp-corner threshold. None of these may change gas amount (that is transferred separately by face area share).
- A pressure-driven film is an over-damped integrator: sum pressure normal (`dP` between the two cells times the edge normal), elastic stretch over rest length with plastic creep so it only returns part-way, plus wall/border constraints; cap per-step displacement so a fast pressure pulse cannot tunnel a film through another (the collision sweep still runs every substep). Use Fable's two-pass bucket grid for the contact sweep and a reusable `cand` pair list; rebuild pressure/face areas only after topology is rebuilt.
- Source Q, sink and sediment contracts remain common (including `Q / Q_ref`-scaled sediment capacity and settling rate via `LAW.capacity` / `LAW.flowScale`). Gas bookkeeping is separate from sediment mass; never use gas normalization to hide a conservation error.

## Topology and conservation

- Split/merge gas amount explicitly across topology changes: give a new face a share of each old face's amount proportional to shared wall length (normalized by that old face's total claim) and area; if the face geometry is rebuilt from cells, split by area share. A removed face's amount goes to its heirs, not to a global normalizer. Do not copy Fable's global gas renormalization, sliver leakage or redundant-film popping, or Gemini's drained-cell deletion.
- If a region drains or becomes blocked, retain geometry/history and account for gas or water explicitly; no silent disappearance. Do not pop a film with the same cell on both sides if it carries river history; that rule is only for a redundant soap film.
- Use the same shore-contact rules as two-shore mode. Junction flow uses a derived face/control volume, not an artificial node.

## GUI and implementation

1. Add a P1 mode adapter using the common renderer, source/sink and controls.
2. Add a pressure debug view and gas/region diagnostics; expose pressure only in P1.
3. Implement pressure/terrain flux and explicit split/merge ledgers, then compare with the common flow solver on simple fixtures.
4. Keep P1 optional; if it cannot preserve river invariants, retain it as an experiment rather than replacing the default flow model.

## Acceptance

- Gas amount is conserved through split/merge unless explicit source/sink input/output accounts for the difference. A pressure/continuity step has a separately asserted balance; a transport-speed change must not be treated as gas creation.
- Terrain/tilt changes produce a stable pressure/flow response; no NaN, crossings or artificial distribution nodes. A reference straight reach matches the common flow fixture at calibration; a flat fixture must retain rather than flow.
- Zero-contact and blocked states retain state without hidden deletion. Shared Q/sediment ledgers remain auditable.
- Pressure view is opt-in and clearly distinct from water-speed, width and sediment views.
