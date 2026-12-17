// owns: the particle suite — P3a stage, P3b portable substep and the P3 gates.
// edit for: the particle-stage oracles, the migration checks or the gate thresholds.

'use strict';

function nearestEdgeGap(sim, x, y, radius) {
	var best = Infinity;
	for (var e = 0; e < sim.ea.length; e++) {
		if (!sim.ealive[e] || sim.ewall[e]) continue;
		var a = sim.ea[e];
		var b = sim.eb[e];
		var dx = sim.nx[b] - sim.nx[a];
		var dy = sim.ny[b] - sim.ny[a];
		var len2 = dx * dx + dy * dy;
		if (len2 < 1e-9) continue;
		var t = ((x - sim.nx[a]) * dx + (y - sim.ny[a]) * dy) / len2;
		t = t < 0 ? 0 : t > 1 ? 1 : t;
		var gx = x - (sim.nx[a] + dx * t);
		var gy = y - (sim.ny[a] + dy * t);
		var d = Math.sqrt(gx * gx + gy * gy);
		if (d < best) best = d;
	}
	return best - radius;
}
async function suiteParticles(ctx) {
	var s = await ensureDevice(ctx);
	if (!s.device) return;
	var params = Object.assign(SIM.defaultParams(), SIM.riverFlowDefaults());
	params.maxParticles = PARTICLE_NODES;
	var sim = buildRiverParticles(536, 1048, params);
	var nP = sim.particles.length;
	var dt = 1 / 60;
	ctx.note('particles', 'river scene · nodes ' + sim.nx.length + ' · edges ' + sim.ea.length + ' · particles ' + nP);
	ctx.check('particles', 'river scene carries a particle load worth porting', nP >= 300, nP + ' particles');
	if (nP < 8) return;
	var snap = snapshotParticles(sim);

	sim.ux.fill(0);
	sim.uy.fill(0);
	sim.applyRiverParticleForces(sim.ux, sim.uy, false, false);
	var cpuImpulse = { ux: Float32Array.from(sim.ux), uy: Float32Array.from(sim.uy) };

	var cpuTimes = [];
	var cpuState = null;
	for (var t = 0; t < 12; t++) {
		restoreParticles(sim, snap);
		var t0 = performance.now();
		sim.advanceRiverParticles(dt, true, false, dt, false);
		cpuTimes.push(performance.now() - t0);
		if (t === 11) {
			cpuState = {};
			for (var i = 0; i < sim.particles.length; i++) {
				var p = sim.particles[i];
				cpuState[p.born] = { x: p.x, y: p.y, vx: p.vx, vy: p.vy, radius: p.radius };
			}
		}
	}
	restoreParticles(sim, snap);
	var cpuMedian = medianOf(cpuTimes);
	ctx.note('timing', 'CPU particle stage (spacing + advect + film contact, JS): median ' + cpuMedian.toFixed(3)
		+ ' ms over 12 substeps · ' + nP + ' particles');

	var shaderCheck = await WebGPUHarness.compileCheck(s.device, ParticleStage.shaders.stage, 'P3a particle stage');
	ctx.check('particles', 'P3a particle stage WGSL compiles', shaderCheck.ok, shaderCheck.messages.join(' | ') || 'clean');
	if (!shaderCheck.ok) return;
	if (!particleStage) particleStage = ParticleStage.create(s.device);
	var info = particleStage.prepare(sim);
	ctx.note('particles', 'GPU stage grid ' + info.cells + ' cells @ ' + info.cellSize + ' px · caps accepted');

	var timer = s.tsQuery ? WebGPUHarness.createTimestampTimer(s.device) : null;
	s.device.pushErrorScope('validation');
	particleStage.step(dt, sim, timer);
	var stepErr = await s.device.popErrorScope();
	ctx.check('particles', 'GPU stage submits a clean command buffer', !stepErr,
		stepErr ? stepErr.message : 'no validation errors');
	var gpuMs = timer ? await timer.resolveMs() : null;
	if (timer) timer.dispose();
	s.device.pushErrorScope('validation');
	var gpu = await particleStage.read();
	var readErr = await s.device.popErrorScope();
	ctx.check('particles', 'GPU stage readback is a legal copy', !readErr, readErr ? readErr.message : 'clean');

	var finiteGpu = finite(gpu.pos) && finite(gpu.vel) && finite(gpu.acc);
	ctx.check('particles', 'GPU stage output finite', finiteGpu, nP + ' particles · ' + sim.nx.length + ' nodes');

	var worstWall = -Infinity;
	for (var w = 0; w < nP; w++) {
		var q = sim.proj(gpu.pos[w * 2], gpu.pos[w * 2 + 1]);
		if (q > worstWall) worstWall = q;
	}
	ctx.check('particles', 'GPU particles stay inside the wall with radius honoured', worstWall <= 0.5,
		'worst signed distance ' + worstWall.toFixed(3) + ' px (0 = border)');

	var matched = 0, worstPos = 0, sumPos = 0, worstVel = 0;
	for (var c = 0; c < nP; c++) {
		var ref = cpuState[snap[c].born];
		if (!ref) continue;
		matched++;
		var ddx = gpu.pos[c * 2] - ref.x;
		var ddy = gpu.pos[c * 2 + 1] - ref.y;
		var d = Math.sqrt(ddx * ddx + ddy * ddy);
		sumPos += d;
		if (d > worstPos) worstPos = d;
		var dvx = gpu.vel[c * 2] - ref.vx;
		var dvy = gpu.vel[c * 2 + 1] - ref.vy;
		var dv = Math.sqrt(dvx * dvx + dvy * dvy);
		if (dv > worstVel) worstVel = dv;
	}
	ctx.check('particles', 'GPU stage covers the same particles as the CPU stage', matched >= nP * 0.8,
		matched + '/' + nP + ' matched by born id');
	ctx.note('particles', 'CPU vs GPU after one substep from an identical snapshot: median |Δpos| '
		+ (matched ? (sumPos / matched).toFixed(4) : 'n/a') + ' px · max |Δpos| ' + worstPos.toFixed(4)
		+ ' px · max |Δvel| ' + worstVel.toFixed(4) + ' px/s');
	ctx.check('particles', 'GPU and CPU particle stages agree after one substep', worstPos <= 0.75,
		'max |Δpos| ' + worstPos.toFixed(4) + ' px <= 0.75 px');

	var cpuGap = Infinity, gpuGap = Infinity;
	for (var k = 0; k < nP; k++) {
		var refK = cpuState[snap[k].born];
		if (refK) {
			var gc = nearestEdgeGap(sim, refK.x, refK.y, refK.radius);
			if (gc < cpuGap) cpuGap = gc;
		}
		var gg = nearestEdgeGap(sim, gpu.pos[k * 2], gpu.pos[k * 2 + 1], snap[k].radius);
		if (gg < gpuGap) gpuGap = gg;
	}
	ctx.check('particles', 'GPU film contact keeps particles off the film like the CPU pass',
		gpuGap > -0.35 && Math.abs(gpuGap - cpuGap) <= 0.35,
		'min edge clearance CPU ' + cpuGap.toFixed(3) + ' px · GPU ' + gpuGap.toFixed(3) + ' px');

	var gpuParticles = [];
	for (var gp = 0; gp < nP; gp++) {
		gpuParticles.push({
			x: gpu.pos[gp * 2], y: gpu.pos[gp * 2 + 1], vx: gpu.vel[gp * 2], vy: gpu.vel[gp * 2 + 1],
			radius: snap[gp].radius, born: snap[gp].born, face: snap[gp].face, bend: 0,
			bankX: 0, bankY: 0, bankW: 0, sediment: 0,
		});
	}
	sim.particles = gpuParticles;
	sim.ux.fill(0);
	sim.uy.fill(0);
	sim.applyRiverParticleForces(sim.ux, sim.uy, false, false);
	var fairUx = Float32Array.from(sim.ux), fairUy = Float32Array.from(sim.uy);
	sim.particles = snap.map(function (o) { return Object.assign({}, o); });
	var snapNet = 0, fairNet = 0;
	for (var nn = 0; nn < sim.nx.length; nn++) {
		snapNet += Math.hypot(cpuImpulse.ux[nn], cpuImpulse.uy[nn]);
		fairNet += Math.hypot(fairUx[nn], fairUy[nn]);
	}
	ctx.note('particles', 'impulse input drift from one substep of particle motion: Σ|impulse| '
		+ snapNet.toFixed(1) + ' px/s on the snapshot vs ' + fairNet.toFixed(1) + ' px/s on the GPU state');
	var cpuNet = 0, gpuNet = 0, worstNode = 0, scale = 0;
	for (var n = 0; n < sim.nx.length; n++) {
		var cx = fairUx[n], cy = fairUy[n];
		var gx = gpu.acc[n * 2], gy = gpu.acc[n * 2 + 1];
		var cm = Math.sqrt(cx * cx + cy * cy);
		if (cm > scale) scale = cm;
		cpuNet += cm;
		gpuNet += Math.sqrt(gx * gx + gy * gy);
		var nd = Math.sqrt((gx - cx) * (gx - cx) + (gy - cy) * (gy - cy));
		if (nd > worstNode) worstNode = nd;
	}
	var netRel = cpuNet > 0 ? Math.abs(gpuNet - cpuNet) / cpuNet : 0;
	ctx.note('particles', 'film load: CPU Σ|impulse| ' + cpuNet.toFixed(1) + ' · GPU ' + gpuNet.toFixed(1)
		+ ' (relative ' + (netRel * 100).toFixed(2) + '%) · max per-node |Δ| ' + worstNode.toFixed(3)
		+ ' of ' + scale.toFixed(1));
	ctx.check('particles', 'GPU node push reproduces applyRiverParticleForces', netRel <= 0.02 && worstNode <= scale * 0.02,
		'net relative Δ ' + (netRel * 100).toFixed(2) + '% · worst node ' + worstNode.toFixed(3));

	var steps = 120;
	var queueTimes = [];
	for (var r = 0; r < steps; r++) {
		var q0 = performance.now();
		particleStage.step(dt, sim);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		queueTimes.push(performance.now() - q0);
	}
	// the first submission of a pipeline pays lazy shader compilation and allocation, so warm
	// up and then time separate submissions; one timestamp cannot span submissions
	var WARM = 10, TIMED = 12;
	var wallTimed = [];
	for (var wm = 0; wm < WARM; wm++) {
		var w0 = performance.now();
		particleStage.step(dt, sim);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		wallTimed.push(performance.now() - w0);
	}
	var gpuTimed = [];
	for (var tm = 0; tm < TIMED; tm++) {
		var tmr = s.tsQuery ? WebGPUHarness.createTimestampTimer(s.device) : null;
		var w1 = performance.now();
		particleStage.step(dt, sim, tmr);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		wallTimed.push(performance.now() - w1);
		if (tmr) {
			var ms = await tmr.resolveMs();
			tmr.dispose();
			if (ms !== null) gpuTimed.push(ms);
		}
	}
	var after = await particleStage.read();
	var finiteAfter = finite(after.pos) && finite(after.vel);
	var insideAfter = true;
	for (var a = 0; a < nP; a++) {
		if (sim.proj(after.pos[a * 2], after.pos[a * 2 + 1]) > 0.5) insideAfter = false;
	}
	ctx.check('particles', 'GPU stage runs ' + steps + ' substeps without a mid-loop readback', finiteAfter && insideAfter,
		'finite ' + finiteAfter + ' · inside wall ' + insideAfter);
	ctx.note('timing', 'GPU stage queue wall (submit → onSubmittedWorkDone, warm, ' + wallTimed.length
		+ ' substeps): median ' + medianOf(wallTimed).toFixed(3) + ' ms per substep');
	if (gpuTimed.length) {
		ctx.note('timing', 'GPU exec, whole substep in one pass (grid count+scan+scatter, advance, spacing, '
			+ 'film-contact×3, node push): median ' + medianOf(gpuTimed).toFixed(4) + ' ms over '
			+ gpuTimed.length + ' timed warm submissions · min ' + Math.min.apply(null, gpuTimed).toFixed(4) + ' ms');
	} else {
		ctx.note('timing', 'GPU exec timestamps unavailable or quantized away — only queue wall is reported');
	}
	ctx.note('timing', 'CPU particle stage for the same substep (JS, ' + nP + ' particles): median ' + cpuMedian.toFixed(3) + ' ms');
	var stages = ['grid', 'advance', 'spacing', 'film', 'push'];
	var stageSamples = {};
	for (var si = 0; si < stages.length; si++) stageSamples[stages[si]] = [];
	for (var rep = 0; rep < 3; rep++) {
		var repTimers = {};
		if (s.tsQuery) {
			for (var st = 0; st < stages.length; st++) repTimers[stages[st]] = WebGPUHarness.createTimestampTimer(s.device);
		}
		particleStage.profile(dt, sim, repTimers);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		for (var sr = 0; sr < stages.length; sr++) {
			var rt = repTimers[stages[sr]];
			if (!rt) continue;
			var rms = await rt.resolveMs();
			rt.dispose();
			if (rms !== null) stageSamples[stages[sr]].push(rms);
		}
	}
	var split = [];
	for (var sp = 0; sp < stages.length; sp++) {
		var list = stageSamples[stages[sp]];
		if (list.length) split.push(stages[sp] + ' ' + medianOf(list).toFixed(4) + ' ms');
	}
	if (split.length) {
		ctx.note('timing', 'GPU per-stage profile (one pass per stage, so pass overhead is counted twice; '
			+ 'a split view for tuning, not the substep cost): ' + split.join(' · '));
	}
	await checkPortableSubstep(ctx, s, sim, dt, snap);
	var software = String(Env.gpu(s.adapter, s.fallback)).indexOf('software') === 0;
	var timedMedian = gpuTimed.length ? medianOf(gpuTimed) : medianOf(wallTimed);
	ctx.check('particles', 'P3a gate: GPU particle stage beats the CPU stage on this adapter',
		software ? true : timedMedian <= cpuMedian,
		software ? 'software adapter — relative-only, gate not verdict-able here'
			: timedMedian.toFixed(3) + ' ms vs CPU ' + cpuMedian.toFixed(3) + ' ms (phase gate, not a general benchmark)');
}

