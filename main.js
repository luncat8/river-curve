// owns: boot, tab/panel wiring, pointer tools, clipboard paste and overlay/dig glue
// edit for: load order, boot, control wiring, draw/paste interactions

const $ = id => document.getElementById(id);

const APP = {
	map: null,
	path: null,
	seed: 7,
	depth: 0.05,
	noise: 0.1,
	noiseScale: 16,
	wrapX: false,
	wrapY: false,
	tilt: 0.2,
	// inlet row as a fraction of map height: keeps source off top border
	SOURCE_DROP: 0.2,
	recycle: false,
	stepOptions: { recycle: false },
	presets: {
		curved: { amplitude: 16, wavelength: 120 },
		wave: { amplitude: 0, wavelength: 120, drop: 0.08, noise: 0, seedAmplitude: 0, baseQ: 0.01, stepQ: 0.06, view: 'q', banks: true },
		cross: { shape: 'cross', noise: 0, seedAmplitude: 0 },
		rings: { shape: 'rings', noise: 0, seedAmplitude: 0 },
		mesh: { shape: 'mesh', noise: 0, baseHeight: 0.5, seedAmplitude: 0, wrapX: true, wrapY: true, view: 'q', banks: true, discharges: [0.01, 0.02, 0.01, 0.16] },
	},
	sceneId: (typeof window !== 'undefined' && window.RIVER_PRESET) || 'default',
	sizeId: '64x128',
	scene: { map: null, river: null, shore: null, dt: 0.25, depth: 0.05, overlay: null, strokes: null, current: null },
	speed: 1,
	paused: false,
	steps: 0,
	frameId: 0,
	lastTime: 0,
	lastDataTime: 0,
	accumulator: 0,
	dt: 0.25,
	STEPS_PER_SECOND: 60,
	maxStepsPerFrame: 32,
	tool: 'inspect',
	pasted: null,
	strokes: [],
	current: null,
	drawing: false,
	dragNode: null,
	inlet: null,
	outlet: null,
	pinnedNodes: false,
	law: 'repo',
	compare: false,
	vSrc: 'auto',
	brushW: 4,
	kc: 2,
	bendLoss: 0.5,
	overlay: null,
	pasteBadge: null,
	sources: [],
	lastSource: null,
};

function activeRiver() {
	return APP.pasted ? APP.pasted.river : APP.scene.river;
}

function activeMap() {
	return APP.pasted ? APP.pasted.map : APP.map;
}

function needsOverlay() {
	return APP.strokes.length > 0 ||
		APP.pinnedNodes ||
		APP.tool === 'inlet' ||
		APP.tool === 'outlet' ||
		RENDER.riverView === 'dq';
}

function isLiveSpring(river, reach) {
	if (!reach || !river || !reach.samples || !reach.samples.length) return false;
	if (river.reaches.indexOf(reach) < 0) return false;
	return typeof FLOWGRAPH !== 'undefined' ? FLOWGRAPH.isSpring(reach) : !reach.closed && !reach.cutFirst && RIVER.sourceIndex(reach) === 0;
}

// a source record is keyed by its head station: topology cuts move stations
// between reach objects, so resolve through the station when the reach moved on
function resolveSource(rec) {
	const river = activeRiver();
	if (!rec || !river || !river.reaches) return null;
	if (isLiveSpring(river, rec.reach)) return rec.reach;
	for (let i = 0; i < river.reaches.length; i++) {
		const reach = river.reaches[i];
		if (reach.samples.indexOf(rec.station) >= 0 && isLiveSpring(river, reach)) {
			rec.reach = reach;
			return reach;
		}
	}
	return null;
}

// the Source Q slider's reach: the last one added while it still springs,
// else the newest remaining source, else the river's first spring
function sliderTarget() {
	const river = activeRiver();
	if (!river || !river.reaches) return null;
	const last = resolveSource(APP.lastSource);
	if (last) return last;
	for (let i = APP.sources.length - 1; i >= 0; i--) {
		const r = resolveSource(APP.sources[i]);
		if (r) return r;
	}
	for (let i = 0; i < river.reaches.length; i++) if (isLiveSpring(river, river.reaches[i])) return river.reaches[i];
	return null;
}

function currentQ() {
	const t = sliderTarget();
	return t && t.discharge > 0 ? t.discharge : RIVER.DISCHARGE;
}

// Source tool: click a spring head to remove it, click elsewhere to add one there;
// the newest source becomes the Source Q slider's reach. A click near an existing
// reach head reuses that reach instead of digging a parallel channel.
function toggleSourceAt(w, px, py, fit) {
	if (APP.pasted) return;
	const map = APP.map;
	const river = APP.scene.river;
	if (!map || !river || !river.reaches) return;
	const grab = typeof NETWORK !== 'undefined' ? NETWORK.NODE_GRAB_PX : 18;
	const headPt = reach => {
		const h = reach.samples[RIVER.sourceIndex(reach)];
		return { x: map.wrapX ? MAP.mod(h.x, map.nx) : h.x, y: map.wrapY ? MAP.mod(h.y, map.ny) : h.y };
	};
	const syncSlider = () => { if (typeof UI !== 'undefined') UI.setSliderValue('discharge', (sliderTarget() || {}).discharge || 0); };
	// a source dragged to zero keeps its marker, so it stays clickable: a registered
	// source is removable at any Q, an unregistered spring is raised and registered
	const registered = new Set();
	for (const rec of APP.sources) {
		const reach = resolveSource(rec);
		if (reach) registered.add(reach);
	}
	let off = null;
	let offD = Infinity;
	for (const reach of river.reaches) {
		if (!isLiveSpring(river, reach)) continue;
		if (!(reach.discharge > 0) && !registered.has(reach)) continue;
		const pt = headPt(reach);
		const d = Math.hypot(fit.x + pt.x * fit.scale - px, fit.y + pt.y * fit.scale - py);
		if (d < offD) { offD = d; off = reach; }
	}
	if (off && offD <= grab) {
		// removing a source stops its inflow; the reach keeps its water and dries gradually
		RIVER.setReachQ(map, off, 0);
		APP.sources = APP.sources.filter(rec => resolveSource(rec) !== off && rec.reach !== off);
		if (resolveSource(APP.lastSource) === off || (APP.lastSource && APP.lastSource.reach === off)) APP.lastSource = APP.sources.length ? APP.sources[APP.sources.length - 1] : null;
		syncSlider();
		return;
	}
	const q = currentQ();
	let head = null;
	let hd = Infinity;
	for (const reach of river.reaches) {
		if (reach.closed || !reach.samples.length) continue;
		const h = reach.samples[RIVER.sourceIndex(reach)];
		const d = Math.hypot(MAP.deltaX(map, h.x - w.x), MAP.deltaY(map, h.y - w.y));
		if (d < hd) { hd = d; head = reach; }
	}
	const register = reach => {
		const station = reach.samples[RIVER.sourceIndex(reach)];
		APP.sources = APP.sources.filter(rec => rec.reach !== reach && rec.station !== station);
		const rec = { reach, station };
		APP.sources.push(rec);
		APP.lastSource = rec;
		syncSlider();
	};
	if (head && hd <= 2.5) {
		RIVER.setReachQ(map, head, q);
		register(head);
		return;
	}
	const cells = BED.generate(map, w.x, w.y, RIVER.BAND, BED.digToLower);
	if (!cells || cells.length < 2) return;
	const created = RIVER.create(map, cells);
	const reach = created.reaches[0];
	// a clicked-in source starts dry: its water arrives from the head as a wave, it is
	// not seeded full along the traced channel
	for (const s of reach.samples) { s.vol = 0; s.q = 0; s.qBase = 0; }
	for (let i = 0; i < created.reaches.length; i++) river.reaches.push(created.reaches[i]);
	WATER.seedSediment(created, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT);
	RIVER.setReachQ(map, reach, q);
	// the dig and the seeded load are new mass: re-baseline the ledger here
	WATER.ledgerStart(map, river);
	register(reach);
}

function currentN() {
	const r = activeRiver();
	const first = r && r.reaches && r.reaches[0];
	return first && first.roughness > 0 ? first.roughness : RIVER.ROUGHNESS;
}

