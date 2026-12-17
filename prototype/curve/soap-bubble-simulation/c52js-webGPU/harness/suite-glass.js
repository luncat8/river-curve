// owns: WebGPU smoke suite for the experimental 3D glass/mercury overlay (V0 isolation, V1 geometry, V2 material, V3 water, V4 live)
// edit for: adjusting glass readback invariants, gallery optics checks, water ledger checks, or live timing diagnostics

'use strict';

(function () {
	function toRgba(rgba, format) {
		return format && format.indexOf('bgra') === 0 ? swapRB(rgba) : rgba;
	}

	function lumaAt(rgba, w, x, y) {
		var i = (y * w + x) * 4;
		return 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
	}

	function meanRingLuma(rgba, w, h, rMin, rMax) {
		var cx = (w - 1) * 0.5;
		var cy = (h - 1) * 0.5;
		var sum = 0;
		var cnt = 0;
		for (var y = 0; y < h; y++) {
			for (var x = 0; x < w; x++) {
				var r = Math.hypot(x - cx, y - cy);
				if (r >= rMin && r <= rMax) {
					sum += lumaAt(rgba, w, x, y);
					cnt++;
				}
			}
		}
		return cnt > 0 ? sum / cnt : 0;
	}

	function maxChroma(rgba) {
		var m = 0;
		for (var i = 0; i < rgba.length; i += 4) {
			var r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
			var d = Math.max(Math.abs(r - g), Math.abs(g - b), Math.abs(r - b));
			if (d > m) m = d;
		}
		return m;
	}

	function maxRectDiff(a, b, w, x0, y0, x1, y1) {
		var diffPx = 0;
		var maxAbs = 0;
		for (var y = y0; y < y1; y++) {
			for (var x = x0; x < x1; x++) {
				var i = (y * w + x) * 4;
				var d = Math.max(
					Math.abs(a[i] - b[i]),
					Math.abs(a[i + 1] - b[i + 1]),
					Math.abs(a[i + 2] - b[i + 2]),
					Math.abs(a[i + 3] - b[i + 3])
				);
				if (d > 0) {
					diffPx++;
					if (d > maxAbs) maxAbs = d;
				}
			}
		}
		return { diffPx: diffPx, maxAbs: maxAbs };
	}

	async function compileGlassShaders(ctx, device) {
		var mods = [
			['glass-sky', GLASS_SHADERS.sky()],
			['glass-terrain', GLASS_SHADERS.terrain()],
			['glass-solid', GLASS_SHADERS.solid()],
			['glass-water', GLASS_SHADERS.water()],
			['glass-live', GLASS_SHADERS.liveGlass()],
			['glass-gallery', GLASS_SHADERS.gallery()],
		];
		for (var i = 0; i < mods.length; i++) {
			var res = await WebGPUHarness.compileCheck(device, mods[i][1], mods[i][0]);
			ctx.check('glass', mods[i][0] + ' WGSL compiles cleanly', res.ok, res.messages.join(' | ') || 'ok');
		}
	}

	async function runV0Isolation(ctx) {
		ctx.check('glass', 'V0 GLASS starts unmounted', GLASS.isMounted() === false);
		var W = 256, H = 384;
		var canvas = document.createElement('canvas');
		canvas.width = W; canvas.height = H;
		var renderer = WEBGPU.create(canvas);
		var ok = await renderer.ready;
		ctx.check('glass', 'V0 production WebGPU renderer ready', ok === true && renderer.state === 'ready', 'state ' + renderer.state);
		keepAlive.push(renderer);
		if (!ok) return;
		BrowserTest.hookDevice(renderer.device);

		var sim = SIM.create(536, 804, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
		sim.reset('lab');
		for (var f = 0; f < 20; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
		var target = WebGPUHarness.createOffscreenTarget(renderer.device, renderer.format, W, H);
		renderer.ctx = {
			configure: function () {},
			getCurrentTexture: function () { return { createView: function () { return target.view; } }; },
		};
		var view = { scale: Math.min(W / sim.W, H / sim.H), ox: 0, oy: 0, dpr: 1, w: W, h: H };
		view.ox = (W - sim.W * view.scale) * 0.5;
		view.oy = (H - sim.H * view.scale) * 0.5;
		var opts = { dots: true, fill: true, mapView: 'height', lite: false, cursorX: 0, cursorY: 0, cursorShown: false };

		renderer.render(sim, view, opts);
		await renderer.device.queue.onSubmittedWorkDone();
		var before = (await target.readPixels()).rgba;

		var g = GLASS.create({
			device: renderer.device,
			format: renderer.format,
			getResolveView: function () { return target.view; },
			interactive: false,
			sim: sim,
			params: { showBubbles: false, showWater: false, showRibbons: false, showBeads: false, sunAzimuth: 0.6 },
		});
		ctx.check('glass', 'V0 mounted on borrowed production device', !!g && g.renderer.device === renderer.device);
		if (g) {
			GLASS_CAMERA.setOrbit(g.cam, 0.42, 0.85, g.cam.dist);
			GLASS.frameInstance(g, sim, { width: W, height: H, keepCamera: true, mapView: 'height' });
			var t0 = toRgba((await target.readPixels()).rgba, renderer.format);
			var st = BrowserTest.analyzePixels(t0, W, H);
			ctx.check('glass', 'V0 terrain-only frame lit + finite', st.litPixels > W * H * 0.1 && st.nonFinite === 0,
				'litPx ' + st.litPixels + ' · meanLuma ' + st.meanLuma.toFixed(1));

			GLASS_CAMERA.setOrbit(g.cam, 1.25, 0.85, g.cam.dist);
			GLASS.frameInstance(g, sim, { width: W, height: H, keepCamera: true, mapView: 'height' });
			var tYaw = toRgba((await target.readPixels()).rgba, renderer.format);
			ctx.check('glass', 'V0 camera yaw changes terrain frame', BrowserTest.diffPixels(t0, tYaw).diffPx > 200,
				'diffPx ' + BrowserTest.diffPixels(t0, tYaw).diffPx);

			GLASS_CAMERA.setOrbit(g.cam, 0.42, 0.85, g.cam.dist);
			g.params.sunAzimuth = -1.9;
			GLASS.frameInstance(g, sim, { width: W, height: H, keepCamera: true, mapView: 'height' });
			var tSun = toRgba((await target.readPixels()).rgba, renderer.format);
			ctx.check('glass', 'V0 sun azimuth changes terrain shading', BrowserTest.diffPixels(t0, tSun).diffPx > 50,
				'diffPx ' + BrowserTest.diffPixels(t0, tSun).diffPx);

			GLASS.destroyInstance(g);
		}

		renderer.render(sim, view, opts);
		await renderer.device.queue.onSubmittedWorkDone();
		var after = (await target.readPixels()).rgba;
		var restoreDiff = BrowserTest.diffPixels(before, after);
		ctx.check('glass', 'V0 unmount restores 2D frame bit-identically', restoreDiff.diffPx === 0,
			'diffPx ' + restoreDiff.diffPx + ' · maxAbs ' + restoreDiff.maxAbs);
		target.dispose();
	}

	function runV1Geometry(ctx) {
		var sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
		sim.reset('lab');
		for (var f = 0; f < 15; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
		var groups = sim.getFaceLoops();
		var expected = 0;
		for (var i = 0; i < groups.length; i++) {
			if (GLASS.isBubbleFace(sim, groups[i].face, groups[i])) expected++;
		}
		var relief = GLASS_RELIEF.create(64);
		var geom = GLASS_GEOM.create();
		var params = GLASS.defaultParams();
		GLASS_RELIEF.update(relief, sim, groups, params);
		GLASS_GEOM.buildLive(geom, sim, groups, relief, params);
		ctx.check('glass', 'V1 lab shell count matches classifier', expected > 0 && geom.shellCount === expected,
			'shells ' + geom.shellCount + ' · expected ' + expected);
		ctx.check('glass', 'V1 rim vertices stay pinned at h = 0', geom.rimCount > 0 && geom.rimMaxH === 0,
			'rimCount ' + geom.rimCount + ' · maxH ' + geom.rimMaxH);

		var allocBefore = relief.allocs + GLASS_GEOM.totalAllocs(geom);
		for (var k = 0; k < 5; k++) {
			GLASS_RELIEF.update(relief, sim, groups, params);
			GLASS_GEOM.buildLive(geom, sim, groups, relief, params);
		}
		var allocDelta = relief.allocs + GLASS_GEOM.totalAllocs(geom) - allocBefore;
		ctx.check('glass', 'V1 steady-state rebuild makes zero typed-array allocations', allocDelta === 0, 'delta ' + allocDelta);

		var bubbleFace = -1;
		for (var j = 0; j < groups.length; j++) {
			if (GLASS.isBubbleFace(sim, groups[j].face, groups[j])) { bubbleFace = groups[j].face; break; }
		}
		if (bubbleFace >= 0) {
			var savedP = sim.fP[bubbleFace];
			var ap = [];
			var ps = [0.5, 1.0, 2.0];
			for (var pi = 0; pi < ps.length; pi++) {
				sim.fP[bubbleFace] = ps[pi];
				GLASS_RELIEF.update(relief, sim, groups, params);
				var apex = 0;
				for (var s = 0; s < relief.count; s++) {
					if (relief.fIndex[s] === bubbleFace) { apex = relief.fApex[s]; break; }
				}
				ap.push(apex);
			}
			sim.fP[bubbleFace] = savedP;
			ctx.check('glass', 'V1 apex height strictly increases with face pressure', ap[0] < ap[1] && ap[1] < ap[2],
				ap.map(function (v) { return v.toFixed(2); }).join(' < '));
		}
		return sim;
	}

	async function runV2Material(ctx, dev) {
		var S = 128;
		var target = WebGPUHarness.createOffscreenTarget(dev.device, 'rgba8unorm', S, S);
		var g = GLASS.create({
			device: dev.device,
			format: 'rgba8unorm',
			getResolveView: function () { return target.view; },
			interactive: false,
			params: { mode: 'gallery1' },
		});
		function setFrontCam(dist) {
			g.cam.tx = 0; g.cam.ty = 0; g.cam.tz = 0;
			g.cam.fov = 0.72;
			g.cam.dirty = true;
			GLASS_CAMERA.setOrbit(g.cam, 0, 0.08, dist);
			GLASS_CAMERA.update(g.cam, 1);
		}
		async function snap() {
			GLASS.frameInstance(g, null, { width: S, height: S, keepCamera: true });
			return (await target.readPixels()).rgba;
		}
		setFrontCam(4.0);
		var one = [{ x: 0, y: 0, z: 0, r: 1.2, wallScale: 1, hue: 0, densityScale: 1, flags: 0 }];

		Object.assign(g.params, GLASS.defaultParams(), { mode: 'gallery1', backdropMode: 0, wall: 0 });
		GLASS.setGalleryShells(one, g);
		var wZero = await snap();
		GLASS.setGalleryShells([], g);
		var empty = await snap();
		var invDiff = BrowserTest.diffPixels(wZero, empty);
		ctx.check('glass', 'V2 wall = 0 is identical to empty backdrop', invDiff.maxAbs === 0,
			'diffPx ' + invDiff.diffPx + ' · maxAbs ' + invDiff.maxAbs);

		// Refraction sign: right half of centered hollow sphere (grad h points -X) deflects rays outward (+X)
		GLASS.setGalleryShells(one, g);
		var ray = { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0 };
		var probeX = 87, probeY = 64;
		GLASS_CAMERA.rayFromPixel(g.cam, probeX + 0.5, probeY + 0.5, S, S, ray);
		var stepThresh = ray.dx + 0.014;
		Object.assign(g.params, {
			backdropMode: 1, backdropParam: stepThresh, sunIntensity: 0,
			density: 0, iridescence: 0, dispersion: 0, neutralTint: true, ior: 1.72, layers: 6,
		});
		g.params.wall = 0;
		var refBase = await snap();
		g.params.wall = 0.09;
		var refBent = await snap();
		var lBase = lumaAt(refBase, S, probeX, probeY);
		var lBent = lumaAt(refBent, S, probeX, probeY);
		ctx.check('glass', 'V2 hollow shell deflects ray against grad(h)', lBent > lBase + 60,
			'base ' + lBase.toFixed(1) + ' -> bent ' + lBent.toFixed(1) + ' (rd0.x ' + ray.dx.toFixed(3) + ', step ' + stepThresh.toFixed(3) + ')');

		// Rim brightness monotone in IOR over dark uniform backdrop
		var rPx = (1.2 / (4.0 * Math.tan(g.cam.fov * 0.5))) * (S * 0.5);
		Object.assign(g.params, { backdropMode: 2, backdropParam: 0.04, wall: 0.06, density: 0, iridescence: 0, dispersion: 0, neutralTint: true, sunIntensity: 0 });
		g.params.ior = 1.15; var ior1 = meanRingLuma(await snap(), S, S, rPx * 0.72, rPx * 0.90);
		g.params.ior = 1.45; var ior2 = meanRingLuma(await snap(), S, S, rPx * 0.72, rPx * 0.90);
		g.params.ior = 1.85; var ior3 = meanRingLuma(await snap(), S, S, rPx * 0.72, rPx * 0.90);
		ctx.check('glass', 'V2 rim brightness monotone in IOR', ior1 < ior2 && ior2 < ior3,
			ior1.toFixed(1) + ' < ' + ior2.toFixed(1) + ' < ' + ior3.toFixed(1));

		// Absorption monotone in density and wall thickness over bright backdrop
		Object.assign(g.params, { backdropMode: 2, backdropParam: 0.88, ior: 1.45, wall: 0.10, iridescence: 0, dispersion: 0, neutralTint: true, sunIntensity: 0 });
		g.params.density = 0.0; var d0 = meanRingLuma(await snap(), S, S, 0, rPx * 0.35);
		g.params.density = 1.5; var d1 = meanRingLuma(await snap(), S, S, 0, rPx * 0.35);
		g.params.density = 4.0; var d2 = meanRingLuma(await snap(), S, S, 0, rPx * 0.35);
		ctx.check('glass', 'V2 absorption monotone in density', d0 > d1 && d1 > d2,
			d0.toFixed(1) + ' > ' + d1.toFixed(1) + ' > ' + d2.toFixed(1));
		g.params.density = 2.0;
		g.params.wall = 0.03; var wt1 = meanRingLuma(await snap(), S, S, 0, rPx * 0.35);
		g.params.wall = 0.18; var wt2 = meanRingLuma(await snap(), S, S, 0, rPx * 0.35);
		ctx.check('glass', 'V2 absorption monotone in wall thickness', wt1 > wt2,
			wt1.toFixed(1) + ' > ' + wt2.toFixed(1));

		// Dispersion = 0 collapses R/G/B; dispersion > 0 separates across step edge
		Object.assign(g.params, { backdropMode: 3, backdropParam: 0.85, ior: 1.55, wall: 0.08, density: 0.4, iridescence: 0, dispersion: 0, neutralTint: true, sunIntensity: 0.9 });
		var ch0 = maxChroma(await snap());
		ctx.check('glass', 'V2 dispersion = 0 collapses channels (neutral)', ch0 === 0, 'maxChroma ' + ch0);
		Object.assign(g.params, { backdropMode: 1, backdropParam: stepThresh, dispersion: 0.85, sunIntensity: 0 });
		var ch1 = maxChroma(await snap());
		ctx.check('glass', 'V2 dispersion > 0 splits channels across step edge', ch1 > 20, 'maxChroma ' + ch1);

		// Gallery 1 / 4 / 32 presets
		Object.assign(g.params, GLASS.defaultParams());
		var presets = ['gallery1', 'gallery4', 'gallery32'];
		for (var p = 0; p < presets.length; p++) {
			GLASS._setMode(g, presets[p]);
			var shot = await snap();
			var st = BrowserTest.analyzePixels(shot, S, S);
			ctx.check('glass', 'V2 ' + presets[p] + ' finite + lit', st.nonFinite === 0 && st.litPixels > S * S * 0.4,
				'shells ' + g.geom.galleryCount + ' · litPx ' + st.litPixels);
			ctx.thumbnails.push({ label: 'glass ' + presets[p], rgba: shot, width: S, height: S, meta: g.geom.galleryCount + ' hollow shells · analytical ray-trace' });
			if (presets[p] === 'gallery32') {
				var shot2 = await snap();
				ctx.check('glass', 'V2 gallery32 deterministic', BrowserTest.diffPixels(shot, shot2).diffPx === 0,
					'diffPx ' + BrowserTest.diffPixels(shot, shot2).diffPx);
			}
		}
		GLASS.destroyInstance(g);
		target.dispose();
	}

	async function runV3Water(ctx, dev, labSim) {
		var er = labSim.erosion;
		var relief = GLASS_RELIEF.create(32);
		var geom = GLASS_GEOM.create();
		var params = GLASS.defaultParams();
		GLASS_RELIEF.update(relief, labSim, labSim.getFaceLoops(), params);
		GLASS_GEOM.buildWater(geom, labSim, relief, params.hScale);
		var m = EROSION.measure(er, labSim);
		var dryBad = 0;
		for (var i = 0; i < relief.wetScratch.wetMask.length; i++) {
			if (!relief.wetScratch.wetMask[i] && relief.waterDepth[i] !== 0) dryBad++;
		}
		ctx.check('glass', 'V3 lab interior wet-cell ledger matches EROSION.measure', relief.interiorWetCount === m.wetCells,
			'glass ' + relief.interiorWetCount + ' · erosion ' + m.wetCells);
		ctx.check('glass', 'V3 water quads match exact wet-cell count', geom.waterCellQuads === relief.wetCount && dryBad === 0,
			'quads ' + geom.waterCellQuads + ' · wet ' + relief.wetCount + ' · dryNonZero ' + dryBad);

		// Flat synthetic channel readback: dry untouched, depth absorption, meniscus width
		var nx = 48, ny = 48, S = 128;
		var heights = new Float32Array(nx * ny);
		heights.fill(0.12);
		var wet = new Uint8Array(nx * ny);
		for (var y = 14; y < 34; y++) {
			for (var x = 14; x < 34; x++) wet[y * nx + x] = 1;
		}
		var fakeSim = {
			scene: 'river', W: 480, H: 480, cx: 240, cy: 240, hx: 220, hy: 220, corner: 0,
			time: 0, topo: 1, mapVersion: 1, nx: new Float64Array(0), ny: new Float64Array(0),
			falive: [], fgas: [], fP: [], fcol: [], particles: [], segments: [],
			map: { nx: nx, ny: ny, heights: heights, tilt: 0 },
			erosion: null,
			getFaceLoops: function () { return []; },
		};
		var target = WebGPUHarness.createOffscreenTarget(dev.device, 'rgba8unorm', S, S);
		var g = GLASS.create({
			device: dev.device,
			format: 'rgba8unorm',
			getResolveView: function () { return target.view; },
			interactive: false,
			params: { showBubbles: false, showRibbons: false, showBeads: false, showTerrain: true, sunIntensity: 0.5, sunElevation: 1.35, neutralTint: true },
		});
		g.cam.tx = 240; g.cam.ty = 0.12 * g.params.hScale; g.cam.tz = 240;
		g.cam.dirty = true;
		GLASS_CAMERA.setOrbit(g.cam, 0, 1.48, 620);

		var lastRelief = null;
		async function renderFlat(withWater, channel, menW) {
			g.params.showWater = withWater;
			g.params.channelDepth = channel;
			g.params.meniscusAmp = 0;
			g.params.meniscusWidth = menW;
			if (withWater) {
				GLASS_RELIEF.solveWaterFromMask(g.relief, nx, ny, heights, wet, 0, g.params);
				lastRelief = g.relief;
			} else {
				g.relief.hasWater = false;
			}
			// the bed is carved from the wet mask, so the terrain rebuild has to see the solved relief
			GLASS_GEOM.buildTerrain(g.geom, fakeSim, g.params.hScale, withWater ? g.relief : null);
			g.geom.solidV.n = 0;
			g.geom.glassV.n = 0;
			g.geom.shellCount = 0;
			if (withWater) {
				GLASS_GEOM.buildWater(g.geom, fakeSim, g.relief, g.params.hScale);
			} else {
				g.geom.waterV.n = 0;
			}
			GLASS_RENDERER.render(g.renderer, g.cam, fakeSim, g.geom, g.params, S, S, 'height', null);
			return (await target.readPixels()).rgba;
		}

		var dryOnly = await renderFlat(false, 0.045, 3.0);
		var shallow = await renderFlat(true, 0.008, 3.0);
		var deep = await renderFlat(true, 0.085, 3.0);
		var carved = 0;
		var recessed = 0;
		if (lastRelief && lastRelief.hasWater) {
			for (var i = 0; i < heights.length; i++) {
				if (!wet[i]) continue;
				if (lastRelief.waterCarve[i] > 0) carved++;
				if (lastRelief.waterSurface[i] < heights[i] - 1e-6) recessed++;
			}
		}
		ctx.check('glass', 'V3 channel bed is carved below the surrounding bank', carved > 0 && recessed > 0,
			'carved ' + carved + ' · recessed ' + recessed + ' of ' + (nx * ny));
		var cornerDiff = maxRectDiff(dryOnly, shallow, S, 4, 4, 22, 22);
		ctx.check('glass', 'V3 water pass leaves dry corner untouched', cornerDiff.diffPx === 0,
			'diffPx ' + cornerDiff.diffPx + ' · maxAbs ' + cornerDiff.maxAbs);
		var ls = meanRingLuma(shallow, S, S, 0, 10);
		var ld = meanRingLuma(deep, S, S, 0, 10);
		ctx.check('glass', 'V3 deeper mercury pool is darker', ls > ld + 1.5,
			'shallow ' + ls.toFixed(1) + ' > deep ' + ld.toFixed(1));

		var narrow = await renderFlat(true, 0.04, 2.0);
		var wide = await renderFlat(true, 0.04, 6.0);
		var midY = Math.floor(S * 0.5);
		var countBright = function (img) {
			var interior = lumaAt(img, S, 64, midY);
			var c = 0;
			for (var x = 0; x < 64; x++) {
				if (lumaAt(img, S, x, midY) > interior + 14) c++;
			}
			return c;
		};
		var bn = countBright(narrow);
		var bw = countBright(wide);
		ctx.check('glass', 'V3 meniscus rim widens with declared meniscusWidth', bn > 0 && bw > bn,
			'narrow(2) ' + bn + ' px · wide(6) ' + bw + ' px');

		GLASS.destroyInstance(g);
		target.dispose();
	}

	async function runV4Live(ctx, dev, labSim) {
		var W = 320, H = 480;
		var target = WebGPUHarness.createOffscreenTarget(dev.device, 'rgba8unorm', W, H);
		var g = GLASS.create({
			device: dev.device,
			format: 'rgba8unorm',
			getResolveView: function () { return target.view; },
			interactive: false,
			sim: labSim,
		});
		var h0 = GLASS.simStateHash(labSim);
		for (var i = 0; i < 20; i++) {
			GLASS_CAMERA.setOrbit(g.cam, 0.3 + i * 0.09, 0.65 + (i % 4) * 0.12, g.cam.dist * (i % 2 ? 0.99 : 1.01));
			if (i < 4) GLASS.frameInstance(g, labSim, { width: W, height: H, keepCamera: true, mapView: 'height' });
		}
		ctx.check('glass', 'V4 20 orbit steps + frames leave sim state untouched', GLASS.simStateHash(labSim) === h0,
			'hash 0x' + h0.toString(16));

		GLASS_CAMERA.setOrbit(g.cam, 0.52, 0.82, g.cam.defDist);
		var tOpaque = dev.tsQuery ? WebGPUHarness.createTimestampTimer(dev.device) : null;
		var tGlass = dev.tsQuery ? WebGPUHarness.createTimestampTimer(dev.device) : null;
		var tw = tOpaque || tGlass ? { opaque: tOpaque ? tOpaque.writes : undefined, glass: tGlass ? tGlass.writes : undefined } : null;
		GLASS.frameInstance(g, labSim, { width: W, height: H, keepCamera: true, mapView: 'height', timestampWrites: tw });
		var w0 = performance.now();
		await dev.device.queue.onSubmittedWorkDone();
		var queueMs = performance.now() - w0;
		var gpuOpaque = tOpaque ? await tOpaque.resolveMs() : null;
		var gpuGlass = tGlass ? await tGlass.resolveMs() : null;
		if (tOpaque) tOpaque.dispose();
		if (tGlass) tGlass.dispose();
		var fmtGpu = function (v) { return v === null ? 'unavailable/quantized' : v.toFixed(3) + ' ms'; };
		ctx.note('timing', 'glass lab CPU build: ' + g.lastBuildMs.toFixed(3) + ' ms · CPU submit: ' + g.lastSubmitMs.toFixed(3)
			+ ' ms · queue completion wait: ' + queueMs.toFixed(3) + ' ms · GPU pass timestamp opaque: ' + fmtGpu(gpuOpaque)
			+ ' · final glass: ' + fmtGpu(gpuGlass) + ' · passes ' + g.renderer.lastPasses + ' · draws ' + g.renderer.lastDraws);

		var shotA = (await target.readPixels()).rgba;
		GLASS.frameInstance(g, labSim, { width: W, height: H, keepCamera: true, mapView: 'height' });
		var shotB = (await target.readPixels()).rgba;
		var st = BrowserTest.analyzePixels(shotA, W, H);
		ctx.check('glass', 'V4 live lab frame finite + lit + deterministic',
			st.nonFinite === 0 && st.litPixels > W * H * 0.15 && BrowserTest.diffPixels(shotA, shotB).diffPx === 0,
			'litPx ' + st.litPixels + ' · diffPx ' + BrowserTest.diffPixels(shotA, shotB).diffPx);
		ctx.thumbnails.push({ label: 'glass lab 320x480', rgba: shotA, width: W, height: H, meta: 'live 3D · shells ' + g.geom.shellCount + ' · passes ' + g.renderer.lastPasses });

		var foam = SIM.create(640, 420, SIM.defaultParams(), 99);
		foam.reset('foam');
		for (var f = 0; f < 10; f++) foam.frame(1 / 60);
		GLASS._frameScene(g, foam);
		GLASS.frameInstance(g, foam, { width: W, height: H, keepCamera: true });
		var foamA = (await target.readPixels()).rgba;
		GLASS.frameInstance(g, foam, { width: W, height: H, keepCamera: true });
		var foamB = (await target.readPixels()).rgba;
		ctx.check('glass', 'V4 live foam frame deterministic', BrowserTest.diffPixels(foamA, foamB).diffPx === 0,
			'shells ' + g.geom.shellCount + ' · diffPx ' + BrowserTest.diffPixels(foamA, foamB).diffPx);
		ctx.thumbnails.push({ label: 'glass foam 320x480', rgba: foamA, width: W, height: H, meta: 'live 3D · shells ' + g.geom.shellCount });

		GLASS.destroyInstance(g);
		target.dispose();
	}

	async function suiteGlass(ctx) {
		if (typeof navigator === 'undefined' || !navigator.gpu) {
			ctx.note('glass', '[skip] WebGPU unavailable in this browser; glass GPU checks skipped');
			return;
		}
		var dev = await ensureDevice(ctx);
		if (!dev || !dev.device) {
			ctx.note('glass', '[skip] No WebGPU device returned; glass GPU checks skipped');
			return;
		}
		await compileGlassShaders(ctx, dev.device);
		await runV0Isolation(ctx);
		var labSim = runV1Geometry(ctx);
		await runV2Material(ctx, dev);
		await runV3Water(ctx, dev, labSim);
		await runV4Live(ctx, dev, labSim);
	}

	window.SmokeSuites = window.SmokeSuites || {};
	window.SmokeSuites.glass = suiteGlass;
})();
