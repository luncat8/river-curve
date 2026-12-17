// owns: window.GLASS public facade coordinating camera, relief, geometry, renderer and lazy panel; inert until mount()
// edit for: default glass/mercury/sun parameters, mount/unmount lifecycle, mode switching, sim state hashing

const GLASS = {
	_inst: null,

	defaultParams() {
		return {
			mode: 'live',
			ior: 1.45,
			wall: 0.06,
			density: 0.7,
			iridescence: 0.55,
			dispersion: 0.35,
			layers: 6,
			neutralTint: false,
			waterIor: 1.33,
			mercuryF0: 0.72,
			waterAbsorption: 2.8,
			baseWaterDepth: GLASS_RELIEF.BASE_WATER_DEPTH,
			channelDepth: GLASS_RELIEF.CHANNEL_DEPTH,
			freeboard: GLASS_RELIEF.FREEBOARD,
			meniscusAmp: GLASS_RELIEF.MENISCUS_AMP,
			meniscusWidth: GLASS_RELIEF.DEFAULT_MENISCUS_WIDTH,
			sunAzimuth: 0.75,
			sunElevation: 0.88,
			sunIntensity: 1.25,
			hScale: GLASS_RELIEF.H_SCALE,
			membraneGain: GLASS_RELIEF.MEMBRANE_GAIN,
			showTerrain: true,
			showWater: true,
			showRibbons: true,
			showBubbles: true,
			showBeads: true,
			backdropMode: 0,
			backdropParam: 0.5,
			floorY: -1.9,
		};
	},

	// safe query-flag reader that stays inert when window.location or URLSearchParams is absent
	wantFromLocation() {
		if (typeof window === 'undefined' || !window.location || !window.location.search) return false;
		const s = window.location.search;
		if (typeof URLSearchParams === 'function') {
			return new URLSearchParams(s).get('glass') === '1';
		}
		return /(?:^\?|&)glass=1(?:&|$)/.test(s);
	},

	isMounted() {
		return !!GLASS._inst;
	},

	isBubbleFace(sim, f, group) {
		return GLASS_RELIEF.isBubbleFace(sim, f, group);
	},

	// FNV-1a digest over live sim geometry, gas, pressure, particles and terrain for read-only invariance checks
	simStateHash(sim) {
		if (!sim) return 0;
		let h = 2166136261 >>> 0;
		function mixInt(v) {
			h ^= v & 0xff; h = Math.imul(h, 16777619) >>> 0;
			h ^= (v >>> 8) & 0xff; h = Math.imul(h, 16777619) >>> 0;
			h ^= (v >>> 16) & 0xff; h = Math.imul(h, 16777619) >>> 0;
			h ^= (v >>> 24) & 0xff; h = Math.imul(h, 16777619) >>> 0;
		}
		function mixNum(x) {
			mixInt(Math.round((x || 0) * 10000) | 0);
		}
		mixInt(sim.topo | 0);
		mixInt(sim.mapVersion | 0);
		mixNum(sim.time);
		mixInt(sim.gasMode | 0);
		mixNum(sim.brush ? sim.brush.r : 0);
		for (let i = 0; i < sim.nx.length; i++) {
			mixNum(sim.nx[i]);
			mixNum(sim.ny[i]);
		}
		for (let f = 0; f < sim.fgas.length; f++) {
			mixInt(sim.falive[f] ? 1 : 0);
			mixNum(sim.fgas[f]);
			mixNum(sim.fP[f]);
		}
		if (sim.particles) {
			mixInt(sim.particles.length);
			for (let i = 0; i < sim.particles.length; i++) {
				const p = sim.particles[i];
				mixNum(p.x);
				mixNum(p.y);
				mixNum(p.vx);
				mixNum(p.vy);
			}
		}
		if (sim.map && sim.map.heights) {
			const mh = sim.map.heights;
			for (let i = 0; i < mh.length; i += 7) mixNum(mh[i]);
		}
		return h >>> 0;
	},

	create(opts) {
		if (!opts || !opts.device || !opts.format) return null;
		const params = GLASS.defaultParams();
		if (opts.params) Object.assign(params, opts.params);
		const cam = GLASS_CAMERA.create();
		const relief = GLASS_RELIEF.create(128);
		const geom = GLASS_GEOM.create();
		const renderer = GLASS_RENDERER.create({
			device: opts.device,
			format: opts.format,
			ctx: opts.ctx || null,
			getResolveView: opts.getResolveView || null,
		});
		const inst = {
			canvas: opts.canvas || null,
			params,
			cam,
			relief,
			geom,
			renderer,
			panel: null,
			detachInput: null,
			framedScene: '',
			framedW: 0,
			framedH: 0,
			lastBuildMs: 0,
			lastSubmitMs: 0,
		};

		if (opts.canvas && opts.interactive !== false) {
			inst.detachInput = GLASS_CAMERA.attach(cam, opts.canvas, opts.onOrbit || null, opts.canOrbit || null);
		}
		if (opts.panelHost) {
			inst.panel = GLASS_PANEL.mount(opts.panelHost, params, {
				onResetCamera() { GLASS_CAMERA.reset(inst.cam); },
				onParam(key, val) {
					inst.params[key] = val;
				},
			});
		}
		if (params.mode !== 'live') {
			GLASS._setMode(inst, params.mode);
		} else if (opts.sim) {
			GLASS._frameScene(inst, opts.sim);
		}
		return inst;
	},

	_frameScene(inst, sim) {
		if (!inst || !sim) return;
		const isRiver = SIM.isRiverScene(sim.scene) && !!sim.map;
		const targetY = isRiver ? GLASS_GEOM.sampleGroundY(sim, sim.cx, sim.cy, inst.params.hScale) : 0;
		GLASS_CAMERA.frameBox(inst.cam, sim.cx, sim.cy, targetY, sim.hx, sim.hy);
		inst.framedScene = sim.scene;
		inst.framedW = sim.W;
		inst.framedH = sim.H;
	},

	_setMode(inst, mode) {
		inst.params.mode = mode;
		if (mode === 'gallery1') {
			GLASS_GEOM.fillGalleryPreset(inst.geom, 1);
			inst.renderer.galleryDirty = true;
			GLASS_CAMERA.frameGallery(inst.cam, 1);
		} else if (mode === 'gallery4') {
			GLASS_GEOM.fillGalleryPreset(inst.geom, 4);
			inst.renderer.galleryDirty = true;
			GLASS_CAMERA.frameGallery(inst.cam, 4);
		} else if (mode === 'gallery32') {
			GLASS_GEOM.fillGalleryPreset(inst.geom, 32);
			inst.renderer.galleryDirty = true;
			GLASS_CAMERA.frameGallery(inst.cam, 32);
		} else {
			inst.params.mode = 'live';
			inst.framedScene = '';
		}
		if (inst.panel) inst.panel.sync();
	},

	mount(opts) {
		if (GLASS._inst) GLASS.unmount();
		GLASS._inst = GLASS.create(opts);
		return !!GLASS._inst;
	},

	unmount() {
		GLASS.destroyInstance(GLASS._inst);
		GLASS._inst = null;
	},

	destroyInstance(inst) {
		if (!inst) return;
		if (inst.detachInput) {
			inst.detachInput();
			inst.detachInput = null;
		}
		if (inst.panel) {
			inst.panel.unmount();
			inst.panel = null;
		}
		GLASS_RENDERER.destroy(inst.renderer);
	},

	frameScene(sim) {
		if (GLASS._inst && GLASS._inst.params.mode === 'live') GLASS._frameScene(GLASS._inst, sim);
	},

	resetCamera() {
		if (GLASS._inst) GLASS_CAMERA.reset(GLASS._inst.cam);
	},

	getMode(inst) {
		const target = inst || GLASS._inst;
		return target ? target.params.mode : 'live';
	},

	setMode(mode) {
		if (GLASS._inst) GLASS._setMode(GLASS._inst, mode);
	},

	setGalleryShells(list, inst) {
		const target = inst || GLASS._inst;
		if (!target) return;
		GLASS_GEOM.setGalleryShells(target.geom, list);
		target.renderer.galleryDirty = true;
	},

	rayToGround(px, py, width, height, planeY, out, inst) {
		const target = inst || GLASS._inst;
		if (!target) return null;
		return GLASS_CAMERA.rayToGround(target.cam, px, py, width, height, planeY, out);
	},

	// intersects the camera ray with the 3D dish or displaced river terrain via 3-step height refinement
	pickGround(px, py, width, height, sim, out, inst) {
		const target = inst || GLASS._inst;
		if (!target || !sim || !out) return null;
		const isRiver = SIM.isRiverScene(sim.scene) && !!sim.map;
		if (!isRiver) return GLASS_CAMERA.rayToGround(target.cam, px, py, width, height, 0, out);
		const hScale = target.params.hScale;
		let planeY = GLASS_GEOM.sampleGroundY(sim, sim.cx, sim.cy, hScale);
		if (!GLASS_CAMERA.rayToGround(target.cam, px, py, width, height, planeY, out)) return null;
		for (let i = 0; i < 3; i++) {
			planeY = GLASS_GEOM.sampleGroundY(sim, out.x, out.y, hScale);
			if (!GLASS_CAMERA.rayToGround(target.cam, px, py, width, height, planeY, out)) return null;
		}
		return out;
	},

	frameInstance(inst, sim, opts) {
		if (!inst || inst.renderer.destroyed) return;
		const cw = (opts && opts.width) || (inst.canvas ? inst.canvas.width : 0);
		const ch = (opts && opts.height) || (inst.canvas ? inst.canvas.height : 0);
		if (!(cw > 0 && ch > 0)) return;
		const now = typeof performance !== 'undefined' ? performance.now() : 0;
		const t0 = now;
		if (inst.params.mode === 'live' && sim) {
			const sceneChanged = inst.framedScene !== sim.scene || inst.framedW !== sim.W || inst.framedH !== sim.H;
			if (sceneChanged && !(opts && opts.keepCamera)) {
				GLASS._frameScene(inst, sim);
			}
			const groups = typeof sim.getFaceLoops === 'function' ? sim.getFaceLoops() : null;
			GLASS_RELIEF.update(inst.relief, sim, groups, inst.params);
			GLASS_GEOM.buildLive(inst.geom, sim, groups, inst.relief, inst.params);
		}
		inst.lastBuildMs = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
		const mapView = opts ? opts.mapView : undefined;
		const tw = opts ? opts.timestampWrites : undefined;
		GLASS_RENDERER.render(inst.renderer, inst.cam, sim, inst.geom, inst.params, cw, ch, mapView, tw, inst.relief);
		inst.lastSubmitMs = inst.renderer.lastSubmitMs;
		if (inst.panel) {
			const shells = inst.params.mode === 'live' ? inst.geom.shellCount : inst.geom.galleryCount;
			const wet = inst.params.mode === 'live' ? inst.relief.wetCount : 0;
			inst.panel.setTiming(now, inst.lastBuildMs, inst.lastSubmitMs, shells, wet);
		}
	},

	frame(sim, opts) {
		if (!GLASS._inst) return;
		GLASS.frameInstance(GLASS._inst, sim, opts);
	},
};

if (typeof window !== 'undefined') window.GLASS = GLASS;
if (typeof module !== 'undefined') module.exports = GLASS;
