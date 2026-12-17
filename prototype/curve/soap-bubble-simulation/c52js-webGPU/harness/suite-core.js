// owns: the device and CPU-sim suites.
// edit for: the adapter/device report or the CPU frame budget gate.

'use strict';

async function suiteDevice(ctx) {
	var s = await ensureDevice(ctx);
	ctx.check('device', 'adapter acquired', !!s.adapter, Env.gpu(s.adapter, s.fallback));
	ctx.check('device', 'device acquired', !!s.device, 'timestamp-query ' + (s.tsQuery ? 'yes' : 'no'));
	var shaders = [['WGSL_COLOR', WEBGPU.WGSL_COLOR], ['WGSL_GRADIENT', WEBGPU.WGSL_GRADIENT], ['WGSL_HTEX', WEBGPU.WGSL_HTEX]];
	for (var i = 0; i < shaders.length; i++) {
		var r = await WebGPUHarness.compileCheck(s.device, shaders[i][1], shaders[i][0]);
		ctx.check('device', 'production shader ' + shaders[i][0] + ' compiles', r.ok, r.messages.join(' | ') || 'clean');
	}
}

/* ---------------- sim: CPU invariants + frame timing (no GPU work) ---------------- */
function runSceneCpu(scene, W, H, params) {
	var sim = SIM.create(W, H, params, 1337);
	sim.reset(scene);
	for (var f = 0; f < 30; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
	var times = [];
	for (var g = 0; g < FRAMES; g++) {
		var t0 = performance.now();
		scriptSim(sim, 30 + g); sim.frame(1 / 60);
		times.push(performance.now() - t0);
	}
	times.sort(function (a, b) { return a - b; });
	return { sim: sim, median: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)] };
}
function suiteSim(ctx) {
	var scenes = [
		{ name: 'lab', W: 536, H: 1048, params: Object.assign(SIM.defaultParams(), SIM.erosionDefaults()) },
		{ name: 'foam', W: 900, H: 560, params: SIM.defaultParams() },
		{ name: 'erosion', W: 536, H: 1048, params: Object.assign(SIM.defaultParams(), SIM.erosionDefaults()) },
	];
	for (var i = 0; i < scenes.length; i++) {
		var sc = scenes[i];
		var r = runSceneCpu(sc.name, sc.W, sc.H, sc.params);
		var sim = r.sim;
		var edges = 0; for (var e = 0; e < sim.ealive.length; e++) if (sim.ealive[e]) edges++;
		ctx.note('timing', sc.name + ' CPU sim frame (JS only: particles+cloth+gas+topology, no GPU): median '
			+ r.median.toFixed(3) + ' ms · p95 ' + r.p95.toFixed(3) + ' ms · nodes ' + sim.nx.length
			+ ' · edges ' + edges + ' · cells ' + sim.stats.cells + ' · particles ' + sim.particles.length);
		ctx.check('sim', sc.name + ' positions/pressure finite', finite(sim.nx) && finite(sim.ny) && finite(sim.fP), 'nodes ' + sim.nx.length);
		ctx.check('sim', sc.name + ' topology alive', sim.stats.cells > 0 && edges > 50, 'cells ' + sim.stats.cells + ' · edges ' + edges);
		ctx.check('sim', sc.name + ' CPU frame median under budget', r.median < BUDGET, r.median.toFixed(3) + ' ms < ' + BUDGET + ' ms (budget is a smoke gate, not a perf verdict)');
		if (sc.name === 'lab') {
			var pMin = Infinity, pMax = -Infinity;
			for (var f = 0; f < sim.fP.length; f++) if (sim.falive[f]) { if (sim.fP[f] < pMin) pMin = sim.fP[f]; if (sim.fP[f] > pMax) pMax = sim.fP[f]; }
			ctx.check('sim', 'lab live-gas pressure spread (P=n/A actually varies)', pMax - pMin > 0.005, 'P range ' + pMin.toFixed(3) + '…' + pMax.toFixed(3));
		}
		if (sim.erosion) {
			var changed = 0;
			for (var c = 0; c < sim.map.heights.length; c++) if (Math.abs(sim.map.heights[c] - sim.erosion.initialHeights[c]) > 1e-6) changed++;
			ctx.check('sim', sc.name + ' erosion moved terrain + ledger finite', changed > 0 && Number.isFinite(sim.erosion.eroded) && Number.isFinite(sim.erosion.deposited),
				'changed cells ' + changed + ' · eroded ' + sim.erosion.eroded.toFixed(4) + ' · deposited ' + sim.erosion.deposited.toFixed(4));
		}
	}
}

/* ---------------- terrain: production HTEX shader vs known height fields ---------------- */
// Timestamp-query precision can quantize a single terrain draw to zero. Keep the
// timed pass substantial and repeatable; only the timing probe uses this multiplier.

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.device = suiteDevice;
window.SmokeSuites.sim = suiteSim;