/* ---------------- P3b: the portable substep end to end on the particle scene ---------------- */
async function checkPortableSubstep(ctx, s, sim, dt, snap) {
	// the earlier loops left the GPU state ~150 substeps ahead, so the stage is re-uploaded
	// first; the reference is the single substep that runs from exactly that state, with the
	// CPU-only topology upkeep switched off
	restoreParticles(sim, snap);
	particleStage.prepare(sim);
	var origCollide = sim.collide;
	var origRemesh = sim.remesh;
	sim.collide = function () {};
	sim.remesh = function () {};
	var nBefore = sim.nx.length;
	sim.substep(dt, true, dt);
	var nAfter = sim.nx.length;
	var refVx = Float64Array.from(sim.vx), refVy = Float64Array.from(sim.vy);
	var refEx = Float64Array.from(sim.ex), refEy = Float64Array.from(sim.ey);
	var cpuX = Float64Array.from(sim.nx), cpuY = Float64Array.from(sim.ny);
	var cpuAlive = Uint8Array.from(sim.nalive);

	s.device.pushErrorScope('validation');
	particleStage.fullStep(dt, sim);
	var err = await s.device.popErrorScope();
	ctx.check('particles', 'P3b full substep submits a clean command buffer', !err,
		err ? err.message : 'no validation errors');
	var gpu = await particleStage.read();
	var nGpu = gpu.nodePos.length / 2;
	ctx.check('particles', 'P3b full substep output finite', finite(gpu.nodePos) && finite(gpu.nodeVel),
		nGpu + ' nodes · ' + (gpu.pos.length / 2) + ' particles');

	var znMax = Math.min(refVx.length, nGpu);
	var wv = 0, sv = 0, ws = 0, ss = 0;
	for (var zn = 0; zn < znMax; zn++) {
		var dvx = gpu.nodeVel[zn * 2] - refVx[zn], dvy = gpu.nodeVel[zn * 2 + 1] - refVy[zn];
		wv = Math.max(wv, Math.sqrt(dvx * dvx + dvy * dvy));
		sv = Math.max(sv, Math.sqrt(refVx[zn] * refVx[zn] + refVy[zn] * refVy[zn]));
		var dsx = gpu.nodeSpring[zn * 2] - refEx[zn], dsy = gpu.nodeSpring[zn * 2 + 1] - refEy[zn];
		ws = Math.max(ws, Math.sqrt(dsx * dsx + dsy * dsy));
		ss = Math.max(ss, Math.sqrt(refEx[zn] * refEx[zn] + refEy[zn] * refEy[zn]));
	}
	ctx.note('particles', 'P3b river force phase: velocity worst |Δ| ' + wv.toFixed(4)
		+ ' of ' + sv.toFixed(2) + ' · spring worst |Δ| ' + ws.toFixed(4) + ' of ' + ss.toFixed(2));
	ctx.check('particles', 'P3b river force phase matches the CPU accumulators',
		wv <= 0.002 * sv + 1e-3 && ws <= 0.002 * ss + 1e-3,
		'velocity ' + wv.toFixed(4) + ' of ' + sv.toFixed(2) + ' · spring ' + ws.toFixed(4) + ' of ' + ss.toFixed(2));

	var worst = 0, sum = 0, count = 0, far = 0;
	for (var i = 0; i < cpuX.length; i++) {
		if (!cpuAlive[i]) continue;
		var best = Infinity;
		for (var j = 0; j < nGpu; j++) {
			var dx = gpu.nodePos[j * 2] - cpuX[i];
			var dy = gpu.nodePos[j * 2 + 1] - cpuY[i];
			var d2 = dx * dx + dy * dy;
			if (d2 < best) best = d2;
		}
		best = Math.sqrt(best);
		if (!isFinite(best)) continue;
		count++;
		sum += best;
		if (best > worst) worst = best;
		if (best > 0.5) far++;
	}
	ctx.note('particles', 'P3b node count across the CPU substep: ' + nBefore + ' → ' + nAfter
		+ ' (pops and splits inside the particle advance are not part of the GPU path yet)');
	ctx.note('particles', 'P3b node positions after one substep: worst nearest ' + worst.toFixed(4)
		+ ' px · mean ' + (sum / Math.max(1, count)).toFixed(4) + ' px · ' + far + ' of ' + count + ' beyond 0.5 px');
	// a node sitting on the hard separation radius flips sides when the particle itself is
	// 0.1 px off, so the tolerance allows a few single-contact outliers, not a drift
	ctx.check('particles', 'P3b node positions match the CPU substep minus topology upkeep',
		worst <= 1 && far <= Math.max(2, count * 0.01),
		'mean ' + (sum / Math.max(1, count)).toFixed(4) + ' px · worst ' + worst.toFixed(4)
		+ ' px · ' + far + '/' + count + ' beyond 0.5 px');

	// timing: medians on both sides; the CPU side runs the same substep with collide/remesh
	// both off and on, which prices the upkeep the GPU does not cover
	var noTopoSamples = [];
	for (var nt = 0; nt < 12; nt++) {
		restoreParticles(sim, snap);
		var tn = performance.now();
		sim.substep(dt, true, dt);
		noTopoSamples.push(performance.now() - tn);
	}
	sim.collide = origCollide;
	sim.remesh = origRemesh;
	var topoSamples = [];
	for (var tt = 0; tt < 12; tt++) {
		restoreParticles(sim, snap);
		var t1 = performance.now();
		sim.substep(dt, true, dt);
		topoSamples.push(performance.now() - t1);
	}
	var noTopoMs = medianOf(noTopoSamples);
	var topoMs = medianOf(topoSamples);
	ctx.note('timing', 'CPU substep medians over 12: ' + noTopoMs.toFixed(2) + ' ms without collide/remesh, '
		+ topoMs.toFixed(2) + ' ms with them (upkeep ' + (topoMs - noTopoMs).toFixed(2)
		+ ' ms, which the GPU path does not cover)');

	var gpuSamples = [];
	for (var gt = 0; gt < 22; gt++) {
		var gtimer = gt >= 10 && s.tsQuery ? WebGPUHarness.createTimestampTimer(s.device) : null;
		particleStage.fullStep(dt, sim, gtimer);
		if (s.device.queue && typeof s.device.queue.onSubmittedWorkDone === 'function') await s.device.queue.onSubmittedWorkDone();
		if (gtimer) {
			var gms = await gtimer.resolveMs();
			gtimer.dispose();
			if (gms !== null) gpuSamples.push(gms);
		}
	}
	var gpuMedian = gpuSamples.length ? medianOf(gpuSamples) : null;
	var softAdapter = String(Env.gpu(s.adapter, s.fallback)).indexOf('software') === 0;
	ctx.note('timing', 'P3b medians: GPU exec of the portable substep '
		+ (gpuMedian === null ? 'n/a (no timestamps)' : gpuMedian.toFixed(3) + ' ms')
		+ ' · CPU substep ' + noTopoMs.toFixed(2) + ' ms with collide/remesh disabled');
	ctx.check('particles', 'P3b gate: the portable substep beats the CPU substep it replaces',
		softAdapter || (gpuMedian !== null && gpuMedian <= noTopoMs),
		softAdapter ? 'software adapter — relative-only, gate not verdict-able here'
			: (gpuMedian === null ? 'no timestamp support' : gpuMedian.toFixed(3) + ' ms vs CPU ' + noTopoMs.toFixed(2)
				+ ' ms, excluding the CPU-only collide/remesh pass (phase gate, not a general benchmark)'));
}

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.particles = suiteParticles;