function rebuildOverlay(autoPlace) {
	if (typeof NETWORK === 'undefined' || !needsOverlay()) {
		if (!APP.pinnedNodes) { APP.inlet = null; APP.outlet = null; }
		APP.overlay = null;
		APP.scene.overlay = null;
		return;
	}
	const river = activeRiver();
	const map = activeMap();
	if (!river || !map) { APP.overlay = null; APP.scene.overlay = null; return; }
	if (autoPlace && (!APP.inlet || !APP.outlet)) {
		const pts = NETWORK.autoNodes(river, APP.strokes);
		if (pts) {
			if (!APP.inlet) APP.inlet = pts.inlet;
			if (!APP.outlet) APP.outlet = pts.outlet;
		}
	}
	const fit = RENDER.fit(map);
	const items = NETWORK.buildItems(river, APP.strokes);
	const opts = NETWORK.defaultOpts(fit.scale, map.depth || APP.depth, currentN(), APP.kc, APP.bendLoss);
	const graph = NETWORK.buildGraph(items, APP.inlet, APP.outlet, opts);
	let sol = null;
	let solAlt = null;
	let solDraw = null;
	let solRepo = null;
	if (graph.ok) {
		const q = currentQ();
		const d = map.depth || APP.depth;
		const needBoth = APP.compare || RENDER.riverView === 'dq';
		sol = NETWORK.solve(graph, APP.law, q, d);
		const altLaw = APP.law === 'repo' ? 'draw' : 'repo';
		solAlt = needBoth ? NETWORK.solve(graph, altLaw, q, d) : null;
		solDraw = APP.law === 'draw' ? sol : solAlt;
		solRepo = APP.law === 'repo' ? sol : solAlt;
	}
	APP.overlay = {
		active: true,
		graph,
		sol,
		solAlt,
		solDraw,
		solRepo,
		law: APP.law,
		vSrc: APP.vSrc,
		inlet: APP.inlet,
		outlet: APP.outlet,
	};
	APP.scene.overlay = APP.overlay;
}

function draw() {
	APP.scene.map = activeMap();
	APP.scene.river = activeRiver();
	APP.scene.shore = MODE.geometry();
	APP.scene.dt = APP.dt;
	APP.scene.depth = APP.scene.map ? (APP.scene.map.depth || APP.depth) : APP.depth;
	APP.scene.overlay = MODE.active === 'central-line' ? APP.overlay : null;
	APP.scene.strokes = MODE.active === 'central-line' ? APP.strokes : null;
	APP.scene.current = MODE.active === 'central-line' ? APP.current : null;
	RENDER.draw(APP.scene);
	if (APP.pasted) {
		APP.scene.map = APP.map;
		APP.scene.river = APP.pasted.liveRiver;
	}
}

function renderDataTab(force) {
	if (!force && UI.activeTab !== 'data') return;
	const box = UI.rows.get('dataPane');
	if (!box || typeof BALANCE === 'undefined') return;
	const river = activeRiver();
	const fmt = v => BALANCE.fmt(v);
	const view = RENDER.riverView;
	const bm = BALANCE.MODES[view] || null;
	let html = '';

	const shores = !!MODE.geometry();
	if (shores) {
		html += '<div class="kv-grid">';
		for (const [label, value] of SHOREMETRICS.stats(APP.map, view, fmt)) html += `<div><b>${label}</b>${value}</div>`;
		html += '</div>';
	} else if (river) {
		const reaches = river.reaches || [];
		const remnants = river.remnants || [];
		let closed = 0;
		let samplesN = 0;
		let wSum = 0;
		let vSum = 0;
		let q0 = 0;
		let qEnd = 0;
		for (let r = 0; r < reaches.length; r++) {
			if (reaches[r].closed) closed++;
			const sm = reaches[r].samples || [];
			if (r === 0 && sm.length) {
				q0 = Number.isFinite(sm[0].q) ? sm[0].q : (reaches[r].discharge || 0);
				qEnd = Number.isFinite(sm[sm.length - 1].q) ? sm[sm.length - 1].q : q0;
			}
			for (let i = 0; i < sm.length; i++) {
				samplesN++;
				wSum += sm[i].w || 0;
				vSum += sm[i].speed || 0;
			}
		}
		html += '<div class="kv-grid">';
		html += `<div><b>Source</b>${river.pasted ? 'Pasted snapshot' : `Live · step ${APP.steps}`}</div>`;
		html += `<div><b>Reaches</b>${reaches.length} (${closed} closed, ${remnants.length} rem)</div>`;
		html += `<div><b>Samples</b>${samplesN}</div>`;
		html += `<div><b>Q in → out</b>${fmt(q0)} → ${fmt(qEnd)}</div>`;
		html += `<div><b>Mean w / v</b>${samplesN ? fmt(wSum / samplesN) : '—'} / ${samplesN ? fmt(vSum / samplesN) : '—'}</div>`;
		if (typeof WATER !== 'undefined' && WATER.amountReconcile) {
			const amt = WATER.amountReconcile(river);
			html += `<div><b>Water in/out</b>${fmt(amt.spring)} / ${fmt(amt.exported)}</div>`;
			html += `<div><b>Water stored</b>${fmt(amt.stored)}</div>`;
			html += `<div><b>Water residual</b>${fmt(amt.residual)}</div>`;
		}
		html += '</div>';
	}

	if (bm && !shores) {
		const ov = APP.overlay && APP.overlay.active ? APP.overlay : null;
		const sets = ov && ov.graph.edges.length
			? ov.graph.edges.map(e => e.factors)
			: RENDER.reachFactors;
		const sum = BALANCE.summary(sets, bm.field);
		html += '<div class="kv-grid">';
		html += `<div><b>${bm.label}</b>${sum.count ? `${sum.min.toFixed(3)} … ${sum.max.toFixed(3)}` : '—'}</div>`;
		html += `<div><b>v_eq / v src</b>${fmt(sum.vEq)} / ${APP.vSrc}</div>`;
		html += `<div><b>&lt; 1 erode</b>${sum.erodePct.toFixed(0)}%</div>`;
		if (bm.cmax > 1) html += `<div><b>&gt; 1 deposit</b>${sum.depPct.toFixed(0)}%</div>`;
		html += '</div>';
		html += '<p class="note">Offline balance budgets E/D are pre-terrain (no heightmap bank-wall cap).</p>';
	}

	const ov = !shores && APP.overlay && APP.overlay.active ? APP.overlay : null;
	if (ov && ov.graph && ov.sol && typeof NETWORK !== 'undefined') {
		const g = ov.graph;
		const sol = ov.sol;
		const alt = ov.solAlt;
		const active = [];
		for (let ei = 0; ei < g.edges.length; ei++) if (g.edges[ei].active) active.push(ei);
		const inInfo = NETWORK.nodeCurrents(g, sol, alt, g.nIn);
		const outInfo = NETWORK.nodeCurrents(g, sol, alt, g.nOut);
		let maxDq = 0;
		if (ov.solDraw && ov.solRepo) {
			for (const ei of active) {
				const d = Math.abs(ov.solRepo.Q[ei] - ov.solDraw.Q[ei]);
				if (d > maxDq) maxDq = d;
			}
		}
		html += '<div class="kv-grid" style="margin-top:8px;">';
		html += `<div><b>Head H (${ov.law})</b>${fmt(sol.Hin)}</div>`;
		html += `<div><b>Nodes / X</b>${g.junctionNames.size} junc / ${g.interCount} X</div>`;
		html += `<div><b>Q in / out</b>${fmt(inInfo.sumOut)} / ${fmt(outInfo.sumIn)}</div>`;
		if (alt) html += `<div><b>Max |ΔQ|</b>${fmt(maxDq)}</div>`;
		html += '</div>';

		const balField = bm ? bm.field : 'net';
		html += '<div class="data-table-wrap"><table class="data-tbl"><thead><tr><th>Ch</th><th>Dir</th><th>L</th><th>W</th><th>Q</th><th>%</th><th>v</th>';
		if (alt) html += '<th>ΔQ</th>';
		html += `<th>${bm ? balField : 'Bal'}</th></tr></thead><tbody>`;
		for (const ei of active) {
			const e = g.edges[ei];
			const dir = e.selfLoop ? 'loop' : sol.dir[ei]
				? `${NETWORK.nodeName(g, sol.dir[ei][0])}→${NETWORK.nodeName(g, sol.dir[ei][1])}` : '—';
			html += `<tr><td><b>${e.name}</b></td><td>${dir}</td><td>${fmt(e.L)}</td><td>${fmt(e.W)}</td><td>${fmt(sol.Q[ei])}</td><td>${(100 * sol.share[ei]).toFixed(0)}</td><td>${fmt(sol.v[ei])}</td>`;
			if (alt && ov.solDraw && ov.solRepo) html += `<td>${BALANCE.fmtSigned(ov.solRepo.Q[ei] - ov.solDraw.Q[ei])}</td>`;
			const mv = e.factors ? BALANCE.mean(e.factors[balField], e.factors.n) : null;
			html += `<td>${mv !== null ? `<span class="dot" style="background:${BALANCE.color(mv)}"></span>${mv.toFixed(2)}` : '—'}</td></tr>`;
		}
		html += '</tbody></table></div>';

		const dead = [];
		for (let si = 0; si < APP.strokes.length; si++) {
			if (!active.some(ei => g.edges[ei].origin === 'drawn' && g.edges[ei].sourceIndex === si)) dead.push(`S${si + 1}`);
		}
		if (dead.length) html += `<p class="warn">Disconnected stroke(s): ${dead.join(', ')}.</p>`;
		const zeroQ = Math.max(1e-12, sol.Qt * 1e-7);
		const zeroN = active.filter(ei => sol.Q[ei] <= zeroQ).length;
		if (zeroN) html += `<p class="note">${zeroN} edge(s) carry zero flow (dead ends or loops).</p>`;
	} else if (APP.strokes.length) {
		html += '<p class="warn">No connected path joins inlet and outlet yet. Adjust markers or click Auto nodes in Draw.</p>';
	} else {
		html += '<p class="note">Select the Draw tool (or choose ΔQ) to build a channel flow table with IN/OUT junction splits.</p>';
	}
	box.innerHTML = html;
}

