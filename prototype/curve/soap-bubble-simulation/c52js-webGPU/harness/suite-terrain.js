// owns: the terrain suite — heightmap compute, the carve/deposit oracle and the presentation checks.
// edit for: the terrain oracles, the HTEX timing repeat count or the height ramp checks.

'use strict';

var TIMESTAMP_DRAW_REPEATS = 128;
function makeHtexRenderer(device, format, W, H) {
	var mod = device.createShaderModule({ code: WEBGPU.WGSL_HTEX });
	var pipeline = device.createRenderPipeline({
		layout: 'auto',
		vertex: { module: mod, entryPoint: 'vth', buffers: [WEBGPU.TEX_LAYOUT] },
		fragment: { module: mod, entryPoint: 'fth', targets: [{ format: format }] },
		primitive: { topology: 'triangle-list', cullMode: 'none' },
	});
	var ubuf = device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
	var usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
	var hTex = device.createBuffer({ size: W * H * 4, usage: usage, label: 'smoke-terrain-heights' });
	var h0Tex = device.createBuffer({ size: W * H * 4, usage: usage, label: 'smoke-terrain-baseline' });
	var vbuf = device.createBuffer({ size: 6 * 20, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
	var verts = new ArrayBuffer(6 * 20), fv = new Float32Array(verts), uv = new Uint8Array(verts);
	var quad = [[0, 0, 0, 0], [W, 0, 1, 0], [W, H, 1, 1], [0, 0, 0, 0], [W, H, 1, 1], [0, H, 0, 1]];
	for (var i = 0; i < 6; i++) {
		fv[i * 5] = quad[i][0]; fv[i * 5 + 1] = quad[i][1]; fv[i * 5 + 2] = quad[i][2]; fv[i * 5 + 3] = quad[i][3];
		uv[i * 20 + 16] = 255; uv[i * 20 + 17] = 255; uv[i * 20 + 18] = 255; uv[i * 20 + 19] = 255;
	}
	device.queue.writeBuffer(vbuf, 0, verts);
	return {
		render: function (target, heights, baseline, mode, tilt, ero, timer, drawRepeats, resident) {
			if (!resident) {
				device.queue.writeBuffer(hTex, 0, heights);
				device.queue.writeBuffer(h0Tex, 0, baseline);
			}
			var heightBuffer = resident ? resident.buffer : hTex;
			var baselineBuffer = resident ? (resident.baseline || resident.buffer) : h0Tex;
			var u = new Float32Array(24);
			u[0] = 1; u[3] = W; u[4] = H; u[16] = mode; u[17] = W; u[18] = H; u[19] = tilt; u[20] = ero;
			device.queue.writeBuffer(ubuf, 0, u);
			var bg = device.createBindGroup({
				layout: pipeline.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: ubuf } },
					{ binding: 1, resource: { buffer: heightBuffer } },
					{ binding: 2, resource: { buffer: baselineBuffer } },
				],
			});
			var desc = { colorAttachments: [{ view: target.view, clearValue: { r: 0, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' }] };
			if (timer) desc.timestampWrites = timer.writes;
			var enc = device.createCommandEncoder();
			var pass = enc.beginRenderPass(desc);
			pass.setPipeline(pipeline); pass.setBindGroup(0, bg); pass.setVertexBuffer(0, vbuf);
			var repeats = Math.max(1, Math.floor(drawRepeats || 1));
			for (var draw = 0; draw < repeats; draw++) pass.draw(6);
			pass.end();
			device.queue.submit([enc.finish()]);
		},
		dispose: function () { hTex.destroy(); h0Tex.destroy(); ubuf.destroy(); vbuf.destroy(); },
	};
}
function pxAt(rgba, W, x, y) { var o = (y * W + x) * 4; return [rgba[o], rgba[o + 1], rgba[o + 2]]; }
function nearPx(got, want, tol) { return Math.abs(got[0] - want[0]) <= tol && Math.abs(got[1] - want[1]) <= tol && Math.abs(got[2] - want[2]) <= tol; }

async function suiteTerrain(ctx) {
	var s = await ensureDevice(ctx);
	var W = MAP.NX, H = MAP.NY;
	var target = WebGPUHarness.createOffscreenTarget(s.device, 'rgba8unorm', W, H);
	var hr = makeHtexRenderer(s.device, 'rgba8unorm', W, H);
	var timer = null;
	try { timer = WebGPUHarness.createTimestampTimer(s.device); } catch (err) { ctx.note('timing', 'timestamp timer setup failed: ' + err.message); }
	try {
		var n = W * H;
		var flat0 = new Float32Array(n), flatTop = new Float32Array(n).fill(0.15), mid = new Float32Array(n).fill(0.05);
		// known-field oracles (ramps ported from render.js TERRAIN_RAMP/DELTA_RAMP into WGSL_HTEX)
		var t0 = performance.now();
		hr.render(target, flat0, flat0, 0, 0, 0, timer, TIMESTAMP_DRAW_REPEATS);
		var submitMs = performance.now() - t0;
		var w0 = performance.now();
		await s.device.queue.onSubmittedWorkDone();
		var queueMs = performance.now() - w0;
		var gpuMs = null;
		var gpuStatus = 'timestamp-query unavailable on this device';
		if (timer) {
			try {
				gpuMs = await timer.resolveMs();
				gpuStatus = gpuMs === null ? 'timestamp interval rounded to zero (below effective resolution)' : '';
			} catch (err) {
				gpuStatus = 'timestamp-query resolve failed: ' + err.message;
				ctx.note('timing', gpuStatus);
			}
		}
		var r0 = performance.now();
		var img = await target.readPixels();
		var readMs = performance.now() - r0;
		ctx.note('timing', 'HTEX timing workload: ' + TIMESTAMP_DRAW_REPEATS + ' full-screen production-shader draws in one pass');
		ctx.note('timing', 'HTEX render CPU submit (JS+writeTexture+encode ' + TIMESTAMP_DRAW_REPEATS + ' draws+submit, excl. GPU exec): ' + submitMs.toFixed(3) + ' ms');
		ctx.note('timing', 'HTEX queue completion wait (onSubmittedWorkDone; queue+driver+exec, not GPU exec alone): ' + queueMs.toFixed(3) + ' ms');
		ctx.note('timing', gpuMs !== null
			? ('HTEX GPU execution (' + TIMESTAMP_DRAW_REPEATS + ' draws, timestamp-query): ' + gpuMs.toFixed(6)
				+ ' ms total · ' + (gpuMs / TIMESTAMP_DRAW_REPEATS).toFixed(6) + ' ms/draw')
			: 'HTEX GPU execution: ' + gpuStatus);
		ctx.note('timing', 'HTEX readback (copy+queue wait+map): ' + readMs.toFixed(3) + ' ms');

		// P2 prototype: generate the seeded heightfield, global extrema, and normalized
		// heights on the GPU, then read back only for comparison with the current CPU sim.
		// Default to the planned 1024² target; allow smaller/larger manual probes via
		// ?heightmapSize=N (clamped to keep one-dimensional dispatch within device limits).
		var computeSize = Math.max(1, Math.min(2047, Math.floor(Number(q && q.get('heightmapSize')) || 1024)));
		var computeCount = computeSize * computeSize;
		var cpuMap = {
			nx: computeSize, ny: computeSize, depth: 0,
			heights: new Float32Array(computeCount),
			reserve: new Float32Array(computeCount),
		};
		var cpuGenStart = performance.now();
		MAP.generate(cpuMap, 23, 0.15);
		var cpuGenMs = performance.now() - cpuGenStart;
		var computeTimer = null;
		try { computeTimer = WebGPUHarness.createTimestampTimer(s.device); } catch (err) { ctx.note('timing', 'heightmap timestamp timer setup failed: ' + err.message); }
		var computeStart = performance.now();
		var gpuResult = null;
		var gpuHeights = null;
		var computeGpuMs = null;
		var computeGpuStatus = computeTimer ? 'below effective resolution' : 'timestamp-query unavailable';
		var computeErr = null;
		try {
			gpuResult = await HeightmapCompute.generate(s.device, computeSize, computeSize, 23, 0.15, {
				retainGpuBuffer: true,
				gradients: MAP.GRADIENTS,
				octaves: MAP.NOISE_OCTAVES,
				baseScale: MAP.NOISE_SCALE,
				lacunarity: MAP.NOISE_LACUNARITY,
				gain: MAP.NOISE_GAIN,
				timestampWrites: computeTimer ? computeTimer.writes : null,
			});
			gpuHeights = gpuResult.heights;
			if (computeTimer) {
				computeGpuMs = await computeTimer.resolveMs();
				computeGpuStatus = computeGpuMs === null ? 'below effective resolution' : '';
			}
		} catch (err) {
			computeErr = err;
			computeGpuStatus = 'compute or timestamp resolve failed: ' + err.message;
		} finally {
			if (computeTimer) computeTimer.dispose();
		}
		var computeWallMs = performance.now() - computeStart;
		ctx.note('timing', 'heightmap scale benchmark: ' + computeSize + '×' + computeSize + ' · ' + computeCount + ' cells');
		ctx.note('timing', 'heightmap generation CPU MAP.generate: ' + cpuGenMs.toFixed(3) + ' ms');
		ctx.note('timing', 'heightmap GPU compute + readback wall (includes queue wait + map): ' + computeWallMs.toFixed(3) + ' ms');
		ctx.note('timing', computeGpuMs !== null
			? ('heightmap GPU compute (generation + extrema reduction + normalize): ' + computeGpuMs.toFixed(6) + ' ms')
			: 'heightmap GPU compute timestamp: ' + computeGpuStatus);
		if (computeErr) {
			ctx.check('terrain', 'GPU heightmap compute pipeline runs', false, computeErr.message);
		} else {
			ctx.check('terrain', 'GPU heightmap output remains resident', !!gpuResult.buffer && gpuResult.nx === computeSize && gpuResult.ny === computeSize,
				gpuResult.buffer ? (gpuResult.buffer.size + ' bytes · ' + gpuResult.nx + '×' + gpuResult.ny) : 'missing output buffer');
			var maxHeightDiff = 0, gpuFinite = true;
			for (var hi = 0; hi < gpuHeights.length; hi++) {
				if (!Number.isFinite(gpuHeights[hi])) gpuFinite = false;
				var heightDiff = Math.abs(gpuHeights[hi] - cpuMap.heights[hi]);
				if (heightDiff > maxHeightDiff) maxHeightDiff = heightDiff;
			}
			ctx.check('terrain', 'GPU heightmap compute finite', gpuFinite, 'cells ' + gpuHeights.length);
			ctx.check('terrain', 'GPU seeded heightmap agrees with CPU reference', maxHeightDiff <= 0.002,
				'max abs height delta ' + maxHeightDiff.toExponential(3) + ' · tolerance 2.000e-3');

			// Exercise the production HTEX shader with the compute buffer bound directly,
			// without copying that heightfield into the renderer's CPU-upload buffers.
			var scaleTarget = null, scaleRenderer = null;
			try {
				scaleTarget = WebGPUHarness.createOffscreenTarget(s.device, 'rgba8unorm', computeSize, computeSize);
				scaleRenderer = makeHtexRenderer(s.device, 'rgba8unorm', computeSize, computeSize);
				scaleRenderer.render(scaleTarget, cpuMap.heights, cpuMap.heights, 0, 0, 0, null, 1);
				await s.device.queue.onSubmittedWorkDone();
				var cpuTerrainImage = await scaleTarget.readPixels();
				scaleRenderer.render(scaleTarget, null, null, 0, 0, 0, null, 1, { buffer: gpuResult.buffer });
				await s.device.queue.onSubmittedWorkDone();
				var gpuTerrainImage = await scaleTarget.readPixels();
				var residentDiff = BrowserTest.diffPixels(cpuTerrainImage.rgba, gpuTerrainImage.rgba);
				// CPU/GPU f32 normalization differs by at most one ULP; allow only a tiny
				// number of 8-bit ramp-boundary pixels to round to adjacent color values.
				var pixelTolerance = Math.max(32, Math.ceil(residentDiff.pixels * 0.0001));
				var residentMatches = residentDiff.diffPx <= pixelTolerance && residentDiff.maxAbs <= 1;
				ctx.check('terrain', 'production HTEX consumes GPU-resident height buffer', residentMatches,
					'diffPx ' + residentDiff.diffPx + '/' + residentDiff.pixels + ' (≤' + pixelTolerance + ') · max channel Δ ' + residentDiff.maxAbs);

				// End-to-end P2 transaction: one GPU submission batches 32 ordered
				// carve/deposit edits; compare final terrain + per-edit ledger to CPU oracle.
				var cpuBrushMap = {
					nx: computeSize, ny: computeSize, depth: 0,
					heights: new Float32Array(cpuMap.heights), reserve: new Float32Array(computeCount),
				};
				var cpuBrushLedger = EROSION.create(computeSize, computeSize);
				var brushCases = [];
				for (var bi = 0; bi < 32; bi++) {
					brushCases.push({
						cx: computeSize * (0.42 + 0.16 * ((bi * 7) % 32) / 31),
						cy: computeSize * (0.43 + 0.14 * ((bi * 11) % 32) / 31),
						signedAmount: bi % 2 ? 0.0028 : -0.0035,
						minHeight: 0.01, maxHeight: 0.45, radius: EROSION.BRUSH_RADIUS,
					});
				}
			var cpuDeltas = new Float64Array(brushCases.length);
		var cpuBatchStart = performance.now();
		for (var bi = 0; bi < brushCases.length; bi++) {
			var brush = brushCases[bi];
			cpuDeltas[bi] = EROSION.applyBrush(cpuBrushLedger, cpuBrushMap, brush.cx, brush.cy,
				brush.signedAmount, brush.minHeight, brush.maxHeight, brush.radius);
		}
		var cpuBatchMs = performance.now() - cpuBatchStart;
		var smoothEr = EROSION.create(computeSize, computeSize);
		var smoothSim = {
			cx: 0, cy: 0, hx: 1, hy: 1,
			nx: new Float32Array([-0.18, -0.18, 0.18, 0.18]),
			ny: new Float32Array([-2, 2, -2, 2]),
			ea: new Uint32Array([0, 2]), eb: new Uint32Array([1, 3]),
			eL: new Int32Array([0, 0]), eR: new Int32Array([-1, -1]),
			ealive: new Uint8Array([1, 1]), friver: new Uint8Array([1]),
			map: cpuBrushMap,
			params: { bedSmooth: 0.08, bankSlump: 0.04 },
		};
		EROSION.updateWetMask(smoothEr, smoothSim);
		var smoothWetCells = 0;
		for (var sm = 0; sm < computeCount; sm++) smoothWetCells += smoothEr.wetMask[sm] ? 1 : 0;
		var smoothing = { wetMask: smoothEr.wetMask, kWet: 0.08, kSlump: 0.04, talusSlope: EROSION.TALUS_SLOPE };
		var gpuBatchStart = performance.now();
		var gpuBrushBatch = null, gpuBatchError = null;
		try {
			gpuBrushBatch = await ErosionCompute.applyBrushBatch(s.device, gpuResult.buffer, computeSize, computeSize, brushCases, smoothing);
		} catch (batchErr) {
			gpuBatchError = batchErr;
		}
		var gpuBatchWallMs = performance.now() - gpuBatchStart;
		var cpuSmoothStart = performance.now();
		EROSION.smoothRiverBed(cpuBrushLedger, smoothSim, 1, EROSION.TALUS_SLOPE);
		var cpuSmoothMs = performance.now() - cpuSmoothStart;
		var smoothMovedCells = 0;
		for (var sm = 0; sm < computeCount; sm++) smoothMovedCells += cpuBrushLedger.delta[sm] !== 0 ? 1 : 0;
		ctx.note('timing', 'GPU terrain transaction observation (load-dependent, includes readback; not a CPU/GPU comparison): '
			+ brushCases.length + ' ordered carve/deposit edits + wet-bed smoothing/slumping, one submit: '
			+ gpuBatchWallMs.toFixed(3) + ' ms · CPU oracle measured separately: ' + (cpuBatchMs + cpuSmoothMs).toFixed(3) + ' ms');
		if (gpuBatchError) {
			ctx.check('terrain', 'GPU 32-edit carve/deposit batch matches CPU terrain + ledger', false, gpuBatchError.message);
		} else {
			var brushMaxDiff = 0, brushFinite = true, ledgerMaxDiff = 0, cpuLedgerTotal = 0, gpuLedgerTotal = 0;
			for (var bh = 0; bh < computeCount; bh++) {
				if (!Number.isFinite(gpuBrushBatch.heights[bh])) brushFinite = false;
				var diffH = Math.abs(gpuBrushBatch.heights[bh] - cpuBrushMap.heights[bh]);
				if (diffH > brushMaxDiff) brushMaxDiff = diffH;
			}
			for (var bd = 0; bd < brushCases.length; bd++) {
				var ledgerDiff = Math.abs(gpuBrushBatch.measured[bd] - cpuDeltas[bd]);
				if (ledgerDiff > ledgerMaxDiff) ledgerMaxDiff = ledgerDiff;
				cpuLedgerTotal += cpuDeltas[bd];
				gpuLedgerTotal += gpuBrushBatch.measured[bd];
			}
			var totalLedgerDiff = Math.abs(gpuLedgerTotal - cpuLedgerTotal);
			var brushBatchOk = brushFinite && smoothWetCells > 0 && smoothMovedCells > 0
				&& brushMaxDiff <= 2e-6 && ledgerMaxDiff <= 2e-6 && totalLedgerDiff <= 2e-5;
			ctx.check('terrain', 'GPU 32-edit erosion + wet-bed smoothing matches CPU terrain + ledger', brushBatchOk,
				'wet cells ' + smoothWetCells + ' · smoothed cells ' + smoothMovedCells
				+ ' · max height Δ ' + brushMaxDiff.toExponential(3) + ' · max per-edit ledger Δ ' + ledgerMaxDiff.toExponential(3)
				+ ' · total ledger Δ ' + totalLedgerDiff.toExponential(3));
		}

		// Couple the GPU transaction to actual production particle sediment exchange.
		// Capture each brush emitted by EROSION.exchangeParticle, run the CPU terrain
		// update, then replay that same ordered transaction (plus its real wet mask)
		// from the pre-step resident map and compare both terrain and sediment ledger.
		var particleSim = SIM.create(536, 1048,
			Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 29);
		particleSim.reset('erosion');
		var particleInitial = new Float32Array(particleSim.map.heights);
		var particleErosion = particleSim.erosion;
		EROSION.beginGpuCapture(particleErosion);
		var particleParams = particleSim.params;
		var particleCount = 12;
		var particleSedimentFinite = true;
		for (var pi = 0; pi < particleCount; pi++) {
			var deposit = pi >= particleCount / 2;
			var particle = {
				x: particleSim.cx + ((pi % 4) - 1.5) * 16,
				y: particleSim.cy + (Math.floor(pi / 4) - 1) * 12,
				vx: 68, vy: 14, bend: pi % 2 ? 0.12 : -0.12,
				bankW: 0, bankX: 0, bankY: 0,
				sediment: deposit ? particleParams.sedimentCapacity * 1.5 : 0,
			};
			EROSION.exchangeParticle(particleErosion, particleSim, particle, particleParams.maxSpeed * 0.8, 0.05);
			if (!Number.isFinite(particle.sediment)) particleSedimentFinite = false;
		}
		EROSION.smoothRiverBed(particleErosion, particleSim, 0.05, EROSION.TALUS_SLOPE);
		var particleCapture = EROSION.endGpuCapture(particleErosion);
		var particleGpuBuffer = null;
		var particleTransactionError = null;
		var particleGpuResult = null;
		try {
			if (particleCapture.unsupported) throw new Error('particle path emitted unsupported brush/clamp mode');
			if (!particleCapture.brushes.length || !particleCapture.smoothing) throw new Error('particle exchange produced no replayable terrain transaction');
			particleGpuBuffer = s.device.createBuffer({
				size: particleInitial.byteLength,
				usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST,
				label: 'particle-erosion-transaction-test',
			});
			s.device.queue.writeBuffer(particleGpuBuffer, 0, particleInitial);
			particleGpuResult = await ErosionCompute.applyBrushBatch(s.device, particleGpuBuffer,
				particleSim.map.nx, particleSim.map.ny, particleCapture.brushes, particleCapture.smoothing);
		} catch (particleErr) {
			particleTransactionError = particleErr;
		}
		var particlePass = false, particleDetail = '';
		if (particleTransactionError) {
			particleDetail = particleTransactionError.message;
		} else {
			var particleHeightDiff = 0, particleLedgerDiff = 0, particleWet = 0, particleMoved = 0;
			for (var ph = 0; ph < particleGpuResult.heights.length; ph++) {
				particleHeightDiff = Math.max(particleHeightDiff,
					Math.abs(particleGpuResult.heights[ph] - particleSim.map.heights[ph]));
				particleWet += particleCapture.smoothing.wetMask[ph] ? 1 : 0;
				particleMoved += particleErosion.delta[ph] !== 0 ? 1 : 0;
			}
			for (var pl = 0; pl < particleCapture.brushes.length; pl++) {
				particleLedgerDiff = Math.max(particleLedgerDiff,
					Math.abs(particleGpuResult.measured[pl] - particleCapture.brushes[pl].measured));
			}
			particlePass = particleSedimentFinite && particleWet > 0 && particleMoved > 0
				&& particleHeightDiff <= 2e-6 && particleLedgerDiff <= 2e-6;
			particleDetail = 'particle exchanges ' + particleCount + ' · brush transactions ' + particleCapture.brushes.length
				+ ' · wet/smoothed cells ' + particleWet + '/' + particleMoved
				+ ' · max terrain Δ ' + particleHeightDiff.toExponential(3)
				+ ' · max particle-ledger Δ ' + particleLedgerDiff.toExponential(3);
		}
		ctx.check('terrain', 'GPU transaction replays production particle sediment + bed smoothing', particlePass, particleDetail);
		if (particleGpuBuffer) particleGpuBuffer.destroy();
			} catch (err) {
				ctx.check('terrain', 'production HTEX consumes GPU-resident height buffer', false, err.message);
			} finally {
				if (scaleRenderer) scaleRenderer.dispose();
				if (scaleTarget) scaleTarget.dispose();
			}
		}
		if (gpuResult) gpuResult.dispose();
		var c = pxAt(img.rgba, W, W >> 1, H >> 1);
		ctx.check('terrain', 'flat h=0 → ramp base (16,26,36)', nearPx(c, [16, 26, 36], 3), 'got ' + c.join(','));
		hr.render(target, flatTop, flatTop, 0, 0, 0, null);
		img = await target.readPixels();
		c = pxAt(img.rgba, W, W >> 1, H >> 1);
		ctx.check('terrain', 'flat h=0.15 → ramp top (246,248,250)', nearPx(c, [246, 248, 250], 3), 'got ' + c.join(','));
		hr.render(target, mid, mid, 2, 0, 1, null);
		img = await target.readPixels();
		c = pxAt(img.rgba, W, W >> 1, H >> 1);
		ctx.check('terrain', 'delta mode h=h0 → delta midpoint (24,30,42)', nearPx(c, [24, 30, 42], 3), 'got ' + c.join(','));
		// real map, determinism + mode separation + thumbnails for the human check
		var sim = SIM.create(536, 1048, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 7);
		sim.reset('lab');
		hr.render(target, sim.map.heights, sim.erosion.initialHeights, 0, sim.map.tilt, 1, null);
		var a = await target.readPixels();
		hr.render(target, sim.map.heights, sim.erosion.initialHeights, 0, sim.map.tilt, 1, null);
		var b = await target.readPixels();
		var diff = BrowserTest.diffPixels(a.rgba, b.rgba);
		ctx.check('terrain', 'real-map height render deterministic', diff.diffPx === 0, 'diffPx ' + diff.diffPx);
		var stats = BrowserTest.analyzePixels(a.rgba, W, H);
		ctx.check('terrain', 'real-map height render has terrain variation', stats.maxLuma - stats.meanLuma > 5 && stats.litPixels > 0, 'meanLuma ' + stats.meanLuma.toFixed(1) + ' · maxLuma ' + stats.maxLuma.toFixed(0));
		hr.render(target, sim.map.heights, sim.erosion.initialHeights, 2, sim.map.tilt, 1, null);
		var d = await target.readPixels();
		var modeDiff = BrowserTest.diffPixels(a.rgba, d.rgba);
		ctx.check('terrain', 'height vs delta modes differ', modeDiff.diffPx > n * 0.2, 'diffPx ' + modeDiff.diffPx + '/' + n);
		ctx.thumbnails.push({ label: 'terrain height 128x256', rgba: a.rgba, width: W, height: H, meta: 'production WGSL_HTEX · lab map' });
		ctx.thumbnails.push({ label: 'terrain delta 128x256', rgba: d.rgba, width: W, height: H, meta: 'production WGSL_HTEX · h vs baseline' });
	} finally {
		if (timer) timer.dispose();
		hr.dispose(); target.dispose();
	}
}

/* ---------------- visual: production renderer, offscreen readback ---------------- */

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.terrain = suiteTerrain;
