// owns: the visual suite — production renderer offscreen readback for lab and foam.
// edit for: the production renderer acceptance checks or their thumbnails.

'use strict';

function swapRB(rgba) {
	var out = new Uint8Array(rgba.length);
	for (var i = 0; i < rgba.length; i += 4) { out[i] = rgba[i + 2]; out[i + 1] = rgba[i + 1]; out[i + 2] = rgba[i]; out[i + 3] = rgba[i + 3]; }
	return out;
}
async function readGpuHeightBuffer(device, buffer, count) {
	var bytes = count * Float32Array.BYTES_PER_ELEMENT;
	var readback = device.createBuffer({ size: bytes, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
	try {
		var encoder = device.createCommandEncoder({ label: 'terrain-mirror-validation-readback' });
		encoder.copyBufferToBuffer(buffer, 0, readback, 0, bytes);
		device.queue.submit([encoder.finish()]);
		await readback.mapAsync(GPUMapMode.READ);
		var values = new Float32Array(count);
		values.set(new Float32Array(readback.getMappedRange(), 0, count));
		readback.unmap();
		return values;
	} finally {
		readback.destroy();
	}
}
async function renderProduction(ctx, scene, W, H, simW, simH, params, thumbLabel) {
	var canvas = document.createElement('canvas');
	canvas.width = W; canvas.height = H;
	var renderer = WEBGPU.create(canvas);
	var ok = await renderer.ready;
	ctx.check('visual', scene + ' production renderer ready (real WebGPU)', ok === true && renderer.state === 'ready', 'state ' + renderer.state);
	if (!ok) { keepAlive.push(renderer); return null; }
	BrowserTest.hookDevice(renderer.device);
	var sim = SIM.create(simW, simH, params, 99);
	sim.reset(scene);
	// present into a harness offscreen target instead of the swapchain (swapchains lack COPY_SRC)
	var target = WebGPUHarness.createOffscreenTarget(renderer.device, renderer.format, W, H);
	renderer.ctx = { configure: function () {}, getCurrentTexture: function () { return { createView: function () { return target.view; } }; } };
	var view = { scale: Math.min(W / sim.W, H / sim.H), ox: 0, oy: 0, dpr: 1, w: W, h: H };
	view.ox = (W - sim.W * view.scale) * 0.5; view.oy = (H - sim.H * view.scale) * 0.5;
	var opts = { dots: true, fill: true, mapView: 'height', lite: false, cursorX: 0, cursorY: 0, cursorShown: false };
	if (SIM.isRiverScene(scene)) {
		var resident = null;
		try {
			resident = await HeightmapCompute.generate(renderer.device, sim.map.nx, sim.map.ny,
				sim.mapSeed, sim.mapNoise, { gradients: MAP.GRADIENTS, retainGpuBuffer: true });
			sim.map.gpuHeightmap = {
				device: resident.device, buffer: resident.buffer,
				nx: resident.nx, ny: resident.ny, mapVersion: sim.mapVersion,
			};
			renderer.render(sim, view, opts);
			await renderer.device.queue.onSubmittedWorkDone();
			var directShot = await target.readPixels();
			sim.map.gpuHeightmap = null;
			renderer.render(sim, view, opts);
			await renderer.device.queue.onSubmittedWorkDone();
			var uploadedShot = await target.readPixels();
			var directDiff = BrowserTest.diffPixels(directShot.rgba, uploadedShot.rgba);
			var directTolerance = Math.max(32, Math.ceil(directDiff.pixels * 0.0001));
			var directMatches = directDiff.diffPx <= directTolerance && directDiff.maxAbs <= 1;
			ctx.check('visual', scene + ' production renderer consumes resident GPU height buffer', directMatches,
				'diffPx ' + directDiff.diffPx + '/' + directDiff.pixels + ' (≤' + directTolerance + ') · max channel Δ ' + directDiff.maxAbs);
			if (SIM.isErosionScene(scene)) {
				// The first CPU-backed draw armed the recorder. Let the production particle
				// exchange and bed smoother modify the map, then require renderer to replay
				// that change on its resident storage buffer without a CPU terrain upload.
				for (var ri = 0; ri < 12; ri++) {
					var deposit = ri >= 6;
					var rp = {
						x: sim.cx + ((ri % 4) - 1.5) * 16,
						y: sim.cy + (Math.floor(ri / 4) - 1) * 12,
						vx: 68, vy: 14, bend: ri % 2 ? 0.12 : -0.12,
						bankW: 0, bankX: 0, bankY: 0,
						sediment: deposit ? sim.params.sedimentCapacity * 1.5 : 0,
				};
					EROSION.exchangeParticle(sim.erosion, sim, rp, sim.params.maxSpeed * 0.8, 0.05);
				}
				EROSION.smoothRiverBed(sim.erosion, sim, 0.05, EROSION.TALUS_SLOPE);
				sim.mapVersion++;
				sim.erosion.dirty = false;
				renderer.render(sim, view, opts);
				await renderer.device.queue.onSubmittedWorkDone();
				var mirrorRead = await readGpuHeightBuffer(renderer.device, renderer.hTex, sim.map.heights.length);
				var mirrorMaxDiff = 0;
				for (var mi = 0; mi < mirrorRead.length; mi++) {
					mirrorMaxDiff = Math.max(mirrorMaxDiff, Math.abs(mirrorRead[mi] - sim.map.heights[mi]));
				}
				var mirrorPass = renderer.lastTerrainReplay && renderer.lastTerrainBrushCount > 0
					&& renderer.lastTerrainSmooth && mirrorMaxDiff <= 2e-6;
				ctx.check('visual', scene + ' renderer replays particle terrain to resident GPU mirror', mirrorPass,
					'GPU brush transactions ' + renderer.lastTerrainBrushCount + ' · smoothing ' + renderer.lastTerrainSmooth
					+ ' · max CPU/GPU height Δ ' + mirrorMaxDiff.toExponential(3));
			}
		} catch (err) {
			sim.map.gpuHeightmap = null;
			ctx.check('visual', scene + ' production renderer consumes resident GPU height buffer', false, err.message);
		} finally {
			if (resident) resident.dispose();
		}
	}
	for (var f = 0; f < 45; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
	var t0 = performance.now();
	renderer.render(sim, view, opts);
	var submitMs = performance.now() - t0;
	var w0 = performance.now();
	await renderer.device.queue.onSubmittedWorkDone();
	var queueMs = performance.now() - w0;
	var r0 = performance.now();
	var shot = await target.readPixels();
	var readMs = performance.now() - r0;
	ctx.note('timing', scene + ' render CPU build+submit (draw-list build + uploads + submit, excl. GPU exec): ' + submitMs.toFixed(3) + ' ms · queue completion wait: ' + queueMs.toFixed(3) + ' ms · readback (incl. queue wait+map): ' + readMs.toFixed(3) + ' ms');
	ctx.check('visual', scene + ' draw list built', renderer.cmdLen > 0 && renderer.color.n > 0, 'commands ' + renderer.cmdLen + ' · color verts ' + renderer.color.n);
	var rgba = renderer.format.indexOf('bgra') === 0 ? swapRB(shot.rgba) : shot.rgba;
	var stats = BrowserTest.analyzePixels(rgba, W, H);
	ctx.check('visual', scene + ' frame lit + finite', stats.litPixels > W * H * 0.05 && stats.nonFinite === 0, 'litPx ' + stats.litPixels + ' · meanLuma ' + stats.meanLuma.toFixed(1));
	renderer.render(sim, view, opts);
	var shot2 = await target.readPixels();
	var rgba2 = renderer.format.indexOf('bgra') === 0 ? swapRB(shot2.rgba) : shot2.rgba;
	var diff = BrowserTest.diffPixels(rgba, rgba2);
	ctx.check('visual', scene + ' static re-render deterministic', diff.diffPx === 0, 'diffPx ' + diff.diffPx);
	ctx.thumbnails.push({ label: thumbLabel, rgba: rgba, width: W, height: H, meta: scene + ' · production renderer · ' + renderer.format });
	var out = { renderer: renderer, sim: sim, canvas: canvas };
	target.dispose();
	return out;
}
async function suiteVisual(ctx) {
	var lab = await renderProduction(ctx, 'lab', 384, 640, 536, 1048, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 'app lab 384x640');
	var foam = await renderProduction(ctx, 'foam', 512, 320, 900, 560, SIM.defaultParams(), 'app foam 512x320');
	// leave a live production frame on the stage canvas for the human check
	if (lab) {
		keepAlive.push(lab.renderer);
		var stage = document.getElementById('stage');
		var live = WEBGPU.create(stage);
		if (await live.ready) {
			BrowserTest.hookDevice(live.device);
			var view = { scale: Math.min(384 / lab.sim.W, 640 / lab.sim.H), ox: 0, oy: 0, dpr: 1, w: 384, h: 640 };
			view.ox = (384 - lab.sim.W * view.scale) * 0.5; view.oy = (640 - lab.sim.H * view.scale) * 0.5;
			for (var f = 0; f < 30; f++) {
				lab.sim.frame(1 / 60);
				live.render(lab.sim, view, { dots: true, fill: true, mapView: 'height', lite: false, cursorX: 0, cursorY: 0, cursorShown: false });
				await new Promise(function (r) { requestAnimationFrame(r); });
			}
			ctx.note('visual', 'stage canvas shows 30 live production frames of lab — human check: river channel, gas bubbles, film lines, no smearing');
		}
	}
	// renderers stay referenced until the page ends: dropping the last adapter/device handle
	// mid-run lets the driver reap the instance under a still-live device
	if (foam) keepAlive.push(foam.renderer);
}

/* ---------------- particles: P3a GPU particle stage vs the CPU stage ---------------- */

window.SmokeSuites = window.SmokeSuites || {};
window.SmokeSuites.visual = suiteVisual;
