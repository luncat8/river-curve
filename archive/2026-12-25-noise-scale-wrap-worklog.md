# noise scale + map wrap

noise-scale (terrain)
changed: map.js — generate/noise take a scale; MAP.NOISE_SCALE 64 -> 16
changed: main.js — APP.noiseScale=16, Noise scale slider (4..128 c) after Noise amplitude, regenerates like amplitude
changed: report.js — world line carries noiseScale=, parser restores it
validation: node --check map/main/report; noise_test, dom_smoke, section_step_test, initial_bed_test, report_test pass
decisions: "4x smaller" applies to the scale (feature size), not amplitude — 64 cells was one hill across a 64-wide map; at 16 mean cell-to-cell delta is ~3x (2.3e-3 vs 7.8e-4 at amp 0.1, seed 7)
pitfalls: default-scale change alters every seeded field; fixtures asserting exact fields now pin scale 16 explicitly
next: X/Y wrap checkboxes
