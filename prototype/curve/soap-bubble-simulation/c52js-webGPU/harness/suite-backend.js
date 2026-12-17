// owns: the backend suite — P3c 300-frame cpu vs gpu invariant comparison.
// edit for: the long-run invariants, the frame count or the phase medians.

'use strict';

function backendInvariants(sim) {
	var gas = 0, i;
	for (i = 0; i < sim.fgas.length; i++) if (sim.falive[i]) gas += sim.fgas[i];
	var worstNode = -Infinity, worstPart = -Infinity;
	for (i = 0; i < sim.nx.length; i++) {
		if (!sim.nalive[i]) continue;
		var d = sim.proj(sim.nx[i], sim.ny[i]);
		if (d > worstNode) worstNode = d;
	}
	for (i = 0; i < sim.particles.length; i++) {
		var p = sim.particles[i];
		var dp = sim.proj(p.x, p.y) - p.radius;
		if (dp > worstPart) worstPart = dp;
	}
	var cells = 0, points = 0;
	for (i = 0; i < sim.falive.length; i++) if (sim.falive[i]) cells++;
	for (i = 0; i < sim.nalive.length; i++) if (sim.nalive[i]) points++;
	return {
		gas: gas, cells: cells, points: points, edges: sim.ea.length, particles: sim.particles.length,
		worstNode: worstNode, worstParticle: worstPart,
		finite: finite(sim.nx) && finite(sim.ny) && finite(sim.fgas) && finite(sim.farea) && finite(sim.fP),
	};
}
async function suiteBackend(ctx) {
	var s = await ensureDevice(ctx);
	if (!s.device) return;
	var params = Object.assign(SIM.defaultParams(), SIM.riverFlowDefaults());
	params.maxParticles = PARTICLE_NODES;
	var FRAMES = 300;
	var dt = 1 / 60;
	var makeSim = function () { return buildRiverParticles(536, 1048, params); };

	var cpuSim = makeSim();
	var cpuInv0 = backendInvariants(cpuSim);
	var cpuTimes = [];
	for (var f = 0; f < FRAMES; f++) {
		scriptSim(cpuSim, f);
		var t0 = performance.now();
		cpuSim.frame(dt);
		cpuTimes.push(performance.now() - t0);
	}
	var cpuInv = backendInvariants(cpuSim);

	var gpuSim = makeSim();
	if (!particleStage) particleStage = ParticleStage.create(s.device);
	particleStage.prepare(gpuSim);
	var gpuTimes = [];
	var phases = { upload: [], submit: [], readback: [], upkeep: [] };
	s.device.pushErrorScope('validation');
	for (var g = 0; g < FRAMES; g++) {
		scriptSim(gpuSim, g);
		var t1 = performance.now();
		await particleStage.runFrame(gpuSim, dt);
		gpuTimes.push(performance.now() - t1);
		var pf = particleStage.frameProfile();
		phases.upload.push(pf.upload);
		phases.submit.push(pf.submit);
		phases.readback.push(pf.readback);
		phases.upkeep.push(pf.upkeep);
	}
	var frameErr = await s.device.popErrorScope();
	var gpuInv = backendInvariants(gpuSim);

	ctx.note('backend', 'after ' + FRAMES + ' frames · cpu: ' + cpuInv.points + ' nodes · '
		+ cpuInv.cells + ' cells · ' + cpuInv.particles + ' particles · Σgas ' + cpuInv.gas.toFixed(2));
	ctx.note('backend', 'after ' + FRAMES + ' frames · gpu: ' + gpuInv.points + ' nodes · '
		+ gpuInv.cells + ' cells · ' + gpuInv.particles + ' particles · Σgas ' + gpuInv.gas.toFixed(2));
	ctx.check('backend', 'gpu backend submits ' + FRAMES + ' frames without a validation error', !frameErr,
		frameErr ? frameErr.message : 'one readback per frame, CPU upkeep in between');
	ctx.check('backend', 'both backends keep a finite state', cpuInv.finite && gpuInv.finite,
		'cpu ' + cpuInv.finite + ' · gpu ' + gpuInv.finite);
	ctx.check('backend', 'both backends keep their film inside the wall',
		cpuInv.worstNode <= 0.5 && gpuInv.worstNode <= 0.5 && cpuInv.worstParticle <= 0.5 && gpuInv.worstParticle <= 0.5,
		'cpu node ' + cpuInv.worstNode.toFixed(3) + ' / particle ' + cpuInv.worstParticle.toFixed(3)
		+ ' · gpu node ' + gpuInv.worstNode.toFixed(3) + ' / particle ' + gpuInv.worstParticle.toFixed(3));
	// 300 frames of this system is chaotic, so the comparison is invariants per run, not
	// matching counts: the gas ledger closes, the state stays bounded, the film survives
	var gasCpu = Math.abs(cpuInv.gas - cpuInv0.gas) / Math.max(1e-6, Math.abs(cpuInv0.gas));
	var gasGpu = Math.abs(gpuInv.gas - cpuInv0.gas) / Math.max(1e-6, Math.abs(cpuInv0.gas));
	ctx.check('backend', 'the gas ledger closes on both backends', gasCpu <= 1e-6 && gasGpu <= 1e-6,
		'cpu relative Δ ' + gasCpu.toExponential(2) + ' · gpu ' + gasGpu.toExponential(2));
	var bounded = function (inv) {
		return inv.particles <= PARTICLE_NODES && inv.cells >= 1 && inv.points > 0 && inv.edges >= inv.points;
	};
	ctx.check('backend', 'both backends keep a bounded, non-empty state', bounded(cpuInv) && bounded(gpuInv),
		'cpu ' + cpuInv.points + ' nodes / ' + cpuInv.cells + ' cells / ' + cpuInv.particles + ' particles · gpu '
		+ gpuInv.points + ' / ' + gpuInv.cells + ' / ' + gpuInv.particles);
	ctx.note('timing', 'backend frame medians: cpu ' + medianOf(cpuTimes).toFixed(2)
		+ ' ms · gpu ' + medianOf(gpuTimes).toFixed(2) + ' ms including the per-frame readback, the CPU '
		+ 'collide/remesh pass and the state re-upload (queue-waiting, so not a GPU-time number)');
	ctx.note('timing', 'gpu frame phases (medians): upload ' + medianOf(phases.upload).toFixed(2)
		+ ' ms · submit ' + medianOf(phases.submit).toFixed(2) + ' ms · readback wait + copy '
		+ medianOf(phases.readback).toFixed(2) + ' ms (includes the queue wait for that frame, not GPU-only time)'
		+ ' · CPU upkeep ' + medianOf(phases.upkeep).toFixed(2) + ' ms');
	ctx.note('backend', 'chaotic divergence over ' + FRAMES + ' frames, reported not judged: cells '
		+ cpuInv.cells + ' vs ' + gpuInv.cells + ' · points ' + cpuInv.points + ' vs ' + gpuInv.points
		+ ' · particles ' + cpuInv.particles + ' vs ' + gpuInv.particles);
}

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.backend = suiteBackend;
