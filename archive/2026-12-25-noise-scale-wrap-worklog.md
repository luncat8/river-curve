# noise scale + map wrap

noise-scale (terrain)
changed: map.js — generate/noise take a scale; MAP.NOISE_SCALE 64 -> 16
changed: main.js — APP.noiseScale=16, Noise scale slider (4..128 c) after Noise amplitude, regenerates like amplitude
changed: report.js — world line carries noiseScale=, parser restores it
validation: node --check map/main/report; noise_test, dom_smoke, section_step_test, initial_bed_test, report_test pass
decisions: "4x smaller" applies to the scale (feature size), not amplitude — 64 cells was one hill across a 64-wide map; at 16 mean cell-to-cell delta is ~3x (2.3e-3 vs 7.8e-4 at amp 0.1, seed 7)
pitfalls: default-scale change alters every seeded field; fixtures asserting exact fields now pin scale 16 explicitly
next: X/Y wrap checkboxes

map-wrap (central-line)
changed: map.js — wrapX/wrapY on the map; coord/cellAt/minimum-image helpers; sampleGround and landAround fold across wrapped axes
changed: river.js/water.js — boundX/boundY replace border clamps (migration, elastic, seed meander, span splits); footprints take wrapped cells; samplePath unwraps seam-crossing paths
changed: bed.js — trace, pit jumps and dig band cross the seam on wrapped axes
changed: render.js — ribbons/centerlines/arrows/labels shift per segment and clip to the map; probe uses wrapped deltas
changed: main.js/report.js — X-wrap/Y-wrap checkboxes in Terrain (off by default); reports carry wrapX=/wrapY= and paste restores them
validation: node --check all touched; wrap_test, dom_smoke, render_test pass; full experiments/*_test.js suite passes
decisions: stations stay unwrapped (curve math never sees a jump; map access folds home, render ghosts/clips). Source/outlet stations stay pinned, so Y-wrap lets interior stations cross top/bottom but does not turn the reach into a through-flow loop. Two-shores keeps its edge mouths (toroidal shore loops are a separate design).
pitfalls: topology bucket grid and junction landing still work in unwrapped plane coordinates, so seam-crossing contacts between different reaches are missed rather than cut wrongly; see findings.
next: long wrapped run (30k steps, X-wrap on) watching topoStats and ledger drift
