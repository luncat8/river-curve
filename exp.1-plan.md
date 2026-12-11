# Plan exp.1 — Headless Scenario Suite & Engine A/B Comparison Harness

## Goal

Create a deterministic, headless Node scenario & benchmark suite (`experiments/`) that loads simulation scripts directly from `index.html` in a single `vm` context, runs identical seeded scenarios on both `centerline` (Engine A) and `banks` (Engine B), verifies all acceptance invariants, and outputs strict machine-format `key=value` logs with a ~15-line diff comparator.

## File Ownership

- `experiments/harness.js` — owns the headless load (the script order from `index.html` joined into one function body, because per-file `vm` contexts lose V8 inlining and measure ~15x slow) plus shore-crossing and reach-metric audits.
- `experiments/scenarios.js` — owns seeded reproducible scenarios, invariant assertions, and fixed-key machine-format metric logging (optional: `graph-test.js`, `channel-test.js` and `gui-test.js` already cover the invariants).
- `experiments/compare.js` — ~15-line Node script diffing two `key=value` log files and flagging `|delta| > 5%` (optional; the engine A/B comparison it was written for no longer exists).

## Scenarios (`experiments/scenarios.js`)

Each scenario runs deterministically from a fixed seed (`seed=101`) under both `engine=centerline` and `engine=banks`:

1. **`straight_meander` (3,000 steps):**
	- Single source `(64, 20, Q=1.0)` with `0.15`-cell lateral sine seed, `sourceFeed='loop'`, `tightMode='dampCut'`.
	- Verifies meanders emerge (`sinuosity > 1.18`), natural wavelength `lambda / w ∈ [7, 16]`, width settles (`width_err_pct < 15`), and closed-loop mass drift `|mass_drift_pct| < 0.01`.

2. **`runaway_bend_resolution` (2,500 steps):**
	- Pre-bent high-turn loop (`theta_init = 165°`), testing `'dampCut'` vs `'elastic'`.
	- Verifies bend resolves within `2,500` steps (neck cuts off to oxbow in `'dampCut'` or stabilizes bounded `< 165°` in `'elastic'`), zero `NaN` or unbounded vertex excursion.

3. **`confluence_and_crossing` (2,000 steps):**
	- Two sources `(42, 20, Q=1.0)` and `(86, 20, Q=1.5)` converging into a `'lake'` node, plus a third mid-map tributary `(24, 90, Q=0.8)`.
	- Verifies `q_balance_err === 0` (`< 1e-6` float tolerance across every node at every step), smooth downstream width transition, and exact closed-loop sediment recycling across all 3 sources.

4. **`q_step_shock` (1,500 steps):**
	- Step `Q` from `0.5 -> 3.5 -> 0.8` every `500` steps.
	- Verifies monotone width relaxation (`max_dw_step_pct <= 5.0`) and zero bank-crossing (`min_w >= wMin`) in both engines.

## Machine Log Format

One line per scenario-engine run, fixed keys, fixed units (`pct`, `cells`, `deg`, `ms`):

```text
scenario=straight_meander engine=centerline steps=3000 step_ms=0.18 sinuosity=1.34 mean_w_cells=8.12 width_err_pct=1.22 max_bend_deg=118.4 oxbows=1 mass_drift_pct=0.0002 q_err=0.000000
scenario=straight_meander engine=banks steps=3000 step_ms=0.29 sinuosity=1.31 mean_w_cells=8.35 width_err_pct=1.84 max_bend_deg=121.0 oxbows=1 mass_drift_pct=0.0003 q_err=0.000000
```

## Comparator (`experiments/compare.js`)

- Accepts `node experiments/compare.js logA.txt logB.txt`.
- Pairs lines by `scenario`, compares numeric keys, and prints keys where relative `|delta| > 5%`.
- Record 1-sentence conclusions + key numbers in `findings-pitfalls.md`; prune scratch logs when closing the plan.

## Validation

- **L0:** `node --check experiments/vm-load.js experiments/scenarios.js experiments/compare.js`
- **L1:** Run `node experiments/scenarios.js` and assert exit code `0` (all scenario acceptance invariants pass on both engines).
- **L2:** Run `node experiments/compare.js` comparing `engine=centerline` vs `engine=banks`, record throughput (`step_ms`) and morphological deltas in `findings-pitfalls.md`.
