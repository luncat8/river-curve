# Gas pressure mode plan — P1

## Scope

P1 is an optional compressible-gas experiment between two explicit shores. It explores how terrain/gravity and pressure change can move a compressible medium without a 3D river bed. It is not the default river solver and can be implemented in parallel after the shared flow/GUI contracts are ready.

## Representation and physics

- Reuse two-shore geometry and topology, including zero-contact handling and derived wet faces. No standalone distribution node or visible circle in normal operation.
- Track gas amount and area/volume per connected region; a simple starting pressure relation is `P = amount/area` in normalized 2D units. Pressure is not water discharge and a uniform face pressure alone is not a river-flow solver.
- Add directed flux between neighboring regions/sections from positive effective head differences, including terrain head and pressure contribution. Keep the default river convention of no uphill flow in effective head; any pressure-only uphill experiment must be explicitly labeled.
- Source Q, sink and sediment contracts remain common. Gas bookkeeping is separate from sediment mass; never use gas normalization to hide a conservation error.

## Topology and conservation

- Split/merge gas amount explicitly across topology changes. Do not copy Fable’s global gas renormalization, sliver leakage or redundant-film popping, or Gemini’s drained-cell deletion.
- If a region drains or becomes blocked, retain geometry/history and account for gas or water explicitly; no silent disappearance.
- Use the same shore-contact rules as two-shore mode. Junction flow uses a derived face/control volume, not an artificial node.

## GUI and implementation

1. Add a P1 mode adapter using the common renderer, source/sink and controls.
2. Add a pressure debug view and gas/region diagnostics; expose pressure only in P1.
3. Implement pressure/terrain flux and explicit split/merge ledgers, then compare with the common flow solver on simple fixtures.
4. Keep P1 optional; if it cannot preserve river invariants, retain it as an experiment rather than replacing the default flow model.

## Acceptance

- Gas amount is conserved through split/merge unless explicit source/sink input/output accounts for the difference.
- Terrain/tilt changes produce a stable pressure/flow response; no NaN, crossings or artificial distribution nodes.
- Zero-contact and blocked states retain state without hidden deletion. Shared Q/sediment ledgers remain auditable.
- Pressure view is opt-in and clearly distinct from water-speed, width and sediment views.