function syncPasteUI() {
	const on = !!APP.pasted;
	const btn = UI.rows.get('io-live');
	if (btn) btn.style.display = on ? 'block' : 'none';
	if (APP.pasteBadge) APP.pasteBadge.style.display = on ? 'flex' : 'none';
}

function clearPasted() {
	if (!APP.pasted) return;
	APP.scene.river = APP.pasted.liveRiver;
	APP.scene.map = APP.map;
	APP.pasted = null;
	APP.inlet = null;
	APP.outlet = null;
	APP.pinnedNodes = false;
	syncPasteUI();
}

function setPaused(paused) {
	APP.paused = !!paused;
	APP.lastTime = 0;
	const btns = UI.rows.get('playback');
	if (btns && btns[0]) btns[0].textContent = APP.paused ? 'Play' : 'Pause';
}

function setTool(tool) {
	APP.tool = tool;
	UI.setSegmentValue('tool', tool);
	const canvas = $('canv');
	if (canvas) canvas.style.cursor = tool === 'inspect' ? 'default' : 'crosshair';
	if (tool === 'inlet' || tool === 'outlet') {
		rebuildOverlay(true);
		draw();
	} else if (!needsOverlay() && APP.overlay) {
		rebuildOverlay(false);
		draw();
	}
}

function advance() {
	if (APP.pasted) clearPasted();
	if (!APP.scene.river) return;
	APP.stepOptions.recycle = APP.recycle;
	if (!MODE.step(APP.map, APP.scene.river, APP.dt, WATER.DN_MAX, APP.stepOptions)) return;
	APP.steps++;
}

function setSolverMode(id) {
	if (!MODE.select(id, APP.map, APP.scene.river, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT)) return;
	APP.lastTime = 0;
	APP.accumulator = 0;
	UI.setSegmentValue('solver-mode', MODE.active);
	offerViews();
	const note = UI.rows.get('mode-note');
	if (note) note.textContent = MODE.note();
	if (MODE.stepping()) startLoop();
	else if (APP.frameId && typeof cancelAnimationFrame === 'function') {
		cancelAnimationFrame(APP.frameId);
		APP.frameId = 0;
	}
	draw();
}

// views differ by mode; one the new mode cannot show gives way to the net balance
function offerViews() {
	const shores = MODE.active === 'two-shores';
	UI.setColorItems(id => BALANCE.offered(id, MODE.active), id => shores ? SHOREMETRICS.describe(id) : BALANCE.DESC[id]);
	if (!BALANCE.offered(RENDER.riverView, MODE.active)) RENDER.setRiverView('bal_net');
	UI.setColorView(RENDER.riverView);
}

function mapSize() {
	return MAP.SIZES[APP.sizeId] || MAP.SIZES['64x128'];
}

function setMapSize(id) {
	if (!MAP.SIZES[id]) return;
	APP.sizeId = id;
	buildWorld();
	rebuildOverlay(true);
	draw();
	renderDataTab(false);
}

function setScene(id) {
	if (id !== 'default' && !APP.presets[id]) return;
	APP.sceneId = id;
	const preset = APP.presets[id] || null;
	if (preset && preset.view && typeof RENDER !== 'undefined') {
		RENDER.setRiverView(preset.view);
		if (typeof UI !== 'undefined') offerViews();
	}
	if (preset && preset.banks && typeof RENDER !== 'undefined') {
		RENDER.setLayer('banks', true);
		if (typeof UI !== 'undefined') UI.setCheckboxValue('layer-banks', true);
	}
	if (preset && preset.wrapX !== undefined) {
		APP.wrapX = preset.wrapX;
		if (typeof UI !== 'undefined') UI.setCheckboxValue('wrap-x', preset.wrapX);
	}
	if (preset && preset.wrapY !== undefined) {
		APP.wrapY = preset.wrapY;
		if (typeof UI !== 'undefined') UI.setCheckboxValue('wrap-y', preset.wrapY);
	}
	buildWorld();
	rebuildOverlay(true);
	draw();
	renderDataTab(false);
}

function syncWrap() {
	if (APP.map) { APP.map.wrapX = APP.wrapX; APP.map.wrapY = APP.wrapY; }
	if (APP.pasted && APP.pasted.map) { APP.pasted.map.wrapX = APP.wrapX; APP.pasted.map.wrapY = APP.wrapY; }
	RIVER.WRAP_X = APP.wrapX;
	RIVER.WRAP_Y = APP.wrapY;
}

// the circular control is the single owner of the ramp; its vertical component drives
// the Y-lap and its lateral component tilts the stored tile, live, with no terrain rebuild
function applyGravity() {
	const map = APP.map;
	const tilt = MAP.gravity.dy * MAP.TILT_MAX || 0;
	const gravX = -MAP.gravity.dx * MAP.TILT_LATERAL || 0;
	UI.setDial('gravity', MAP.gravity);
	if (map.tilt === tilt && map.gravX === gravX && APP.tilt === tilt) return;
	map.tilt = tilt;
	map.gravX = gravX;
	APP.tilt = tilt;
	for (const reach of APP.scene.river.reaches) RIVER.refresh(map, reach, false);
	if (APP.pasted && APP.pasted.map) MAP.applyGravity(APP.pasted.map);
}

// turning an axis off clamps unwrapped stations back inside the border; footprints rebuild with the live river
function refreshWrapped(map, river) {
	if (!map || !river) return;
	RIVER.ensureWrap(map, river);
	for (const reach of (river.reaches || [])) RIVER.refresh(map, reach, false);
}

function applyWrap() {
	syncWrap();
	const map = activeMap();
	const river = activeRiver();
	if (map && river && !APP.wrapY) RIVER.ensureWrap(map, river);
	if (map && river) {
		const lists = (river.reaches || []).concat(river.remnants || []);
		for (const item of lists) {
			for (const s of (item.samples || [])) {
				if (!APP.wrapX) s.x = s.x < 0 ? 0 : s.x > map.nx - 1 ? map.nx - 1 : s.x;
				if (!APP.wrapY) s.y = s.y < 0 ? 0 : s.y > map.ny - 1 ? map.ny - 1 : s.y;
			}
		}
	}
	refreshWrapped(APP.map, APP.scene.river);
	if (river && river !== APP.scene.river) refreshWrapped(map, river);
}

