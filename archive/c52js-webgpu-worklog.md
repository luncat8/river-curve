# c52js-webgpu worklog

- plan: c52js-webgpu (port `c52-webGPU` React/Tailwind/Vite prototype to plain classic-script `file://` JS/CSS/HTML)
- changed:
	- `prototype/curve/soap-bubble-simulation/c52js-webGPU/index.html`, `style.css` — added classic-script entry (11 tags, zero external URLs) and standalone CSS
	- `prototype/curve/soap-bubble-simulation/c52js-webGPU/{erosion,banks,sim,snapshot}.js` — moved simulation/report modules to single-global namespaces (`EROSION`, `BANKS`, `SIM`, `SNAPSHOT`) reusing root `MAP` and `REPORT`
	- `prototype/curve/soap-bubble-simulation/c52js-webGPU/{mesh,render,webgpu}.js` — moved/split geometry, terrain RGBA + Canvas 2D fallback, and WebGPU renderer (`MESH`, `RENDER`, `WEBGPU`) with zero per-frame allocations
	- `prototype/curve/soap-bubble-simulation/c52js-webGPU/{ui,main,smoke}.js` — added vanilla DOM panel/HUD (`UI`), boot/loop/input wiring (`APP`, `$`), and headless VM smoke test
- fixes vs `c52-webGPU` (`2bc9e27`): `writeTexture` terrain upload (no `RENDER_ATTACHMENT` missing), `depthClearValue: 1` on `depthLoadOp: 'clear'`, `!hasTerrain` radial gradient, stride-3 `triangulateLoop` dedup, `increment-clamp` union stencil for strokes, full GPU `destroy()`, `rampColor` clamp `ramp.length - 8`, dropped definition-time `MAP.NX`/`MAP.NY` reads
- decisions: renamed `report.js` -> `snapshot.js` (`SNAPSHOT`) to avoid colliding with root `REPORT`; left `c52-webGPU/` and all root files untouched; kept `sim.js` (2887 lines) whole for bit-exact parity during the port
- validation: `node --check` + isolated/shared VM load + style audit pass; `smoke.js` pass (`scenes=9 passes=18 draws=408 textures=3`, plus Canvas 2D fallback); bit-exact parity vs `c52-webGPU` across all 8 scenes (60f river / 30f bubble) and 240f `banks`/`erosion` with pointer drag + all 4 terrain RGBA modes; real browser `file://`, GPU execution, and `wgsl_reflect` not run (no Chromium/Playwright or `node_modules`)
- pitfalls: `GPURenderPassDepthStencilAttachment.depthClearValue` has no WebIDL default and is required when `depthLoadOp: 'clear'`; `c52-webGPU/src/sim/render.js` had extensionless `./Sim` import requiring Vite or a Node resolve hook
- next: open `prototype/curve/soap-bubble-simulation/c52js-webGPU/index.html` in a WebGPU-capable browser over `file://` to verify visuals, stencil strokes, and fallback; optionally run `wgsl_reflect` and split `sim.js` only if future work touches its internals
