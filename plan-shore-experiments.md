# Shore sediment experiments (deferred)

Baseline: Two shores carries sediment in the water body (`plan-two-shores.md`). Each idea below is a separate switchable experiment, judged against that baseline on the same scenes.

## 1. Load carried by shore segments

Every shore node owns a load. Water that slides along the shore moves it to the next node downstream; a node cuts into its own load and deposits from it.

| For | Against |
| --- | --- |
| Easy to draw: colour the shore line by its load | Joining and parting shores must hand loads over without loss |
| Cost grows with shore length, not with water area | An island or a lake shore has no start or end: direction must come from the flow |
| Deposits near a neck grow naturally, because a slow arm drops its load in its first cells | Load of the outer shore needs a rule to reach the inner shore |

- Exchange between shores: node to the facing node, a share per time that falls with width.
- Mixed form: fine sediment in the water body, coarse sediment along the shores. Coarse sediment builds point bars and neck plugs; fine sediment travels to the mouth.
- Keep if: the necks of `oxbow` close at least as cleanly, mass residual stays below 1e-7 through joins, and a step costs no more.

## 2. Flow across the bend

In a bend, surface water moves outwards and bed water inwards. Move load from the outer to the inner shore in proportion to bend × speed instead of even mixing. Expected: steeper bars, faster growing bends, less straightening in long runs. Keep if meander amplitude at 30000 steps grows without wider channels.

## 3. Fresh ground is soft

Ground gets a strength that starts low when deposited and grows with age. The river prefers its own young bars to old land, which gives a meander belt with clear edges. Costs one field per map cell.

## 4. Levees and flood sheets

When a spring runs above its normal discharge, water leaves the shore and drops sediment that thins out with distance. Banks rise beside the river, low ground stays behind them. Needs discharge waves to be worth it.

## 5. Neck breach by level difference

Water stands higher on the upstream side of a neck. Let seepage weaken a thin neck in proportion to level difference / neck length, so cutoffs happen before the shores touch. Low cost: contact search already finds the neck.

## 6. Depth that varies

Pools deepen at bends, riffles shoal between them. Speed and capacity then follow depth, and an old bed keeps its shape. This is the dynamic bed of `plan-erosion.md` on the half-cell grid; do it last, because every other rule assumes constant `d`.

## Order

5 and 2 are small and aim at visible weaknesses. 1 is the largest change of structure: try it after 2, which shows how much of its benefit comes from moving load between the shores. 3, 4 and 6 add state and come later.