function buildWorld() {
	clearPasted();
	APP.strokes = [];
	APP.current = null;
	APP.inlet = null;
	APP.outlet = null;
	APP.pinnedNodes = false;
	APP.sources = [];
	APP.lastSource = null;
	const sz = mapSize();
	const preset = APP.presets[APP.sceneId] || null;
	const noise = preset && preset.noise !== undefined ? preset.noise : APP.noise;
	const drop = preset && preset.drop !== undefined ? preset.drop : APP.SOURCE_DROP;
	// the source sits at the uphill end of the row: a ramp falling the other way starts low
	const fromTop = APP.tilt < 0 ? 1 - drop : drop;
	APP.map = MAP.create(APP.depth, sz.nx, sz.ny);
	MAP.applyGravity(APP.map);
	APP.tilt = APP.map.tilt;
	syncWrap();
	const noiseScale = preset && preset.noiseScale !== undefined ? preset.noiseScale : APP.noiseScale;
	MAP.generate(APP.map, APP.seed, noise, noiseScale);
	if (preset && preset.baseHeight) {
		for (let i = 0; i < APP.map.heights.length; i++) APP.map.heights[i] += preset.baseHeight;
	}
	let shapePaths = null;
	if (preset && preset.shape) {
		shapePaths = preset.shape === 'rings' ? BED.ringPaths(APP.map) : preset.shape === 'mesh' ? BED.meshPaths(APP.map) : BED.crossPaths(APP.map);
		APP.path = shapePaths[0];
		for (let p = 0; p < shapePaths.length; p++) BED.dig(APP.map, shapePaths[p], RIVER.BAND);
	} else if (preset) {
		const amp = preset.amplitude * (sz.nx / MAP.NX);
		const wave = preset.wavelength * (sz.ny / MAP.NY);
		APP.path = BED.curvePath(APP.map, amp, wave, fromTop, BED.digToLower);
		BED.dig(APP.map, APP.path, RIVER.BAND);
	} else {
		APP.path = BED.generate(APP.map, APP.map.nx >> 1, Math.round((APP.map.ny - 1) * fromTop), RIVER.BAND, BED.digToLower);
	}
	APP.scene.map = APP.map;
	const prevSeedAmp = RIVER.SEED_AMPLITUDE;
	if (preset && preset.seedAmplitude !== undefined) RIVER.SEED_AMPLITUDE = preset.seedAmplitude;
	try {
		if (shapePaths) {
			const combined = { reaches: [] };
			for (let p = 0; p < shapePaths.length; p++) {
				const one = RIVER.create(APP.map, shapePaths[p]);
				for (let r = 0; r < one.reaches.length; r++) {
					const reach = one.reaches[r];
					if (preset.discharges && preset.discharges[p] !== undefined) {
						reach.discharge = preset.discharges[p];
						RIVER.seedSections(APP.map, reach);
						LAW.updateReach(reach);
					}
					// scene shapes are exact: a uniform channel width keeps the join
					// geometry testable instead of following local slope spikes
					for (let i = 0; i < reach.samples.length; i++) {
						const sample = reach.samples[i];
						sample.w = 2;
						sample.wRef = 2;
						sample.wExcess = 0;
					}
					if (preset.discharges && preset.discharges[p] !== undefined) {
						RIVER.setReachQ(APP.map, reach, reach.discharge);
					} else {
						// a self-meeting path grades its own head away at the seam, so a
						// zero-head ring gets the source discharge directly and still runs
						const last = reach.samples.length - 1;
						if (reach.samples[0].wl <= reach.samples[last].wl) {
							for (let i = 0; i < reach.samples.length; i++) {
								const sample = reach.samples[i];
								sample.q = reach.discharge;
								sample.qBase = reach.discharge;
								sample.qRef = reach.discharge;
							}
						}
					}
					RIVER.buildFootprints(APP.map, reach);
					combined.reaches.push(reach);
				}
			}
			APP.scene.river = combined;
			if (preset.discharges) {
				RIVER.resolveTopology(APP.map, combined);
				FLOWGRAPH.route(APP.map, combined);
			}
		} else {
			APP.scene.river = RIVER.create(APP.map, APP.path);
		}
	} finally {
		RIVER.SEED_AMPLITUDE = prevSeedAmp;
	}
	const r0 = APP.scene.river.reaches[0];
	if (r0 && preset && preset.baseQ !== undefined) {
		r0.discharge = preset.baseQ;
		RIVER.seedSections(APP.map, r0);
		LAW.updateReach(r0);
	}
	if (r0 && preset && preset.stepQ !== undefined) {
		RIVER.setReachQ(APP.map, r0, preset.stepQ);
	}
	if (r0 && typeof UI !== 'undefined') UI.setSliderValue('discharge', r0.discharge);
	WATER.seedSediment(APP.scene.river, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT);
	WATER.ledgerStart(APP.map, APP.scene.river);
	APP.sources = [];
	APP.lastSource = null;
	APP.steps = 0;
	APP.accumulator = 0;
	MODE.refresh(APP.map, APP.scene.river, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT);
}

function digDrawnIntoSim(button) {
	if (!BED.digToLower) { flashButton(button, 'Dig rule off'); return false; }
	if (!APP.strokes.length) { flashButton(button, 'Draw first'); return false; }
	const stroke = APP.strokes[APP.strokes.length - 1];
	if (!stroke.pts || stroke.pts.length < 2) return false;
	const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
	const px = new Float64Array(stroke.pts.length);
	const py = new Float64Array(stroke.pts.length);
	for (let i = 0; i < stroke.pts.length; i++) {
		px[i] = clamp(stroke.pts[i].x, 1, APP.map.nx - 2);
		py[i] = clamp(stroke.pts[i].y, 1, APP.map.ny - 2);
	}
	const raw = RIVER.resample(px, py, stroke.pts.length);
	if (raw.n < 2) { flashButton(button, 'Too short'); return false; }
	for (let pass = 0; pass < RIVER.SMOOTH_PASSES; pass++) {
		RIVER.smoothArray(raw.x);
		RIVER.smoothArray(raw.y);
	}
	const fixed = RIVER.resample(raw.x, raw.y, raw.n);
	if (fixed.n < 2) { flashButton(button, 'Too short'); return false; }
	const nextMap = MAP.create(APP.depth, APP.map.nx, APP.map.ny);
	nextMap.tilt = APP.tilt;
	nextMap.gravX = APP.map.gravX;
	MAP.generate(nextMap, APP.seed, APP.noise, APP.noiseScale);
	const cells = BED.stopAtPit(nextMap, NETWORK.polylineToCells(nextMap, stroke.pts), BED.digToLower);
	if (cells.length < 2) { flashButton(button, 'Too short'); return false; }
	clearPasted();
	APP.map = nextMap;
	syncWrap();
	RIVER.MAP_NX = nextMap.nx;
	RIVER.MAP_NY = nextMap.ny;
	BED.dig(APP.map, cells, RIVER.BAND);

	const samples = new Array(fixed.n);
	for (let i = 0; i < fixed.n; i++) samples[i] = RIVER.section(fixed.x[i], fixed.y[i]);
	const reach = { samples, path: cells, roughness: RIVER.ROUGHNESS, discharge: RIVER.DISCHARGE, inletAt: 0 };
	if (samples.length) samples[0].inlet = true;
	RIVER.seedSections(APP.map, reach);
	CURVE.updateCurvature(samples);
	LAW.updateReach(reach);

	APP.path = cells;
	APP.scene.map = APP.map;
	APP.scene.river = { reaches: [reach] };
	WATER.seedSediment(APP.scene.river, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT);
	WATER.ledgerStart(APP.map, APP.scene.river);
	APP.steps = 0;
	APP.accumulator = 0;
	APP.sources = [];
	APP.lastSource = null;
	if (typeof UI !== 'undefined') UI.setSliderValue('discharge', reach.discharge);
	APP.strokes = [];
	APP.current = null;
	APP.inlet = null;
	APP.outlet = null;
	APP.pinnedNodes = false;
	setPaused(true);
	setTool('inspect');
	rebuildOverlay(true);
	draw();
	renderDataTab(false);
	flashButton(button, 'Carved');
	return true;
}

