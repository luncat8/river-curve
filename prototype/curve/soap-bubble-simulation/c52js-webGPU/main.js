// owns: boot, main loop, resize fit, input dispatch and wiring between sim, renderers and UI
// edit for: load-order wiring, shortcuts, adaptive quality, scene switching

const $ = id => document.getElementById(id);

const APP = {
	RIVER_CELL_PX: 4,
	RIVER_MARGIN: 12,
	START_SCENE: 'banks',
	START_MAP_VIEW: 'height',
	RIVER_DEFAULT_KEYS: [
		'terrainSeed', 'noise', 'tilt', 'spawnRate', 'shrinkSpeed',
		'riverGravity', 'inertia', 'bounce', 'wallPush', 'particleSpread',
		'spawnSpread', 'maxSpeed', 'maxParticles', 'tension', 'elasticity',
		'returnSpeed', 'friction', 'angleRate', 'erodeRate', 'depositRate',
		'sedimentCapacity', 'sourceSediment', 'bankErode', 'bankResistance',
		'helicalShift', 'bedSmooth', 'bankSlump', 'bedFloor', 'segCapacity',
		'shoreExchange', 'bedExchange', 'barHeight', 'bankDrift', 'bankUndercut',
	],

	stage: null,
	canvas: null,
	sim: null,
	gpu: null,
	ctx2d: null,
	ro: null,
	params: null,
	scene: 'banks',
	primary: 'add',
	savedPrimary: 'add',
	coarse: false,
	mapViewManual: false,
	touched: false,
	shift: false,
	seed: 0,
	copyTimer: 0,
	hintTimer: 0,
	raf: 0,
	last: 0,
	hudAt: 0,
	fps: 60,
	lite: false,
	slowFor: 0,
	fastFor: 0,
	drops: 0,
	alive: false,
	glassWant: false,
	glassOn: false,
	glassMode: 'live',

	view: { scale: 1, ox: 0, oy: 0, dpr: 1, w: 1, h: 1 },
	cursor: { x: 0, y: 0, inside: false },
	probe: { height: 0, ground: 0, delta: 0, gx: 0, gy: 0, mag: 0 },
	viewOpts: { dots: true, fill: true, mapView: 'height' },
	frameOpts: { dots: true, fill: true, mapView: 'height', lite: false, cursorX: 0, cursorY: 0, cursorShown: false },
	glassFrameOpts: { mapView: 'height' },
	pickScratch: { x: 0, y: 0, t: 0 },
	hud: {
		cells: 0, points: 0, junctions: 0, particles: 0, fps: 60,
		paused: false, hover: false, p: 1, gas: 0,
		height: 0, ground: 0, delta: 0, slope: 0, inRiver: false,
		eroded: 0, deposited: 0, bank: 0,
	},

	clamp(v, a, b) {
		return v < a ? a : v > b ? b : v;
	},

	fit() {
		const stage = APP.stage;
		const canvas = APP.canvas;
		if (!stage || !canvas) return;
		const r = stage.getBoundingClientRect();
		const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
		const cw = Math.max(1, Math.round(r.width * dpr));
		const ch = Math.max(1, Math.round(r.height * dpr));
		if (canvas.width !== cw) canvas.width = cw;
		if (canvas.height !== ch) canvas.height = ch;
		const v = APP.view;
		v.dpr = dpr;
		v.w = r.width;
		v.h = r.height;
		const sim = APP.sim;
		if (!sim) return;
		v.scale = Math.min(r.width / sim.W, r.height / sim.H);
		v.ox = (r.width - sim.W * v.scale) * 0.5;
		v.oy = (r.height - sim.H * v.scale) * 0.5;
	},

	build(which) {
		const stage = APP.stage;
		if (!stage) return;
		let W;
		let H;
		if (SIM.isRiverScene(which)) {
			// match the 128x256 main heightmap aspect so terrain gradients stay isotropic
			W = MAP.NX * APP.RIVER_CELL_PX + 2 * APP.RIVER_MARGIN;
			H = MAP.NY * APP.RIVER_CELL_PX + 2 * APP.RIVER_MARGIN;
		} else {
			const r = stage.getBoundingClientRect();
			const cw = Math.max(r.width, 240);
			const ch = Math.max(r.height, 240);
			const aspect = APP.clamp(cw / ch, 0.5, 2.4);
			const area = APP.clamp(cw * ch, 520000, 1250000);
			W = Math.round(Math.sqrt(area * aspect));
			H = Math.round(area / W);
		}
		APP.seed += 1;
		const sim = SIM.create(W, H, APP.params, APP.seed * 7919 + (Date.now() & 0xffff));
		sim.reset(which);
		APP.sim = sim;
		APP.cursor.inside = false;
		APP.fit();
	},

	onParam(key, value) {
		APP.params[key] = value;
		UI.syncParam(key, value);
		if ((key === 'terrainSeed' || key === 'noise' || key === 'tilt') && APP.sim && SIM.isRiverScene(APP.sim.scene)) {
			APP.sim.syncTerrain();
		}
	},

	onBumpSeed(delta) {
		APP.onParam('terrainSeed', Math.max(0, Math.round(APP.params.terrainSeed) + delta));
	},

	onResetRiverDefaults() {
		const fresh = SIM.defaultParams();
		if (APP.scene === 'banks') Object.assign(fresh, SIM.banksDefaults());
		else if (APP.scene === 'erosion') Object.assign(fresh, SIM.erosionDefaults());
		const keys = APP.RIVER_DEFAULT_KEYS;
		for (let i = 0; i < keys.length; i++) APP.params[keys[i]] = fresh[keys[i]];
		UI.syncParams(APP.params);
		if (APP.sim && SIM.isRiverScene(APP.sim.scene)) {
			APP.sim.syncTerrain(SIM.isErosionScene(APP.scene));
		}
	},

	isGalleryScene(id) {
		return id === 'gallery1' || id === 'gallery4' || id === 'gallery32';
	},

	isGlassOrbit() {
		return APP.glassOn && (APP.primary === 'orbit' || APP.isGalleryScene(APP.glassMode));
	},

	onScene(next) {
		if (APP.isGalleryScene(next)) {
			if (!APP.glassOn || typeof GLASS === 'undefined') return;
			APP.glassMode = next;
			APP.leave();
			if (APP.sim) APP.sim.gasMode = 0;
			if (APP.primary !== 'orbit') APP.savedPrimary = APP.primary;
			APP.primary = 'orbit';
			GLASS.setMode(next);
			UI.syncGlass(true, APP.scene, APP.glassMode);
			UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
			APP.drawFrame();
			return;
		}
		const wasGallery = APP.glassMode !== 'live';
		const prev = APP.scene;
		APP.glassMode = 'live';
		if (next !== prev && SIM.isRiverScene(next)) {
			const preset = next === 'banks'
				? SIM.banksDefaults()
				: next === 'erosion'
					? SIM.erosionDefaults()
					: SIM.riverFlowDefaults();
			Object.assign(APP.params, preset);
			if (next === 'river' && APP.viewOpts.mapView === 'delta') {
				APP.viewOpts.mapView = 'total';
			} else if (!APP.mapViewManual) {
				APP.viewOpts.mapView = SIM.isErosionScene(next) ? 'height' : 'total';
			}
		}
		APP.scene = next;
		if (!wasGallery || next !== prev) APP.build(next);
		if (APP.glassOn && typeof GLASS !== 'undefined') {
			if (wasGallery) GLASS.setMode('live');
			if (SIM.isRiverScene(next) && next !== 'lab' && APP.primary !== 'orbit' && APP.primary !== 'none') {
				APP.primary = 'orbit';
			}
			GLASS.frameScene(APP.sim);
		}
		UI.syncParams(APP.params);
		UI.syncScene(next, APP.viewOpts.mapView, APP.coarse);
		UI.syncGlass(APP.glassOn, next, APP.glassMode);
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(next));
		APP.refreshHud();
		if (APP.glassOn) APP.drawFrame();
	},

	onReset() {
		if (APP.glassOn && APP.isGalleryScene(APP.glassMode) && typeof GLASS !== 'undefined') {
			GLASS.resetCamera();
			APP.drawFrame();
			return;
		}
		APP.build(APP.scene);
		APP.refreshHud();
	},

	onPrimary(tool) {
		APP.primary = tool;
		if (tool !== 'orbit') APP.savedPrimary = tool;
		else {
			APP.leave();
			if (APP.sim) APP.sim.gasMode = 0;
		}
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
	},

	onMapView(view) {
		APP.mapViewManual = true;
		APP.viewOpts.mapView = view;
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
	},

	onDots(on) {
		APP.viewOpts.dots = !!on;
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
	},

	onFill(on) {
		APP.viewOpts.fill = !!on;
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
	},

	onGlass(on) {
		APP.glassWant = !!on;
		if (!APP.glassWant) {
			if (APP.glassOn && typeof GLASS !== 'undefined') GLASS.unmount();
			APP.glassOn = false;
			APP.glassMode = 'live';
			if (APP.primary === 'orbit') APP.primary = APP.savedPrimary || (APP.coarse ? 'none' : 'add');
			UI.syncScene(APP.scene, APP.viewOpts.mapView, APP.coarse);
			UI.syncGlass(false, APP.scene, 'live');
			UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
			APP.drawFrame();
			return;
		}
		APP.syncGlassMount();
	},

	syncGlassMount() {
		if (!APP.glassWant || APP.glassOn || typeof GLASS === 'undefined') return;
		if (!APP.gpu || APP.gpu.state !== 'ready') return;
		APP.leave();
		if (APP.sim) APP.sim.gasMode = 0;
		APP.glassOn = GLASS.mount({
			device: APP.gpu.device,
			ctx: APP.gpu.ctx,
			format: APP.gpu.format,
			canvas: APP.canvas,
			sim: APP.sim,
			panelHost: UI.refs.glassHost || null,
			canOrbit: () => APP.isGlassOrbit(),
		});
		if (APP.glassOn) {
			if (APP.primary !== 'orbit') APP.savedPrimary = APP.primary;
			APP.primary = 'orbit';
		} else {
			APP.glassWant = false;
		}
		UI.syncGlass(APP.glassOn, APP.scene, APP.glassMode);
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
		if (APP.glassOn) APP.drawFrame();
	},

	flashCopy(kind, text) {
		SNAPSHOT.copyText(text);
		UI.setCopied(kind);
		clearTimeout(APP.copyTimer);
		APP.copyTimer = setTimeout(() => UI.setCopied(null), 900);
	},

	onCopyParams() {
		if (!APP.sim) return;
		APP.flashCopy('params', SNAPSHOT.formatParameters(APP.sim, APP.viewOpts));
	},

	onCopyTopology() {
		if (!APP.sim) return;
		APP.flashCopy('topology', SNAPSHOT.formatTopology(APP.sim, APP.viewOpts));
	},

	markTouched() {
		if (APP.touched) return;
		APP.touched = true;
		UI.hideHint();
	},

	drawFrame() {
		const sim = APP.sim;
		if (!sim) return;
		if (APP.glassOn && typeof GLASS !== 'undefined') {
			APP.glassFrameOpts.mapView = APP.viewOpts.mapView;
			GLASS.frame(sim, APP.glassFrameOpts);
			return;
		}
		const c = APP.cursor;
		const vo = APP.viewOpts;
		const fo = APP.frameOpts;
		fo.dots = vo.dots;
		fo.fill = vo.fill;
		fo.mapView = vo.mapView;
		fo.lite = APP.lite;
		fo.cursorX = c.x;
		fo.cursorY = c.y;
		fo.cursorShown = c.inside;
		if (APP.gpu && APP.gpu.state === 'ready') APP.gpu.render(sim, APP.view, fo);
		else if (APP.ctx2d) RENDER.draw(APP.ctx2d, sim, APP.view, fo);
	},

	refreshHud() {
		const sim = APP.sim;
		if (!sim) return;
		const f = sim.hoverFace;
		const c = APP.cursor;
		const pr = APP.probe;
		const h = APP.hud;
		const isRiver = SIM.isRiverScene(sim.scene);
		const isErosion = SIM.isErosionScene(sim.scene) && !!sim.erosion;
		const isBanks = sim.scene === 'banks' && !!sim.banks;
		if (isRiver && f >= 0) sim.sampleTerrain(c.x, c.y, pr);
		h.cells = sim.stats.cells;
		h.points = sim.stats.points;
		h.junctions = sim.stats.junctions;
		h.particles = sim.particles.length;
		h.fps = Math.round(APP.fps);
		h.paused = !!APP.params.paused;
		h.hover = f >= 0;
		h.p = f >= 0 ? sim.fP[f] : 1;
		h.gas = f >= 0 ? sim.fgas[f] : 0;
		h.height = isRiver && f >= 0 ? pr.height : 0;
		h.ground = isRiver && f >= 0 ? pr.ground : 0;
		h.delta = isErosion && f >= 0 ? pr.delta : 0;
		h.slope = isRiver && f >= 0 ? pr.mag : 0;
		h.inRiver = isRiver && f >= 0 && sim.friver[f] === 1;
		h.eroded = isErosion ? sim.erosion.eroded : 0;
		h.deposited = isErosion ? sim.erosion.deposited : 0;
		h.bank = isBanks ? sim.banks.bankStored : 0;
		UI.updateHud(h, isRiver, isErosion, isBanks);
	},

	tick(now) {
		if (!APP.alive) return;
		const el = (now - APP.last) * 0.001;
		APP.last = now;
		if (APP.sim) {
			if (!(APP.glassOn && APP.isGalleryScene(APP.glassMode))) APP.sim.frame(el);
			APP.drawFrame();
			if (el > 0 && el < 0.5) {
				APP.fps += (1 / el - APP.fps) * 0.08;
				if (!APP.lite) {
					APP.slowFor = APP.fps < 40 ? APP.slowFor + el : 0;
					if (APP.slowFor > 1.5) {
						APP.lite = true;
						APP.drops++;
						APP.fastFor = 0;
					}
				} else if (APP.drops < 2) {
					APP.fastFor = APP.fps > 57 ? APP.fastFor + el : 0;
					if (APP.fastFor > 8) {
						APP.lite = false;
						APP.slowFor = 0;
					}
				}
			}
			if (now - APP.hudAt > 220) {
				APP.hudAt = now;
				APP.refreshHud();
			}
		}
		if (typeof requestAnimationFrame === 'function') APP.raf = requestAnimationFrame(APP.tick);
	},

	bumpBrush(delta) {
		APP.onParam('brushRadius', APP.clamp(APP.params.brushRadius + delta, 14, 90));
	},

	syncBrush() {
		const sim = APP.sim;
		const c = APP.cursor;
		if (sim && c.inside) sim.pointerAt(c.x, c.y, !APP.shift);
	},

	// once the pointer is on the canvas, keys belong to the simulation, not to the last-clicked control
	releaseFocus() {
		const a = document.activeElement;
		if (a && a !== document.body && typeof a.blur === 'function') a.blur();
	},

	place(e) {
		const sim = APP.sim;
		if (!sim) return null;
		const r = APP.canvas.getBoundingClientRect();
		let x;
		let y;
		if (APP.glassOn && typeof GLASS !== 'undefined') {
			if (APP.isGalleryScene(APP.glassMode)) return null;
			const hit = GLASS.pickGround(e.clientX - r.left, e.clientY - r.top, r.width, r.height, sim, APP.pickScratch);
			if (!hit) {
				APP.leave();
				return null;
			}
			x = hit.x;
			y = hit.y;
		} else {
			const v = APP.view;
			x = (e.clientX - r.left - v.ox) / v.scale;
			y = (e.clientY - r.top - v.oy) / v.scale;
		}
		const c = APP.cursor;
		c.x = x;
		c.y = y;
		c.inside = true;
		APP.shift = !!e.shiftKey;
		sim.pointerAt(x, y, !e.shiftKey);
		return sim;
	},

	leave() {
		APP.cursor.inside = false;
		if (APP.sim) APP.sim.pointerGone();
	},

	wireInput() {
		const canvas = APP.canvas;
		canvas.addEventListener('wheel', e => {
			if (APP.isGlassOrbit()) return;
			e.preventDefault();
			APP.bumpBrush(e.deltaY > 0 ? -3 : 3);
		}, { passive: false });
		canvas.addEventListener('pointerenter', APP.releaseFocus);
		canvas.addEventListener('pointermove', e => {
			if (APP.isGlassOrbit()) return;
			APP.place(e);
		});
		canvas.addEventListener('pointerdown', e => {
			APP.releaseFocus();
			APP.markTouched();
			if (APP.isGlassOrbit()) return;
			const sim = APP.place(e);
			if (!sim) return;
			if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(e.pointerId);
			if (SIM.isRiverScene(sim.scene) && sim.scene !== 'lab') return;
			const c = APP.cursor;
			if (e.button === 2 || (e.button === 0 && (e.altKey || e.ctrlKey))) {
				sim.gasMode = -1;
			} else if (e.button === 1) {
				e.preventDefault();
				sim.addBubble(c.x, c.y);
			} else if (e.button === 0) {
				if (APP.primary === 'add') sim.gasMode = 1;
				else if (APP.primary === 'sink') sim.gasMode = -1;
				else if (APP.primary === 'bubble') sim.addBubble(c.x, c.y);
			}
		});
		canvas.addEventListener('pointerup', e => {
			if (APP.isGlassOrbit()) return;
			if (APP.sim && e.buttons === 0) APP.sim.gasMode = 0;
			if (e.pointerType !== 'mouse') APP.leave();
		});
		canvas.addEventListener('pointercancel', () => {
			if (APP.isGlassOrbit()) return;
			if (APP.sim) APP.sim.gasMode = 0;
			APP.leave();
		});
		canvas.addEventListener('pointerleave', () => {
			if (APP.isGlassOrbit()) return;
			APP.leave();
		});
		canvas.addEventListener('contextmenu', e => e.preventDefault());
		canvas.addEventListener('auxclick', e => e.preventDefault());

		window.addEventListener('keydown', e => {
			const t = e.target;
			const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
			if (e.key === 'Shift') {
				APP.shift = true;
				APP.syncBrush();
				return;
			}
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			const k = e.key.toLowerCase();
			if (k === ' ' && !(t && t.tagName === 'BUTTON')) {
				e.preventDefault();
				APP.onParam('paused', !APP.params.paused);
			} else if (typing) {
				return;
			} else if (k === 'b') {
				if (!(APP.glassOn && APP.isGalleryScene(APP.glassMode)) && APP.sim && APP.cursor.inside) APP.sim.addBubble(APP.cursor.x, APP.cursor.y);
			} else if (k === 'r') {
				APP.onReset();
			} else if (k === '[') {
				APP.bumpBrush(-4);
			} else if (k === ']') {
				APP.bumpBrush(4);
			}
		});
		window.addEventListener('keyup', e => {
			if (e.key === 'Shift') {
				APP.shift = false;
				APP.syncBrush();
			}
		});
		window.addEventListener('blur', () => {
			APP.shift = false;
			if (APP.sim) APP.sim.gasMode = 0;
		});
	},

	boot() {
		APP.stage = $('stage');
		APP.canvas = $('canv');
		if (!APP.stage || !APP.canvas) return;
		APP.coarse = typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
		APP.primary = APP.coarse ? 'none' : 'add';
		APP.savedPrimary = APP.primary;
		APP.scene = APP.START_SCENE;
		APP.viewOpts.mapView = APP.START_MAP_VIEW;
		APP.params = Object.assign(SIM.defaultParams(), SIM.banksDefaults());

		UI.mount({
			onParam: APP.onParam,
			onBumpSeed: APP.onBumpSeed,
			onResetRiverDefaults: APP.onResetRiverDefaults,
			onScene: APP.onScene,
			onReset: APP.onReset,
			onPrimary: APP.onPrimary,
			onMapView: APP.onMapView,
			onDots: APP.onDots,
			onFill: APP.onFill,
			onGlass: APP.onGlass,
			onCopyParams: APP.onCopyParams,
			onCopyTopology: APP.onCopyTopology,
		});
		APP.build(APP.scene);
		UI.syncParams(APP.params);
		UI.syncScene(APP.scene, APP.viewOpts.mapView, APP.coarse);
		UI.syncView(APP.viewOpts.mapView, APP.primary, APP.viewOpts.dots, APP.viewOpts.fill, SIM.isErosionScene(APP.scene));
		APP.glassWant = typeof GLASS !== 'undefined' && GLASS.wantFromLocation();
		UI.syncGlass(false, APP.scene, 'live');
		APP.refreshHud();

		APP.alive = true;
		APP.gpu = WEBGPU.create(APP.canvas);
		APP.gpu.ready.then(ok => {
			if (!APP.alive) return;
			if (ok) {
				if (APP.glassWant) APP.syncGlassMount();
				return;
			}
			APP.glassWant = false;
			UI.syncGlass(false, APP.scene, 'live');
			APP.ctx2d = APP.canvas.getContext('2d');
			APP.drawFrame();
		});

		if (typeof ResizeObserver === 'function') {
			APP.ro = new ResizeObserver(APP.fit);
			APP.ro.observe(APP.stage);
		} else if (typeof window !== 'undefined') {
			window.addEventListener('resize', APP.fit);
		}
		APP.wireInput();
		APP.hintTimer = setTimeout(APP.markTouched, 12000);
		APP.last = typeof performance !== 'undefined' ? performance.now() : Date.now();
		if (typeof requestAnimationFrame === 'function') APP.raf = requestAnimationFrame(APP.tick);
	},

	destroy() {
		APP.alive = false;
		if (APP.glassOn && typeof GLASS !== 'undefined') GLASS.unmount();
		APP.glassOn = false;
		APP.glassWant = false;
		APP.glassMode = 'live';
		if (APP.gpu) APP.gpu.destroy();
		if (APP.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(APP.raf);
		if (APP.ro) APP.ro.disconnect();
		clearTimeout(APP.hintTimer);
		clearTimeout(APP.copyTimer);
	},
};

if (typeof document !== 'undefined') APP.boot();
if (typeof module !== 'undefined') module.exports = APP;
