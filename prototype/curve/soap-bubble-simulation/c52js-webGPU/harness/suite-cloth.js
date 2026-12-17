// owns: the cloth suite — P3b gas pressure, springs, shrink and bending against the CPU substep.
// edit for: the cloth force comparison or its scene fixture.

'use strict';

function buildClothSim() {
	var params = Object.assign(SIM.defaultParams(), SIM.erosionDefaults());
	var sim = SIM.create(536, 1048, params, 1337);
	sim.reset('lab');
	for (var f = 0; f < 120; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
	sim.pointerGone();
	// the comparison is only index-stable while nothing is born or dies mid-substep
	sim.particles.length = 0;
	return sim;
}
async function suiteCloth(ctx) {
	var s = await ensureDevice(ctx);
	if (!s.device) return;
	var shaderCheck = await WebGPUHarness.compileCheck(s.device, ParticleStage.shaders.stage, 'P3b cloth kernels');
	ctx.check('cloth', 'P3b cloth/gas WGSL compiles', shaderCheck.ok, shaderCheck.messages.join(' | ') || 'clean');
	if (!shaderCheck.ok) return;
	var sim = buildClothSim();
	var dt = 1 / 60;
	var nN = sim.nx.length;
	var nF = sim.falive.length;
	var nE = sim.ea.length;
	var nodesBefore = nN;
	ctx.note('cloth', 'lab scene · nodes ' + nN + ' · edges ' + nE + ' · faces ' + nF + ' · particles ' + sim.particles.length);

	// the CPU substep creeps rest lengths and may remesh, so the whole force-phase input is
	// snapshotted and put back before the GPU runs on it
	var snapCloth = {
		nx: Float64Array.from(sim.nx), ny: Float64Array.from(sim.ny), erest: Float64Array.from(sim.erest),
		ea: Uint32Array.from(sim.ea), eb: Uint32Array.from(sim.eb),
		eL: Int32Array.from(sim.eL), eR: Int32Array.from(sim.eR),
		ealive: Uint8Array.from(sim.ealive), ewall: Uint8Array.from(sim.ewall),
		adj: sim.adj.map(function (list) { return list.slice(); }),
		nalive: Array.from(sim.nalive), nwall: Array.from(sim.nwall), npinned: Array.from(sim.npinned),
		friver: Array.from(sim.friver), fgas: Array.from(sim.fgas), falive: Array.from(sim.falive), fP: Array.from(sim.fP),
	};
	// the CPU substep leaves its per-node accumulators behind: vx/vy (pressure + shrink +
	// bending) and ex/ey (springs), which is exactly what the GPU chain must reproduce
	sim.substep(dt, true, dt);
	var cpuVx = Float32Array.from(sim.vx);
	var cpuVy = Float32Array.from(sim.vy);
	var cpuEx = Float32Array.from(sim.ex);
	var cpuEy = Float32Array.from(sim.ey);
	var cpuFarea = Float32Array.from(sim.farea);
	var cpuFP = Float32Array.from(sim.fP);
	var topologyKept = sim.nx.length === nodesBefore && sim.ea.length === snapCloth.ea.length;
	ctx.check('cloth', 'CPU substep leaves the node and edge sets comparable', topologyKept,
		topologyKept ? nodesBefore + ' nodes · ' + snapCloth.ea.length + ' edges before and after' : 'remesh changed the topology — comparison skipped');
	if (!topologyKept) return;

	copyInto(sim.nx, snapCloth.nx);
	copyInto(sim.ny, snapCloth.ny);
	copyInto(sim.erest, snapCloth.erest);
	copyInto(sim.ea, snapCloth.ea);
	copyInto(sim.eb, snapCloth.eb);
	copyInto(sim.eL, snapCloth.eL);
	copyInto(sim.eR, snapCloth.eR);
	copyInto(sim.ealive, snapCloth.ealive);
	copyInto(sim.ewall, snapCloth.ewall);
	copyInto(sim.nalive, snapCloth.nalive);
	copyInto(sim.nwall, snapCloth.nwall);
	copyInto(sim.npinned, snapCloth.npinned);
	copyInto(sim.friver, snapCloth.friver);
	copyInto(sim.fgas, snapCloth.fgas);
	copyInto(sim.falive, snapCloth.falive);
	copyInto(sim.fP, snapCloth.fP);
	for (var ra = 0; ra < snapCloth.adj.length; ra++) {
		sim.adj[ra].length = 0;
		for (var rk = 0; rk < snapCloth.adj[ra].length; rk++) sim.adj[ra].push(snapCloth.adj[ra][rk]);
	}

	if (!particleStage) particleStage = ParticleStage.create(s.device);
	var info = particleStage.prepare(sim);
	ctx.check('cloth', 'GPU stage uploads the face and adjacency CSRs', info.faces === nF && info.nodes === nN,
		'faces ' + info.faces + ' · nodes ' + info.nodes + ' · edges ' + info.edges);
	s.device.pushErrorScope('validation');
	particleStage.clothStep(dt, sim);
	var clothErr = await s.device.popErrorScope();
	ctx.check('cloth', 'P3b chain submits a clean command buffer', !clothErr, clothErr ? clothErr.message : 'no validation errors');
	var gpu = await particleStage.read();

	var worstArea = 0, sumCpuArea = 0, sumGpuArea = 0, worstP = 0;
	for (var f = 0; f < nF; f++) {
		if (!sim.falive[f]) continue;
		var dA = Math.abs(gpu.faces.area[f] - cpuFarea[f]);
		if (dA > worstArea) worstArea = dA;
		sumCpuArea += cpuFarea[f];
		sumGpuArea += gpu.faces.area[f];
		var dP = Math.abs(gpu.faces.pressure[f] - cpuFP[f]);
		if (dP > worstP) worstP = dP;
	}
	ctx.note('cloth', 'face area Σ CPU ' + sumCpuArea.toFixed(3) + ' px² · GPU ' + sumGpuArea.toFixed(3)
		+ ' px² (box area ' + sim.boxArea.toFixed(3) + ') · worst per-face |Δarea| ' + worstArea.toFixed(6)
		+ ' px² · worst |ΔP| ' + worstP.toFixed(6));
	ctx.check('cloth', 'GPU face areas close like the CPU pressure pass',
		Math.abs(sumGpuArea - sumCpuArea) <= Math.max(4, sumCpuArea * 2e-5) && worstArea <= Math.max(4, sumCpuArea * 2e-5),
		'Σ area Δ ' + Math.abs(sumGpuArea - sumCpuArea).toExponential(3) + ' · worst face Δ ' + worstArea.toExponential(3));
	ctx.check('cloth', 'GPU gas pressure matches P = min(PMAX, n/A)', worstP <= 1e-4,
		'worst |ΔP| ' + worstP.toExponential(3) + ' over ' + nF + ' faces');

	var worstVel = 0, scaleVel = 0, worstSpring = 0, scaleSpring = 0;
	for (var n = 0; n < nN; n++) {
		var dvx = gpu.nodeVel[n * 2] - cpuVx[n];
		var dvy = gpu.nodeVel[n * 2 + 1] - cpuVy[n];
		var dv = Math.sqrt(dvx * dvx + dvy * dvy);
		if (dv > worstVel) worstVel = dv;
		var cv = Math.sqrt(cpuVx[n] * cpuVx[n] + cpuVy[n] * cpuVy[n]);
		if (cv > scaleVel) scaleVel = cv;
		var dsx = gpu.nodeSpring[n * 2] - cpuEx[n];
		var dsy = gpu.nodeSpring[n * 2 + 1] - cpuEy[n];
		var ds = Math.sqrt(dsx * dsx + dsy * dsy);
		if (ds > worstSpring) worstSpring = ds;
		var cs = Math.sqrt(cpuEx[n] * cpuEx[n] + cpuEy[n] * cpuEy[n]);
		if (cs > scaleSpring) scaleSpring = cs;
	}
	ctx.note('cloth', 'pressure+shrink+bending accumulator: worst |Δ| ' + worstVel.toFixed(4)
		+ ' px/s of ' + scaleVel.toFixed(2) + ' · spring accumulator: worst |Δ| ' + worstSpring.toFixed(4)
		+ ' px/s of ' + scaleSpring.toFixed(2));
	ctx.check('cloth', 'GPU pressure/shrink/bending accumulator matches the CPU pass',
		worstVel <= 0.002 * scaleVel + 1e-3, worstVel.toFixed(4) + ' px/s vs scale ' + scaleVel.toFixed(2));
	ctx.check('cloth', 'GPU spring accumulator matches the CPU edge loop',
		worstSpring <= 0.002 * scaleSpring + 1e-3, worstSpring.toFixed(4) + ' px/s vs scale ' + scaleSpring.toFixed(2));

	var timer = s.tsQuery ? WebGPUHarness.createTimestampTimer(s.device) : null;
	var wall = [];
	for (var it = 0; it < 24; it++) {
		var w0 = performance.now();
		particleStage.clothStep(dt, sim, it >= 12 ? timer : null);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		if (it >= 12) wall.push(performance.now() - w0);
		if (it === 12 && timer) { timer.dispose(); timer = null; }
	}
	ctx.note('timing', 'GPU cloth chain queue wall (warm, 12 submissions): median ' + medianOf(wall).toFixed(3) + ' ms per step');
}

// every suite except visual is compute-only, so the stage canvas legitimately stays black

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.cloth = suiteCloth;