function applyPastedText(text) {
	const header = REPORT.parseHeader(text);
	const parsed = REPORT.parseReaches(text);
	if (!header.hasAny && !parsed.length) return 'empty';

	if (header.size && MAP.SIZES[header.size]) {
		APP.sizeId = header.size;
		UI.setSegmentValue('map-size', header.size);
	}
	if (header.dt !== null && header.dt > 0) APP.dt = header.dt;
	if (header.seed !== null) APP.seed = header.seed;
	if (header.noise !== null) { APP.noise = header.noise; UI.setSliderValue('noise', header.noise); }
	if (header.noiseScale !== null) { APP.noiseScale = header.noiseScale; UI.setSliderValue('noise-scale', header.noiseScale); }
	if (header.wrapX !== null) { APP.wrapX = header.wrapX; UI.setCheckboxValue('wrap-x', header.wrapX); }
	if (header.wrapY !== null) { APP.wrapY = header.wrapY; UI.setCheckboxValue('wrap-y', header.wrapY); }
	if (header.tilt !== null) {
		APP.tilt = header.tilt;
		MAP.syncGravity(header.tilt < 0 ? 0 : 180, Math.abs(header.tilt) / MAP.TILT_MAX);
		UI.setDial('gravity', MAP.gravity);
	}
	if (header.depth !== null && header.depth > 0) APP.depth = header.depth;
	if (header.erodeRate !== null) setLawSlider('erosion-rate', 'ERODE_RATE', header.erodeRate);
	if (header.bendDriveScale !== null) setLawSlider('bend-scale', 'BEND_DRIVE_SCALE', header.bendDriveScale);
	if (header.bendDepositScale !== null) setLawSlider('deposit-turn', 'BEND_DEPOSITION_SCALE', header.bendDepositScale);
	if (header.curvKnee !== null) setLawSlider('curv-knee', 'BEND_CURVATURE_KNEE', header.curvKnee);
	if (header.curvScale !== null) setLawSlider('curv-scale', 'BEND_CURVATURE_SCALE', header.curvScale);
	if (header.depositRate !== null) setLawSlider('deposit-rate', 'DEPOSIT_RATE', header.depositRate);
	if (header.capacity !== null) setLawSlider('sediment-capacity', 'SEDIMENT_CAPACITY', header.capacity);
	if (header.sourceSediment !== null) setLawSlider('source-sediment', 'SOURCE_SEDIMENT', header.sourceSediment);
	applyLoopSettings(header);
	if (header.recycle !== null) {
		APP.recycle = header.recycle;
		UI.setCheckboxValue('recycle', header.recycle);
		UI.setDisabled('source-sediment', header.recycle);
	}
	if (header.q !== null && header.q > 0) {
		UI.setSliderValue('discharge', header.q);
		if (!parsed.length && APP.scene.river) {
			for (const reach of APP.scene.river.reaches) {
				if (!reach.closed) RIVER.setReachQ(APP.map, reach, header.q);
			}
		}
	}
	if (header.n !== null && header.n > 0) {
		UI.setSliderValue('roughness', header.n);
		if (!parsed.length && APP.scene.river) {
			for (const reach of APP.scene.river.reaches) RIVER.setRoughness(APP.map, reach, header.n);
		}
	}
	if (header.wMean !== null && header.wMean > 0) {
		APP.brushW = Number(header.wMean.toFixed(1));
		UI.setSliderValue('brush-w', APP.brushW);
	}
	if (header.mapView && RENDER.setMapView(header.mapView)) UI.setSegmentValue('map-view', header.mapView);
	if (header.riverView && RENDER.setRiverView(header.riverView)) offerViews();

	if (parsed.length) {
		const pastedRiver = REPORT.toRiver(parsed, header, APP.depth, currentN(), currentQ());
		if (pastedRiver) {
			const liveRiver = APP.pasted ? APP.pasted.liveRiver : APP.scene.river;
			let pNx = header.nx || APP.map.nx;
			let pNy = header.ny || APP.map.ny;
			if (!header.nx || !header.ny) {
				let maxX = 0, maxY = 0;
				const all = pastedRiver.reaches.concat(pastedRiver.remnants || []);
				for (const item of all) {
					for (const s of (item.samples || [])) {
						if (s.x > maxX) maxX = s.x;
						if (s.y > maxY) maxY = s.y;
					}
				}
				if (maxX >= pNx || maxY >= pNy) {
					pNx = Math.max(pNx, MAP.NX);
					pNy = Math.max(pNy, MAP.NY);
				}
			}
			const pMap = MAP.create(header.depth !== null ? header.depth : APP.depth, pNx, pNy);
			if (pMap.heights.length === APP.map.heights.length) pMap.heights.set(APP.map.heights);
			else MAP.generate(pMap, header.seed !== null ? header.seed : APP.seed, header.noise !== null ? header.noise : APP.noise, header.noiseScale !== null ? header.noiseScale : APP.noiseScale);
			pMap.tilt = header.tilt !== null ? header.tilt : APP.tilt;
			pMap.gravX = APP.map.gravX;
			pMap.wrapX = APP.wrapX;
			pMap.wrapY = APP.wrapY;
			APP.pasted = { map: pMap, river: pastedRiver, liveRiver, header };
			APP.inlet = null;
			APP.outlet = null;
			APP.pinnedNodes = false;
			setPaused(true);
			syncPasteUI();
			applyWrap();
			rebuildOverlay(true);
			draw();
			renderDataTab(false);
			return 'river';
		}
	}
	if (!parsed.length && APP.map) {
		const sz = mapSize();
		if (APP.map.nx !== sz.nx || APP.map.ny !== sz.ny) buildWorld();
	}
	applyWrap();
	rebuildOverlay(false);
	draw();
	renderDataTab(false);
	return 'settings';
}

function loop(now) {
	if (!APP.frameId) return;
	if (!APP.lastTime) APP.lastTime = now;
	const elapsed = Math.min(0.1, (now - APP.lastTime) / 1000);
	APP.lastTime = now;
	if (!APP.paused) {
		APP.accumulator += elapsed * APP.STEPS_PER_SECOND * APP.speed;
		let ran = 0;
		while (APP.accumulator >= 1 && ran < APP.maxStepsPerFrame) {
			advance();
			APP.accumulator -= 1;
			ran++;
		}
		if (APP.accumulator > 1) APP.accumulator = 1;
		if (ran > 0) {
			if (APP.overlay && APP.overlay.active) rebuildOverlay(false);
			draw();
			if (UI.activeTab === 'data' && now - APP.lastDataTime > 150) {
				APP.lastDataTime = now;
				renderDataTab(true);
			}
		}
	}
	APP.frameId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(loop) : 0;
}

function startLoop() {
	if (typeof requestAnimationFrame !== 'function' || APP.frameId) return;
	APP.lastTime = 0;
	APP.frameId = requestAnimationFrame(loop);
}

function flashButton(button, msg) {
	if (!button) return;
	if (!button.dataset) button.dataset = {};
	const label = button.dataset.origLabel || button.textContent;
	button.dataset.origLabel = label;
	button.textContent = msg;
	button.dataset.copied = '1';
	if (typeof setTimeout === 'function') {
		setTimeout(() => {
			button.textContent = label;
			delete button.dataset.copied;
		}, 900);
	}
}

function setLawSlider(id, key, value) {
	LAW[key] = value;
	UI.setSliderValue(id, value);
}

const LOOP_PRESETS = {
	tight: {
		collapseLen: 18, collapseMerge: 8, collapseRadius: 3.5,
		shrinkDryOnly: true, shrinkByDt: true, shrinkRate: 0.001, shrinkMax: 0.03,
		collapseLinger: 12, closedKinkGuard: true, closedKinkScale: 1,
	},
	legacy: {
		collapseLen: 72, collapseMerge: 16, collapseRadius: 0,
		shrinkDryOnly: false, shrinkByDt: false, shrinkRate: 0.001, shrinkMax: 0.03,
		collapseLinger: 12, closedKinkGuard: false, closedKinkScale: 1,
	},
	off: {
		collapseLen: 0, collapseMerge: 0, collapseRadius: 0,
		shrinkDryOnly: true, shrinkByDt: true, shrinkRate: 0, shrinkMax: 0.03,
		collapseLinger: 12, closedKinkGuard: true, closedKinkScale: 0,
	},
};

function applyLoopSettings(cfg) {
	if (!cfg) return;
	const setNum = (field, target, key, id) => {
		if (cfg[field] !== null && cfg[field] !== undefined) {
			target[key] = cfg[field];
			UI.setSliderValue(id, cfg[field]);
		}
	};
	const setBool = (field, target, key, id) => {
		if (cfg[field] !== null && cfg[field] !== undefined) {
			target[key] = !!cfg[field];
			UI.setCheckboxValue(id, !!cfg[field]);
		}
	};
	setNum('collapseLen', RIVER, 'COLLAPSE_LEN', 'collapse-len');
	setNum('collapseMerge', RIVER, 'COLLAPSE_MERGE', 'collapse-merge');
	if (RIVER.COLLAPSE_LEN > 0 && RIVER.COLLAPSE_MERGE > RIVER.COLLAPSE_LEN) {
		RIVER.COLLAPSE_MERGE = RIVER.COLLAPSE_LEN;
		UI.setSliderValue('collapse-merge', RIVER.COLLAPSE_MERGE);
	}
	setNum('collapseRadius', RIVER, 'COLLAPSE_RADIUS', 'collapse-radius');
	setBool('shrinkDryOnly', RIVER, 'SHRINK_DRY_ONLY', 'shrink-dry-only');
	setBool('shrinkByDt', RIVER, 'SHRINK_BY_DT', 'shrink-by-dt');
	setNum('shrinkRate', RIVER, 'SHRINK_RATE', 'shrink-rate');
	setNum('shrinkMax', RIVER, 'SHRINK_MAX', 'shrink-max');
	setNum('collapseLinger', RIVER, 'COLLAPSE_LINGER', 'collapse-linger');
	setBool('closedKinkGuard', WATER, 'CLOSED_KINK_GUARD', 'closed-kink-guard');
	setNum('closedKinkScale', WATER, 'CLOSED_KINK_SCALE', 'closed-kink-scale');
}

function refreshView() {
	if (APP.overlay && APP.overlay.active) rebuildOverlay(false);
	draw();
	renderDataTab(false);
}

