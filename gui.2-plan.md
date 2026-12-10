# Plan gui.2 — Parameter Sharing and River Serialization

## Goal

Give every sidebar control a stable `arg=value` identity so a session can travel three ways: copied as text, stored in the URL (only values that differ from defaults), or diffed against a checkpoint so a user can move controls and copy exactly what changed. In addition, serialize the live river — nodes and reach curves, optionally with discharge and sediment — as compact text sized for pasting into a chat.

## Ownership and Files

- `gui.js` owns the parameter registry: one descriptor per control with `id`, element, event, `get`/`set`, format, and default snapshot. It binds controls to the registry and exposes `params`, `setParam`, `setStatus`, `resetMap`.
- `share.js` owns the checkpoint/diff, URL hash encode/decode, clipboard writes with button feedback, and the `rc1` river serialization format.
- `index.html` owns the `Parameters` and `Serialize` fieldsets, their button ids, and script order (`gui.js` → `share.js` → `main.js`).
- `main.js` owns boot wiring (`share.init()` after `gui.init()`) and routes the engine hotkey through the registry.

## Parameter Registry

| id | control | state read | format | default |
|---|---|---|---|---|
| `engine` | `ui-engine` | `sim.engine` | raw | `centerline` |
| `feed` | `ui-feed` | `hydro.params.sourceFeed` | raw | `loop` |
| `tight` | `ui-tight` | `hydro.params.tightMode` | raw | `dampCut` |
| `view` | `ui-view` | `render.viewMode` | raw | `natural` |
| `speed` | `ui-speed` | `sim.speed` | 1 dp | `1.0` |
| `slope` | `ui-slope` | `terrain.slope` | 3 dp | `0.020` |
| `noise` | `ui-noise` | `terrain.noiseAmplitude` | 2 dp | `1.00` |
| `seed` | `ui-seed` | the input (no state field) | integer | `42` |
| `erode` | `ui-erode` | `hydro.params.vErode` | 2 dp | `0.75` |
| `deposit` | `ui-deposit` | `hydro.params.vDeposit` | 2 dp | `0.55` |

- `set` is the single write path: it writes element, state, output text, and side effects (engine conversion, grade-potential refresh, `vDeposit <= vErode - 0.05` coupling). UI events, URL load, and hotkeys all go through it; selects ignore values their option list rejects, ranges are clamped by the element itself.
- `init` first syncs every control from state, snapshots each formatted value as the default, then binds `p.set` on the control's event.
- The format function is canonical: diffs, URL entries, and clipboard lines all compare and emit `fmt(get())` strings, so float noise never shows up as a change.

## Clipboard and Checkpoint

- **Copy parameters** — all registry lines, `id=value` one per line.
- **Set checkpoint** — snapshot the formatted values.
- **Copy changed** — only lines whose formatted value differs from the checkpoint; an empty diff reports that nothing changed, a missing checkpoint asks for one first.
- **Copy URL** — re-encode the hash, then copy `location.href`.
- Buttons flash `Copied` / `Set` for ~0.9 s (the status line reverts to stats every 15 frames, so it cannot carry the feedback alone); the status line carries the counts.

## URL

- On every control `change` event — and before Copy URL — the hash is rewritten from parameters whose formatted value differs from the snapshot default; defaults are omitted, giving `#engine=banks&slope=0.035`.
- Opening the page applies each pair through the registry in table order (erode must apply before deposit for the coupling), re-encodes to canonical form, and rebuilds the map when `seed` or `noise` is present, because those only take effect through generation. Unknown keys are skipped; out-of-range numbers are clamped by the controls.
- Writes use `history.replaceState` so dragging a slider does not stack history entries, falling back to `location.hash` where replaceState is unavailable (`file://` links must keep working).

## River Serialization (`rc1`)

Header, then one line per node, then one line per reach:

```
rc1 engine=centerline seed=42 noise=1.00 slope=0.020 nodes=2 reaches=1
n 0 source 45.2,10.3 q=1.00 ld=0.000
n 1 sink 64.0,250.1 q=0.00 ld=0.000
r 0>1 q=1.00 ld=0.000 45.2,10.3,5.2 45.9,11.8,5.1 ...
```

- **Copy curves** omits every `q=`/`ld=`; **Copy curves + flow** adds node discharge (`qSrc` for sources, `qTotal` otherwise) with staged sediment `loadIn`, and reach `Q` with `loadOut`.
- Geometry follows the active engine per reach (`view.engine`): centerline reaches emit `x,y,w` triples from the channel view; `banks` reaches emit two lines, `… L x,y …` then `r in>out R x,y …`, from the view's bank arrays.
- Coordinates and width use 1 decimal (map cells), discharge 2, sediment 3. Active graph only; with the graph off the copy reports that the graph view is required. Counts in the header let a truncated paste be detected.

## Validation

- **L0:** `node --check` on changed scripts; every HTML `id` unique; no id shadows a top-level JavaScript binding.
- **L1:** `experiments/gui-test.js` — Node VM with DOM/canvas/clipboard stubs. Verify boot defaults and outputs; copy parameters (10 lines); checkpoint → slope change → copy changed emits only `slope=…`; erode slider clamps deposit state, input, and output; hash encodes only non-defaults and clears when they return to default; a second context booted with `#engine=banks&seed=123&slope=0.035` applies all three, rebuilds identical terrain for seed 123, and re-encodes canonically; centerline curves and flow variants parse-shaped; banks engine emits `L`/`R` lines; graph-off copy refuses; the engine hotkey updates the select.
- **L2 manual pass:**
  1. Move slope and erosion sliders, Copy changed, paste — only moved values appear, in `arg=value` lines.
  2. Copy URL, open it in a fresh tab — same controls, same terrain seed, canonical hash.
  3. Copy curves and Copy curves + flow on both engines; confirm node/reach counts match the map and the flow variant adds `q`/`ld`.
  4. Checkpoint, change nothing, Copy changed — reports no changes; without a checkpoint it asks for one.
  5. Narrow/mobile layout: new fieldsets stack in the two-column grid, buttons remain tappable, status stays readable.