function captureSettings() {
	const m = activeMap();
	const r = activeRiver();
	const reach = r && r.reaches && r.reaches[0];
	return {
		speed: APP.speed,
		paused: APP.paused,
		steps: APP.steps,
		dt: APP.dt,
		seed: APP.seed,
		scene: APP.sceneId,
		nx: m ? m.nx : null,
		ny: m ? m.ny : null,
		noise: APP.noise,
		noiseScale: APP.noiseScale,
		wrapX: APP.wrapX,
		wrapY: APP.wrapY,
		tilt: APP.tilt,
		depth: APP.depth,
		sourceDrop: APP.SOURCE_DROP,
		q: reach ? reach.discharge : RIVER.DISCHARGE,
		roughness: reach ? reach.roughness : RIVER.ROUGHNESS,
		erodeRate: LAW.ERODE_RATE,
		bendScale: LAW.BEND_DRIVE_SCALE,
		depositTurn: LAW.BEND_DEPOSITION_SCALE,
		curvKnee: LAW.BEND_CURVATURE_KNEE,
		curvScale: LAW.BEND_CURVATURE_SCALE,
		sourceSediment: LAW.SOURCE_SEDIMENT,
		recycle: APP.recycle,
		capacity: LAW.SEDIMENT_CAPACITY,
		depositRate: LAW.DEPOSIT_RATE,
		collapseLen: RIVER.COLLAPSE_LEN,
		collapseMerge: RIVER.COLLAPSE_MERGE,
		collapseRadius: RIVER.COLLAPSE_RADIUS,
		shrinkDryOnly: RIVER.SHRINK_DRY_ONLY,
		shrinkByDt: RIVER.SHRINK_BY_DT,
		shrinkRate: RIVER.SHRINK_RATE,
		shrinkMax: RIVER.SHRINK_MAX,
		collapseLinger: RIVER.COLLAPSE_LINGER,
		closedKinkGuard: WATER.CLOSED_KINK_GUARD,
		closedKinkScale: WATER.CLOSED_KINK_SCALE,
		mapView: RENDER.mapView,
		riverView: RENDER.riverView,
	};
}

function selectRiverView(id) {
	if (!RENDER.setRiverView(id)) return;
	if (id === 'dq' && !APP.compare) {
		APP.compare = true;
		UI.setCheckboxValue('compare', true);
	}
	rebuildOverlay(true);
	draw();
	renderDataTab(false);
}

function wire() {
	UI.mountIO([
		{ id: 'settings', label: 'Copy settings', onClick: btn => { REPORT.copy(REPORT.settings(captureSettings())); flashButton(btn, 'Copied'); } },
		{ id: 'river', label: 'Copy river', onClick: btn => { REPORT.copy(REPORT.settings(captureSettings()) + '\n' + REPORT.river(activeMap(), activeRiver())); flashButton(btn, 'Copied'); } },
		{ id: 'paste', label: 'Paste', title: 'Paste report text (or press Ctrl+V)', onClick: btn => {
			REPORT.readClipboard(
				text => {
					const kind = applyPastedText(text);
					flashButton(btn, kind === 'river' ? 'Pasted' : kind === 'settings' ? 'Applied' : 'Invalid');
				},
				() => flashButton(btn, 'Empty')
			);
		} },
		{ id: 'png', label: 'Screenshot', title: 'Save canvas as PNG', onClick: btn => {
			APP.scene.map = activeMap();
			APP.scene.river = activeRiver();
			const url = RENDER.exportPNG(APP.scene);
			if (APP.pasted) { APP.scene.map = APP.map; APP.scene.river = APP.pasted.liveRiver; }
			if (url && typeof document.createElement === 'function') {
				const a = document.createElement('a');
				a.download = 'river-curve.png';
				a.href = url;
				if (typeof a.click === 'function') a.click();
				flashButton(btn, 'Saved');
			}
		} },
		{ id: 'live', label: 'Back to live', hidden: true, full: true, onClick: () => { clearPasted(); rebuildOverlay(false); draw(); renderDataTab(false); } },
	]);

	UI.mountViews({
		mapView: RENDER.mapView,
		riverView: RENDER.riverView,
		mapOptions: [
			{ id: 'height', label: 'Height' },
			{ id: 'total', label: 'Total' },
			{ id: 'gradient', label: 'Gradient' },
			{ id: 'plain', label: 'Plain' },
		],
		colorItems: BALANCE.LIST,
		desc: BALANCE.DESC,
		layers: [
			{ id: 'banks', label: 'Banks', value: RENDER.layers.banks },
			{ id: 'center', label: 'Center', value: RENDER.layers.center },
			{ id: 'arrows', label: 'Arrows', value: RENDER.layers.arrows },
			{ id: 'labels', label: 'Labels', value: RENDER.layers.labels },
			{ id: 'flowWidth', label: 'Flow W', value: RENDER.layers.flowWidth },
			{ id: 'nodes', label: 'Nodes', value: RENDER.layers.nodes },
			{ id: 'grid', label: 'Grid', value: RENDER.layers.grid },
			{ id: 'snapNearest', label: 'Snap', value: RENDER.layers.snapNearest },
		],
		onMapView: v => { RENDER.setMapView(v); draw(); },
		onRiverView: selectRiverView,
		onLayer: (k, v) => { RENDER.setLayer(k, v); draw(); },
	});

	// Tab 1: Simulation settings
	UI.tab('sim', 'Sim');
	UI.section('Playback');
	UI.buttons({
		id: 'playback',
		options: [
			{ id: 'play', label: 'Pause', onClick: () => {
				if (APP.pasted) { clearPasted(); rebuildOverlay(false); draw(); }
				setPaused(!APP.paused);
			} },
			{ id: 'step', label: 'Step', onClick: () => { advance(); if (APP.overlay && APP.overlay.active) rebuildOverlay(false); draw(); renderDataTab(false); } },
			{ id: 'reset', label: 'Reset', onClick: () => { buildWorld(); rebuildOverlay(true); draw(); renderDataTab(false); } },
		],
	});
	UI.segment({
		id: 'solver-mode',
		label: 'Solver mode',
		value: MODE.active,
		options: MODE.options,
		onInput: setSolverMode,
	});
	const modeNote = UI.box('mode-note', 'note');
	modeNote.textContent = MODE.note();
	UI.segment({
		id: 'scene',
		label: 'Scene',
		value: APP.sceneId,
		grid: true,
		options: [
			{ id: 'default', label: 'Default' },
			{ id: 'curved', label: 'Curved' },
			{ id: 'wave', label: 'Wave' },
			{ id: 'cross', label: 'Cross' },
			{ id: 'rings', label: 'Rings' },
			{ id: 'mesh', label: 'Mesh' },
		],
		onInput: setScene,
	});
	UI.segment({
		id: 'map-size',
		label: 'Map size',
		value: APP.sizeId,
		options: [
			{ id: '64x128', label: '64×128' },
			{ id: '128x256', label: '128×256' },
		],
		onInput: setMapSize,
	});
	UI.slider({
		id: 'speed', label: 'Speed', min: 0, max: 32, step: 0.5, value: APP.speed,
		format: v => `${v.toFixed(1)}x`,
		onInput: v => { APP.speed = v; },
	});

	UI.section('Flow');
	UI.slider({
		id: 'discharge', label: 'Source Q', min: 0, max: 0.08, step: 0.005, value: currentQ(),
		format: v => v.toFixed(3),
		onInput: v => {
			const t = sliderTarget();
			if (t) RIVER.setReachQ(activeMap(), t, v);
			refreshView();
		},
	});
	UI.slider({
		id: 'roughness', label: 'Roughness n', min: 0.01, max: 0.1, step: 0.01, value: RIVER.ROUGHNESS,
		format: v => v.toFixed(2),
		onInput: v => {
			for (const reach of APP.scene.river.reaches) RIVER.setRoughness(APP.map, reach, v);
			refreshView();
		},
	});

	UI.section('Erosion & sediment');
	UI.slider({
		id: 'erosion-rate', label: 'Erosion rate', min: 0, max: 0.05, step: 0.001, value: LAW.ERODE_RATE,
		format: v => v.toFixed(3),
		onInput: v => { LAW.ERODE_RATE = v; refreshView(); },
	});
	UI.slider({
		id: 'bend-scale', label: 'Bend drive ×', min: 0, max: 600, step: 10, value: LAW.BEND_DRIVE_SCALE,
		format: v => v.toFixed(0),
		onInput: v => { LAW.BEND_DRIVE_SCALE = v; refreshView(); },
	});
	UI.slider({
		id: 'curv-knee', label: 'Curvature knee', min: 0.005, max: 0.06, step: 0.001, value: LAW.BEND_CURVATURE_KNEE,
		format: v => v.toFixed(3),
		onInput: v => {
			LAW.BEND_CURVATURE_KNEE = v;
			if (LAW.BEND_CURVATURE_SCALE <= v) setLawSlider('curv-scale', 'BEND_CURVATURE_SCALE', v + 0.005);
			refreshView();
		},
	});
	UI.slider({
		id: 'curv-scale', label: 'Bend response scale', min: 0.02, max: 0.3, step: 0.005, value: LAW.BEND_CURVATURE_SCALE,
		format: v => v.toFixed(3),
		onInput: v => {
			LAW.BEND_CURVATURE_SCALE = v;
			if (LAW.BEND_CURVATURE_KNEE >= v) setLawSlider('curv-knee', 'BEND_CURVATURE_KNEE', Math.max(0.005, v - 0.001));
			refreshView();
		},
	});
	UI.slider({
		id: 'deposit-rate', label: 'Deposit rate', min: 0, max: 0.002, step: 0.00005, value: LAW.DEPOSIT_RATE,
		format: v => v.toExponential(1),
		onInput: v => { LAW.DEPOSIT_RATE = v; refreshView(); },
	});
	UI.slider({
		id: 'deposit-turn', label: 'Bend dep scale', min: 0.02, max: 1, step: 0.02, value: LAW.BEND_DEPOSITION_SCALE,
		format: v => v.toFixed(2),
		onInput: v => { LAW.BEND_DEPOSITION_SCALE = v; refreshView(); },
	});
	UI.slider({
		id: 'min-speed', label: 'Min speed', min: 0.01, max: 0.2, step: 0.005, value: LAW.MIN_SPEED,
		format: v => v.toFixed(3),
		onInput: v => { LAW.MIN_SPEED = v; refreshView(); },
	});
	UI.slider({
		id: 'source-sediment', label: 'Source sediment', min: 0, max: 1, step: 0.05, value: LAW.SOURCE_SEDIMENT,
		format: v => `${Math.round(v * 100)}%`,
		onInput: v => { LAW.SOURCE_SEDIMENT = v; refreshView(); },
	});
	UI.checkbox({
		id: 'recycle', label: 'Loop output to source', value: APP.recycle,
		onInput: v => { APP.recycle = v; UI.setDisabled('source-sediment', v); },
	});
	UI.slider({
		id: 'sediment-capacity', label: 'Sediment capacity', min: 0.01, max: 1, step: 0.01, value: LAW.SEDIMENT_CAPACITY,
		format: v => v.toFixed(2),
		onInput: v => { LAW.SEDIMENT_CAPACITY = v; refreshView(); },
	});

	UI.section('Terrain');
	UI.slider({
		id: 'noise', label: 'Noise amplitude', min: 0, max: 0.2, step: 0.01, value: APP.noise,
		format: v => v.toFixed(2),
		onInput: v => { APP.noise = v; buildWorld(); draw(); renderDataTab(false); },
	});
	UI.slider({
		id: 'noise-scale', label: 'Noise scale', min: 4, max: 128, step: 1, value: APP.noiseScale,
		format: v => `${v | 0} c`,
		onInput: v => { APP.noiseScale = v; buildWorld(); draw(); renderDataTab(false); },
	});
	UI.checkbox({
		id: 'wrap-x', label: 'X-wrap', value: APP.wrapX,
		onInput: v => { APP.wrapX = v; applyWrap(); draw(); renderDataTab(false); },
	});
	UI.checkbox({
		id: 'wrap-y', label: 'Y-wrap', value: APP.wrapY,
		onInput: v => { APP.wrapY = v; applyWrap(); draw(); renderDataTab(false); },
	});
	UI.checkbox({
		id: 'dig-lower', label: 'Dig to nearest lower point', value: BED.digToLower,
		onInput: v => { BED.digToLower = v; draw(); },
	});
	const digNote = UI.box('dig-note', 'note');
	digNote.textContent = 'On: the channel may be cut, and a local minimum connects to the nearest downhill gradient. Off: no artificial digging; only erosion and deposition change the terrain.';
	UI.dial({
		id: 'gravity',
		label: 'Downhill direction',
		dead: MAP.CONTROL_DEAD,
		max: MAP.CONTROL_MAX,
		onChange: (px, py) => {
			MAP.setGravityVec(px, py);
			applyGravity();
			draw();
		},
	});
	const gravNote = UI.box('gravity-note', 'note');
	gravNote.textContent = 'Drag the knob for downhill direction and strength; center is flat. On Y-wrap the vertical component drives the endless lap, the lateral component tilts the tile.';

	// Tab 2: Cut-off loop shrink, elastic kink & birth-width tuning
	UI.tab('loops', 'Loops');
	UI.section('Presets');
	UI.buttons({
		id: 'loop-presets',
		options: [
			{ id: 'tight', label: 'Tight', onClick: () => { applyLoopSettings(LOOP_PRESETS.tight); refreshView(); } },
			{ id: 'legacy', label: 'Legacy', onClick: () => { applyLoopSettings(LOOP_PRESETS.legacy); refreshView(); } },
			{ id: 'off', label: 'Off', onClick: () => { applyLoopSettings(LOOP_PRESETS.off); refreshView(); } },
		],
	});

	UI.section('Loop shrink & collapse');
	UI.slider({
		id: 'collapse-len', label: 'Collapse arc len', min: 0, max: 100, step: 1, value: RIVER.COLLAPSE_LEN,
		format: v => v === 0 ? 'off' : `${v} c`,
		onInput: v => {
			RIVER.COLLAPSE_LEN = v;
			if (v > 0 && RIVER.COLLAPSE_MERGE > v) {
				RIVER.COLLAPSE_MERGE = v;
				UI.setSliderValue('collapse-merge', v);
			}
		},
	});
	UI.slider({
		id: 'collapse-merge', label: 'Merge arc len', min: 0, max: 40, step: 1, value: RIVER.COLLAPSE_MERGE,
		format: v => `${v} c`,
		onInput: v => {
			RIVER.COLLAPSE_MERGE = v;
			if (RIVER.COLLAPSE_LEN > 0 && v > RIVER.COLLAPSE_LEN) {
				RIVER.COLLAPSE_LEN = v;
				UI.setSliderValue('collapse-len', v);
			}
		},
	});
	UI.slider({
		id: 'collapse-radius', label: 'Max radius (centroid)', min: 0, max: 30, step: 0.5, value: RIVER.COLLAPSE_RADIUS,
		format: v => v === 0 ? 'off' : `${v.toFixed(1)} c`,
		onInput: v => { RIVER.COLLAPSE_RADIUS = v; },
	});
	UI.checkbox({
		id: 'shrink-dry-only', label: 'Shrink dry loops only (Q = 0)', value: RIVER.SHRINK_DRY_ONLY,
		onInput: v => { RIVER.SHRINK_DRY_ONLY = v; },
	});
	UI.slider({
		id: 'shrink-rate', label: 'Shrink rate', min: 0, max: 0.005, step: 0.0001, value: RIVER.SHRINK_RATE,
		format: v => v.toFixed(4),
		onInput: v => { RIVER.SHRINK_RATE = v; },
	});
	UI.checkbox({
		id: 'shrink-by-dt', label: 'Scale shrink rate by dt', value: RIVER.SHRINK_BY_DT,
		onInput: v => { RIVER.SHRINK_BY_DT = v; },
	});
	UI.slider({
		id: 'shrink-max', label: 'Shrink max / step', min: 0, max: 0.1, step: 0.005, value: RIVER.SHRINK_MAX,
		format: v => `${v.toFixed(3)} c`,
		onInput: v => { RIVER.SHRINK_MAX = v; },
	});
	UI.slider({
		id: 'collapse-linger', label: 'Linger ticks', min: 1, max: 60, step: 1, value: RIVER.COLLAPSE_LINGER,
		format: v => `${v} (${v * RIVER.COLLAPSE_PERIOD})`,
		onInput: v => { RIVER.COLLAPSE_LINGER = v; },
	});

	UI.section('Loop elastic & width');
	UI.checkbox({
		id: 'closed-kink-guard', label: 'Guard circle kink (2π/n)', value: WATER.CLOSED_KINK_GUARD,
		onInput: v => { WATER.CLOSED_KINK_GUARD = v; },
	});
	UI.slider({
		id: 'closed-kink-scale', label: 'Closed kink scale', min: 0, max: 1, step: 0.05, value: WATER.CLOSED_KINK_SCALE,
		format: v => `${Math.round(v * 100)}%`,
		onInput: v => { WATER.CLOSED_KINK_SCALE = v; },
	});
	const loopNote = UI.box('loopNote', 'note');
	loopNote.textContent = 'A radius 2–3 cell loop has arc 2πr ≈ 13–19 c (diameter 2–3 c ≈ 6–9 c). Set Collapse arc len to 0 to disable shrink/merge.';

	// Tab 3: Draw tool & overlay solver
	UI.tab('draw', 'Draw');
	UI.section('Tool');
	UI.segment({
		id: 'tool',
		label: 'Pointer',
		value: APP.tool,
		grid: true,
		options: [
			{ id: 'inspect', label: 'Inspect' },
			{ id: 'draw', label: 'Draw' },
			{ id: 'inlet', label: 'Set inlet' },
			{ id: 'outlet', label: 'Set outlet' },
			{ id: 'source', label: 'Source' },
		],
		onInput: setTool,
	});
	UI.slider({
		id: 'brush-w', label: 'Brush width', min: 1, max: 20, step: 0.5, value: APP.brushW,
		format: v => `${v.toFixed(1)}`,
		onInput: v => { APP.brushW = v; },
	});
	UI.buttons({
		id: 'draw-actions',
		grid: true,
		options: [
			{ id: 'auto', label: 'Auto nodes', onClick: () => {
				APP.inlet = null;
				APP.outlet = null;
				APP.pinnedNodes = true;
				rebuildOverlay(true);
				draw();
				renderDataTab(false);
			} },
			{ id: 'undo', label: 'Undo', onClick: () => {
				if (!APP.strokes.length) return;
				APP.strokes.pop();
				rebuildOverlay(false);
				draw();
				renderDataTab(false);
			} },
			{ id: 'clear', label: 'Clear drawn', onClick: () => {
				APP.strokes = [];
				APP.current = null;
				APP.inlet = null;
				APP.outlet = null;
				APP.pinnedNodes = false;
				rebuildOverlay(false);
				draw();
				renderDataTab(false);
			} },
			{ id: 'dig', label: 'Dig into sim', primary: true, title: 'Carve the latest drawn stroke into terrain as the live river', onClick: digDrawnIntoSim },
		],
	});

	UI.section('Overlay solver');
	UI.segment({
		id: 'law',
		label: 'Conductance law',
		value: APP.law,
		options: [
			{ id: 'repo', label: 'Repo (river.js)' },
			{ id: 'draw', label: 'Manning' },
		],
		onInput: v => { APP.law = v; refreshView(); },
	});
	UI.checkbox({
		id: 'compare', label: 'Compare both laws', value: APP.compare,
		onInput: v => { APP.compare = v; refreshView(); },
	});
	UI.segment({
		id: 'vsrc',
		label: 'Balance speed source',
		value: APP.vSrc,
		options: [
			{ id: 'auto', label: 'Auto' },
			{ id: 'live', label: 'Live/rep' },
			{ id: 'solved', label: 'Solved' },
		],
		onInput: v => { APP.vSrc = v; draw(); renderDataTab(false); },
	});
	UI.slider({
		id: 'kc', label: 'Manning bend k_c', min: 0, max: 6, step: 0.2, value: APP.kc,
		format: v => v.toFixed(1),
		onInput: v => { APP.kc = v; refreshView(); },
	});
	UI.slider({
		id: 'bend-loss', label: 'Repo bend loss', min: 0, max: 2, step: 0.05, value: APP.bendLoss,
		format: v => v.toFixed(2),
		onInput: v => { APP.bendLoss = v; refreshView(); },
	});
	UI.slider({
		id: 'width-scale', label: 'Width visual ×', min: 0.5, max: 3, step: 0.25, value: RENDER.layers.widthScale,
		format: v => `${v.toFixed(2)}×`,
		onInput: v => { RENDER.setLayer('widthScale', v); draw(); },
	});
	UI.slider({
		id: 'subdiv', label: 'Smooth subdiv', min: 1, max: 6, step: 1, value: RENDER.layers.subdiv,
		format: v => `${v}`,
		onInput: v => { RENDER.setLayer('subdiv', v); draw(); },
	});
	const tip = UI.box('drawNote', 'note');
	tip.textContent = 'Drawn strokes intersect the live or pasted river to solve Q splits across junctions. Drag INLET/OUTLET markers to move them, or click Dig into sim to simulate the latest stroke.';

	// Tab 3: Data table
	UI.tab('data', 'Data', () => renderDataTab(true));
	UI.box('dataPane');

	// Floating badge shown only while viewing a pasted snapshot
	const badge = document.createElement('div');
	badge.id = 'pasteBadge';
	badge.className = 'paste-badge';
	const bTxt = document.createElement('span');
	bTxt.textContent = 'Pasted snapshot · paused';
	const bBtn = document.createElement('button');
	bBtn.type = 'button';
	bBtn.textContent = 'Live';
	bBtn.addEventListener('click', () => { clearPasted(); rebuildOverlay(false); draw(); renderDataTab(false); });
	badge.append(bTxt, bBtn);
	document.body.appendChild(badge);
	APP.pasteBadge = badge;

	window.addEventListener('resize', () => {
		RENDER.resize();
		if (APP.overlay && APP.overlay.active) rebuildOverlay(false);
		draw();
	});
	window.addEventListener('keydown', e => {
		const tag = document.activeElement && document.activeElement.tagName;
		if (e.key === 'Escape' && APP.drawing) {
			APP.drawing = false;
			APP.current = null;
			draw();
			return;
		}
		if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
		if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === 'z' && !e.shiftKey && APP.strokes.length) {
			if (typeof e.preventDefault === 'function') e.preventDefault();
			APP.strokes.pop();
			rebuildOverlay(false);
			draw();
			renderDataTab(false);
		}
	});
	window.addEventListener('paste', e => {
		const tag = document.activeElement && document.activeElement.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA') return;
		const text = e.clipboardData && typeof e.clipboardData.getData === 'function' ? e.clipboardData.getData('text') : '';
		if (!text || !text.trim()) return;
		const kind = applyPastedText(text);
		if (kind !== 'empty') flashButton(UI.rows.get('io-paste'), kind === 'river' ? 'Pasted' : 'Applied');
	});

	const canvas = $('canv');
	if (!canvas) return;
	const worldAt = ev => {
		const rect = canvas.getBoundingClientRect();
		const px = ev.clientX - rect.left;
		const py = ev.clientY - rect.top;
		const fit = RENDER.fit(activeMap());
		return { px, py, fit, w: { x: (px - fit.x) / fit.scale, y: (py - fit.y) / fit.scale } };
	};
	canvas.addEventListener('pointerdown', ev => {
		if (ev.button !== undefined && ev.button !== 0) return;
		const { px, py, fit, w } = worldAt(ev);
		const nearMarker = pt => pt && Math.hypot(fit.x + pt.x * fit.scale - px, fit.y + pt.y * fit.scale - py) < NETWORK.NODE_GRAB_PX;
		if (APP.overlay && nearMarker(APP.inlet)) {
			APP.dragNode = 'inlet';
			if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
			return;
		}
		if (APP.overlay && nearMarker(APP.outlet)) {
			APP.dragNode = 'outlet';
			if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
			return;
		}
		if (APP.tool === 'inlet') { APP.inlet = w; APP.pinnedNodes = true; rebuildOverlay(false); draw(); renderDataTab(false); return; }
		if (APP.tool === 'outlet') { APP.outlet = w; APP.pinnedNodes = true; rebuildOverlay(false); draw(); renderDataTab(false); return; }
		if (APP.tool === 'source') { toggleSourceAt(w, px, py, fit); draw(); renderDataTab(false); return; }
		if (APP.tool !== 'draw') return;
		APP.drawing = true;
		APP.current = { pts: [w], W: APP.brushW };
		if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
		draw();
	});
	canvas.addEventListener('pointermove', ev => {
		RENDER.setPointer(ev.clientX, ev.clientY);
		const { w, fit } = worldAt(ev);
		if (APP.dragNode) {
			if (APP.dragNode === 'inlet') APP.inlet = w; else APP.outlet = w;
			if (APP.overlay) { APP.overlay.inlet = APP.inlet; APP.overlay.outlet = APP.outlet; }
			draw();
			return;
		}
		if (APP.drawing && APP.current) {
			const last = APP.current.pts[APP.current.pts.length - 1];
			if (Math.hypot((w.x - last.x) * fit.scale, (w.y - last.y) * fit.scale) >= 2) {
				APP.current.pts.push(w);
			}
			draw();
			return;
		}
		draw();
	});
	const finishPointer = cancel => {
		if (APP.dragNode) {
			APP.dragNode = null;
			APP.pinnedNodes = true;
			rebuildOverlay(false);
			draw();
			renderDataTab(false);
			return;
		}
		if (!APP.drawing) return;
		APP.drawing = false;
		const cur = APP.current;
		APP.current = null;
		if (!cancel && cur && cur.pts.length >= 2) {
			const fit = RENDER.fit(activeMap());
			let lenPx = 0;
			for (let i = 1; i < cur.pts.length; i++) {
				lenPx += Math.hypot(cur.pts[i].x - cur.pts[i - 1].x, cur.pts[i].y - cur.pts[i - 1].y) * fit.scale;
			}
			if (lenPx >= 6) {
				APP.strokes.push(cur);
				rebuildOverlay(true);
				renderDataTab(false);
			}
		}
		draw();
	};
	canvas.addEventListener('pointerup', () => finishPointer(false));
	canvas.addEventListener('pointercancel', () => finishPointer(true));
	canvas.addEventListener('pointerleave', () => {
		RENDER.clearPointer();
		draw();
	});
}

function boot() {
	const canvas = $('canv');
	if (!canvas) return;
	buildWorld();
	RENDER.init(canvas);
	RENDER.setLayer('banks', true);
	RENDER.setLayer('arrows', true);
	UI.mount();
	RENDER.resize();
	wire();
	UI.setDial('gravity', MAP.gravity);
	const preset = APP.presets[APP.sceneId] || null;
	if (preset && preset.view) RENDER.setRiverView(preset.view);
	offerViews();
	draw();
	startLoop();
}

if (typeof document !== 'undefined') boot();
if (typeof module !== 'undefined') module.exports = APP;
