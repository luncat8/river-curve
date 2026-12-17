// owns: sidebar panel DOM, control specs, hint pill, mobile drawer and footer HUD updates
// edit for: slider ranges/notes, section layout, scene notes, HUD formatting

const UI = {
	SCENES: [
		{ id: 'banks', label: 'Banks' },
		{ id: 'lab', label: 'Lab' },
		{ id: 'erosion', label: 'Erosion' },
		{ id: 'river', label: 'River' },
		{ id: 'particles', label: 'Particles' },
		{ id: 'strata', label: 'Strata' },
		{ id: 'drift', label: 'Drift' },
		{ id: 'foam', label: 'Foam' },
		{ id: 'void', label: 'Void' },
	],

	GLASS_SCENES: [
		{ id: 'gallery1', label: 'Glass 1' },
		{ id: 'gallery4', label: 'Glass 4' },
		{ id: 'gallery32', label: 'Glass 32' },
	],

	SCENE_NOTES: {
		banks: 'Bank segments store eroded sediment, exchange it with passing water, drift downhill, and deposit raised point bars as shores shrink.',
		lab: 'Stress scene: river particles erode terrain while gas bubbles beside the channel hold live pressure (P = n/A) on the same film. LMB adds gas, RMB sinks it.',
		erosion: 'River flow erodes hills behind outer banks (cyan), deposits golden point bars inside bends, and gradually smooths the wet riverbed.',
		river: 'Particles spawn below the pinned crown, roll downhill along total height gradient, and shape shrinking walls into river banks.',
		particles: 'A circular film pinned at its crown. Flying particles push the film and bounce from it.',
		strata: 'Two water lines pinned to nothing — their feet slide along the border — with bubbles above and below.',
		drift: 'Loose bubbles in one big cell. Push them together and they weld.',
		foam: 'Packed bubbles are fed gas until they meet and knit into a mesh.',
		void: 'One bubble in an empty vessel. Blow more with B.',
		gallery1: 'Single analytical hollow glass shell for tuning IOR, wall thickness, dispersion and thin film.',
		gallery4: 'Four analytical hollow glass shells showing multi-shell refraction crossings and tint.',
		gallery32: 'Cluster of 32 hollow glass shells for checking analytical refraction and reflections.',
	},

	MAP_VIEWS: [
		{ id: 'height', label: 'Height' },
		{ id: 'total', label: 'Total' },
		{ id: 'delta', label: 'Δh' },
		{ id: 'gradient', label: 'Grad' },
		{ id: 'off', label: 'Off' },
	],

	TOOLS: [
		{ id: 'add', label: '+ gas' },
		{ id: 'sink', label: '− gas' },
		{ id: 'bubble', label: 'bubble' },
		{ id: 'none', label: 'push' },
	],

	KEYS: [
		['move', 'push films · the halo carries them along'],
		['LMB', 'add gas to the cell under the pointer'],
		['RMB', 'sink gas from it'],
		['wheel', 'brush size'],
		['B', 'blow a new bubble'],
		['shift', 'lift the brush'],
		['R', 'restart scene'],
		['space', 'pause'],
	],

	HINTS: {
		banks: [
			'banks shift ', ['white', 'c-ice'], ' → ', ['gold', 'c-bank-gold'], ' → ', ['amber', 'c-amber'],
			' as they load · shrinking shores deposit raised bars',
		],
		erosion: [
			['cyan', 'c-cyan'], ' cuts outer hills · ', ['gold', 'c-gold'], ' deposits inner bars · move pointer to nudge banks',
		],
		river: ['particles roll downhill and shape shrinking banks\u00a0·\u00a0move pointer to push walls'],
		particles: ['particles push and bounce from the circular film\u00a0·\u00a0toggle gravity in ', ['controls', 'c-accent']],
		coarse: ['drag to push the films\u00a0·\u00a0open ', ['controls', 'c-accent'], ' to make a tap add or sink gas'],
		fine: ['move to push the films\u00a0·\u00a0hold ', ['left', 'c-accent'], ' to add gas\u00a0·\u00a0hold ', ['right', 'c-pink'], ' to sink it'],
	},

	TERRAIN_SLIDERS: [
		{ key: 'noise', label: 'Noise amplitude', min: 0, max: 0.2, step: 0.005, format: v => v.toFixed(3) },
		{ key: 'tilt', label: 'Global tilt (±)', note: 'main map ramp from +tilt at top to −tilt at bottom', min: 0, max: 0.45, step: 0.01, format: v => `±${v.toFixed(2)}` },
	],

	BANK_SLIDERS: [
		{ key: 'segCapacity', label: 'Segment capacity', note: 'sediment per bank segment · over-cap slows cut and speeds fill', min: 0.01, max: 0.25, step: 0.005, format: v => v.toFixed(3) },
		{ key: 'barHeight', label: 'Bar height', note: 'target terrace height deposited above local river bed on shrink', min: 0, max: 0.06, step: 0.002, format: v => `+${v.toFixed(3)}` },
		{ key: 'shoreExchange', label: 'Shore exchange', note: 'particle ↔ bank transfer on wall hits and nearby gliding', min: 0, max: 8, step: 0.1, format: v => v.toFixed(1) },
		{ key: 'bedExchange', label: 'Riverbed exchange', note: 'gentler particle ↔ riverbed transfer (keep below shore exchange)', min: 0, max: 2, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'bankDrift', label: 'Alongshore drift', note: 'segment-to-segment sediment transport down the height gradient', min: 0, max: 4, step: 0.05, format: v => v.toFixed(2) },
		{ key: 'bankUndercut', label: 'Bank undercut', note: 'slight extra shave depth below local bed on pressed outer bends', min: 0, max: 0.04, step: 0.002, format: v => v.toFixed(3) },
	],

	EROSION_SLIDERS: [
		{ key: 'erodeRate', label: 'Erosion rate', note: '', min: 0, max: 3, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'depositRate', label: 'Deposition rate', note: '', min: 0, max: 2.5, step: 0.01, format: v => v.toFixed(2) },
		{ key: 'sedimentCapacity', label: 'Sediment capacity', note: 'scales total load carried per particle (cyan → gold)', min: 0, max: 0.08, step: 0.001, format: v => v.toFixed(3) },
		{ key: 'sourceSediment', label: 'Source sediment', note: 'initial load at spawn · lower cuts harder near crown', min: 0, max: 1, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'bankErode', label: 'Outer-bank cut', note: 'extra erosion focus where flow presses or curves into hills', min: 0, max: 8, step: 0.1, format: v => `×${v.toFixed(1)}` },
		{ key: 'bankResistance', label: 'Hill resistance', note: 'how strongly higher hills hold back pushing walls until eaten', min: 0, max: 120, step: 2, format: v => v.toFixed(0) },
		{ key: 'helicalShift', label: 'Helical bar shift', note: 'shifts deposited silt toward the inside of each bend', min: 0, max: 10, step: 0.2, format: v => `${v.toFixed(1)} c` },
		{ key: 'bedSmooth', label: 'Bed smoothing', note: 'gradually levels stored heights inside the wet riverbed', min: 0, max: 5, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'bankSlump', label: 'Bank slumping', note: 'relaxes steep dry bank edges into the wet channel', min: 0, max: 2.5, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'bedFloor', label: 'Bed floor', note: 'minimum carved stored height (below live tilt)', min: -0.06, max: 0.02, step: 0.002, format: v => v.toFixed(3) },
	],

	RIVER_SLIDERS: [
		{ key: 'spawnRate', label: 'Spawn rate', note: 'particles released per second near the pinned crown', min: 0, max: 60, step: 1, format: v => `${v.toFixed(0)} /s` },
		{ key: 'shrinkSpeed', label: 'Wall shrink speed', note: '', min: 0, max: 80, step: 1, format: v => `${v.toFixed(0)} px/s` },
		{ key: 'riverGravity', label: 'Gravity', note: 'downhill pull along the total height gradient', min: 0, max: 350, step: 5, format: v => v.toFixed(0) },
		{ key: 'inertia', label: 'Inertia', note: 'low tracks steepest slope · high carries momentum into bends', min: 0.02, max: 2, step: 0.02, format: v => `${v.toFixed(2)} s` },
		{ key: 'bounce', label: 'Wall bounce', note: '0 slides along banks · 1 reflects elastically', min: 0, max: 1, step: 0.02, format: v => v.toFixed(2) },
		{ key: 'wallPush', label: 'Wall push', note: 'outward push particles exert on nearby banks', min: 0, max: 600, step: 10, format: v => `${v.toFixed(0)} px/s` },
		{ key: 'particleSpread', label: 'Particle spread', note: 'soft spacing between particles (widens the channel)', min: 0, max: 250, step: 5, format: v => v.toFixed(0) },
		{ key: 'spawnSpread', label: 'Spawn spread', min: 2, max: 30, step: 1, format: v => `${v.toFixed(0)} px` },
		{ key: 'maxSpeed', label: 'Max speed', min: 80, max: 420, step: 10, format: v => `${v.toFixed(0)} px/s` },
		{ key: 'maxParticles', label: 'Max particles', min: 20, max: 350, step: 10, format: v => v.toFixed(0) },
	],

	POINTER_SLIDERS: [
		{ key: 'brushRadius', label: 'Brush radius', min: 14, max: 90, step: 1, format: v => `${v.toFixed(0)} px` },
		{
			key: 'magnet',
			label: 'Magnet',
			note: '',
			min: -1,
			max: 1,
			step: 0.05,
			format: v => (v > 0 ? `pull ${v.toFixed(2)}` : v < 0 ? `push ${(-v).toFixed(2)}` : '0'),
			normalize: v => (Math.abs(v) < 0.025 ? 0 : v),
		},
	],

	FILM_SLIDERS: [
		{ key: 'tension', label: 'Surface tension', note: 'low: shapes and pipes hold · high: everything rounds off', min: 0, max: 30, step: 0.5, format: v => v.toFixed(1) },
		{ key: 'elasticity', label: 'Elasticity', note: 'how hard a stretched film pulls back before it forgets', min: 0, max: 80, step: 1, format: v => v.toFixed(0) },
		{ key: 'returnSpeed', label: 'Return speed', min: 4, max: 120, step: 1, format: v => `${v.toFixed(0)} px/s` },
		{ key: 'friction', label: 'Friction', note: 'points stay put below this push', min: 0, max: 8, step: 0.1, format: v => `${v.toFixed(1)} px/s` },
		{ key: 'angleRate', label: 'Junction relaxation', note: 'rate at which angles drift to 120° (90° at the border)', min: 0, max: 4, step: 0.1, format: v => `${v.toFixed(1)} /s` },
	],

	panel: null,
	toggleBtn: null,
	body: null,
	hint: null,
	hintText: null,
	canvas: null,
	sliders: new Map(),
	sections: {},
	segs: {},
	toggles: {},
	copyBtns: {},
	hud: {},
	refs: {},
	prevHud: {
		cells: -1,
		points: -1,
		junctions: -1,
		particles: -1,
		fps: -1,
		eroded: '',
		deposited: '',
		bank: '',
		paused: null,
		hover: null,
		inRiver: null,
		isRiver: null,
		height: '',
		delta: '',
		deltaCls: '',
		ground: '',
		slope: '',
		p: '',
		gas: '',
	},
	handlers: null,
	mounted: false,
	open: false,

	el(tag, cls, text) {
		const node = document.createElement(tag);
		if (cls) node.className = cls;
		if (text !== undefined) node.textContent = text;
		return node;
	},

	fmtGas(g) {
		return g >= 1000 ? `${(g / 1000).toFixed(1)}k` : g.toFixed(0);
	},

	fmtSigned(v, d) {
		return v >= 0 ? `+${v.toFixed(d)}` : v.toFixed(d);
	},

	magnetNote(m) {
		if (m > 0) return 'points in the halo follow the pointer';
		if (m < 0) return 'a cushion pushes points away early';
		return 'off — contact only';
	},

	makeSection(title, actionLabel, onAction) {
		const sec = UI.el('section', 'section');
		const head = UI.el('div', 'section-head');
		head.appendChild(UI.el('h2', 'section-title', title));
		if (actionLabel) {
			const btn = UI.el('button', 'section-action', actionLabel);
			btn.type = 'button';
			btn.addEventListener('click', onAction);
			head.appendChild(btn);
		}
		sec.appendChild(head);
		UI.body.appendChild(sec);
		return sec;
	},

	makeSeg(label, options, onChange, cols, topPair) {
		const group = UI.el('div', 'seg');
		group.setAttribute('role', 'group');
		group.setAttribute('aria-label', label);
		group.style.gridTemplateColumns = `repeat(${cols || options.length}, minmax(0, 1fr))`;
		const buttons = new Map();
		for (let i = 0; i < options.length; i++) {
			const o = options[i];
			let cls = 'seg-btn';
			if (topPair) cls += i < 2 ? ' span-3' : ' span-2';
			const btn = UI.el('button', cls, o.label);
			btn.type = 'button';
			btn.setAttribute('aria-pressed', 'false');
			btn.addEventListener('click', () => onChange(o.id));
			group.appendChild(btn);
			buttons.set(o.id, btn);
		}
		return { group, buttons };
	},

	setSegValue(seg, value) {
		for (const [id, btn] of seg.buttons) {
			const on = id === value;
			btn.classList.toggle('is-on', on);
			btn.setAttribute('aria-pressed', on ? 'true' : 'false');
		}
	},

	makeSlider(spec, parent) {
		const row = UI.el('label', 'slider-row');
		const head = UI.el('span', 'slider-head');
		const name = UI.el('span', 'slider-label', spec.label);
		const val = UI.el('span', 'slider-val');
		head.append(name, val);
		const input = document.createElement('input');
		input.type = 'range';
		input.className = 'slider';
		input.min = String(spec.min);
		input.max = String(spec.max);
		input.step = String(spec.step);
		input.addEventListener('input', () => {
			let next = Number(input.value);
			if (spec.normalize) next = spec.normalize(next);
			UI.handlers.onParam(spec.key, next);
		});
		row.append(head, input);
		let noteEl = null;
		if (spec.note !== undefined) {
			noteEl = UI.el('span', 'note', spec.note);
			row.appendChild(noteEl);
		}
		parent.appendChild(row);
		const entry = { row, input, val, noteEl, spec };
		UI.sliders.set(spec.key, entry);
		return entry;
	},

	makeSliders(specs, parent) {
		for (let i = 0; i < specs.length; i++) UI.makeSlider(specs[i], parent);
	},

	makeToggle(label, onChange) {
		const btn = UI.el('button', 'toggle');
		btn.type = 'button';
		btn.setAttribute('aria-pressed', 'false');
		const dot = UI.el('span', 'toggle-dot');
		const text = document.createTextNode(label);
		btn.append(dot, text);
		let active = false;
		btn.addEventListener('click', () => onChange(!active));
		return {
			btn,
			set(on) {
				active = !!on;
				btn.classList.toggle('is-on', active);
				btn.setAttribute('aria-pressed', active ? 'true' : 'false');
			},
		};
	},

	makeCopyButton(label, onClick) {
		const btn = UI.el('button', 'btn', label);
		btn.type = 'button';
		btn.addEventListener('click', onClick);
		return { btn, label };
	},

	makeSeedRow(parent) {
		const row = UI.el('div', 'seed-row');
		row.appendChild(UI.el('span', 'slider-label', 'Seed'));
		const controls = UI.el('div', 'seed-controls');
		const dec = UI.el('button', 'seed-btn', '−');
		dec.type = 'button';
		dec.setAttribute('aria-label', 'Previous terrain seed');
		dec.addEventListener('click', () => UI.handlers.onBumpSeed(-1));
		const input = UI.el('input', 'seed-input');
		input.type = 'number';
		input.min = '0';
		input.max = '99999';
		input.step = '1';
		input.setAttribute('aria-label', 'Terrain seed');
		input.addEventListener('change', () => {
			const n = Number(input.value);
			if (Number.isFinite(n)) UI.handlers.onParam('terrainSeed', Math.max(0, Math.round(n)));
		});
		const inc = UI.el('button', 'seed-btn', '+');
		inc.type = 'button';
		inc.setAttribute('aria-label', 'Next terrain seed');
		inc.addEventListener('click', () => UI.handlers.onBumpSeed(1));
		const rand = UI.el('button', 'seed-btn is-rand', 'rand');
		rand.type = 'button';
		rand.addEventListener('click', () => UI.handlers.onParam('terrainSeed', Math.floor(Math.random() * 9999) + 1));
		controls.append(dec, input, inc, rand);
		row.appendChild(controls);
		parent.appendChild(row);
		UI.refs.seedInput = input;
	},

	mount(handlers) {
		if (UI.mounted) return;
		UI.mounted = true;
		UI.handlers = handlers;
		UI.panel = document.getElementById('panel');
		UI.toggleBtn = document.getElementById('panel-toggle');
		UI.body = document.getElementById('panel-body');
		UI.hint = document.getElementById('hint');
		UI.hintText = document.getElementById('hint-text');
		UI.canvas = document.getElementById('canv');
		UI.toggleBtn.addEventListener('click', () => UI.setOpen(!UI.open));

		const sceneSec = UI.makeSection('Scene');
		UI.segs.scene = UI.makeSeg('Scene', UI.SCENES, handlers.onScene, 6, true);
		for (let i = 0; i < UI.GLASS_SCENES.length; i++) {
			const g = UI.GLASS_SCENES[i];
			const btn = UI.el('button', 'seg-btn span-2', g.label);
			btn.type = 'button';
			btn.hidden = true;
			btn.setAttribute('aria-pressed', 'false');
			btn.addEventListener('click', () => handlers.onScene(g.id));
			UI.segs.scene.group.appendChild(btn);
			UI.segs.scene.buttons.set(g.id, btn);
		}
		sceneSec.appendChild(UI.segs.scene.group);
		UI.refs.sceneNote = UI.el('p', 'scene-note');
		sceneSec.appendChild(UI.refs.sceneNote);
		const sceneActions = UI.el('div', 'grid-2 mt-3');
		const resetBtn = UI.el('button', 'btn', '↻ restart');
		resetBtn.type = 'button';
		resetBtn.addEventListener('click', handlers.onReset);
		UI.refs.resetBtn = resetBtn;
		UI.toggles.paused = UI.makeToggle('paused', v => handlers.onParam('paused', v));
		sceneActions.append(resetBtn, UI.toggles.paused.btn);
		sceneSec.appendChild(sceneActions);

		const terrainSec = UI.makeSection('Terrain');
		UI.sections.terrain = terrainSec;
		const terrainStack = UI.el('div', 'stack');
		UI.makeSeedRow(terrainStack);
		UI.makeSliders(UI.TERRAIN_SLIDERS, terrainStack);
		const mapWrap = document.createElement('div');
		const mapHead = UI.el('div', 'seg-head');
		mapHead.appendChild(UI.el('span', 'seg-label', 'Map view'));
		UI.refs.mapViewSub = UI.el('span', 'seg-sub', 'heightmap overlay');
		mapHead.appendChild(UI.refs.mapViewSub);
		UI.segs.mapView = UI.makeSeg('Map view', UI.MAP_VIEWS, handlers.onMapView, 5, false);
		mapWrap.append(mapHead, UI.segs.mapView.group);
		terrainStack.appendChild(mapWrap);
		terrainSec.appendChild(terrainStack);

		const bankSec = UI.makeSection('Bank Sediment', 'defaults', handlers.onResetRiverDefaults);
		UI.sections.banks = bankSec;
		const bankStack = UI.el('div', 'stack');
		UI.makeSliders(UI.BANK_SLIDERS, bankStack);
		bankSec.appendChild(bankStack);

		const eroSec = UI.makeSection('Erosion & Sediment', 'defaults', handlers.onResetRiverDefaults);
		UI.sections.erosion = eroSec;
		const eroStack = UI.el('div', 'stack');
		UI.makeSliders(UI.EROSION_SLIDERS, eroStack);
		eroSec.appendChild(eroStack);

		const riverSec = UI.makeSection('River & Particles', 'defaults', handlers.onResetRiverDefaults);
		UI.sections.river = riverSec;
		const riverStack = UI.el('div', 'stack');
		UI.makeSliders(UI.RIVER_SLIDERS, riverStack);
		riverSec.appendChild(riverStack);

		const partSec = UI.makeSection('Particles');
		UI.sections.particles = partSec;
		const gravRow = UI.el('label', 'check-row');
		const gravInput = document.createElement('input');
		gravInput.type = 'checkbox';
		gravInput.addEventListener('change', () => handlers.onParam('gravity', !!gravInput.checked));
		gravRow.append(gravInput, UI.el('span', '', 'Gravity'));
		partSec.append(gravRow, UI.el('p', 'note mt-2', 'Pulls the particles downward; turn it off for free flight.'));
		UI.refs.gravityInput = gravInput;

		const repSec = UI.makeSection('Report');
		const repGrid = UI.el('div', 'grid-2');
		UI.copyBtns.params = UI.makeCopyButton('Parameters', handlers.onCopyParams);
		UI.copyBtns.topology = UI.makeCopyButton('Topology', handlers.onCopyTopology);
		repGrid.append(UI.copyBtns.params.btn, UI.copyBtns.topology.btn);
		repSec.append(repGrid, UI.el('p', 'note mt-2', 'Copy compact plain text to clipboard for chat.'));

		const ptrSec = UI.makeSection('Pointer');
		const ptrStack = UI.el('div', 'stack');
		UI.makeSliders(UI.POINTER_SLIDERS, ptrStack);
		UI.refs.riverPtrNote = UI.el('p', 'note', 'Move across the vessel to push river banks and deflect particles.');
		ptrStack.appendChild(UI.refs.riverPtrNote);
		const toolWrap = document.createElement('div');
		const toolHead = UI.el('div', 'seg-head');
		toolHead.append(UI.el('span', 'seg-label', 'Primary button / tap'), UI.el('span', 'seg-sub', 'RMB always sinks'));
		const allTools = [{ id: 'orbit', label: 'rotate' }].concat(UI.TOOLS);
		UI.segs.primary = UI.makeSeg('Primary button action', allTools, handlers.onPrimary, 4, false);
		UI.segs.primary.buttons.get('orbit').hidden = true;
		toolWrap.append(toolHead, UI.segs.primary.group);
		ptrStack.appendChild(toolWrap);
		UI.refs.toolWrap = toolWrap;
		ptrSec.appendChild(ptrStack);

		const filmSec = UI.makeSection('Film');
		const filmStack = UI.el('div', 'stack');
		UI.makeSliders(UI.FILM_SLIDERS, filmStack);
		filmSec.appendChild(filmStack);

		const viewSec = UI.makeSection('View');
		const viewGrid = UI.el('div', 'grid-2');
		UI.toggles.dots = UI.makeToggle('dots', handlers.onDots);
		UI.toggles.fill = UI.makeToggle('cell tint', handlers.onFill);
		viewGrid.append(UI.toggles.dots.btn, UI.toggles.fill.btn);
		const glassRow = UI.el('label', 'check-row mt-3');
		const glassInput = document.createElement('input');
		glassInput.type = 'checkbox';
		glassInput.addEventListener('change', () => {
			if (handlers.onGlass) handlers.onGlass(!!glassInput.checked);
		});
		glassRow.append(glassInput, UI.el('span', '', '3D glass (experimental)'));
		const glassHost = UI.el('div', 'stack mt-3');
		glassHost.id = 'glass-controls';
		glassHost.hidden = true;
		UI.refs.glassInput = glassInput;
		UI.refs.glassHost = glassHost;
		viewSec.append(viewGrid, glassRow, glassHost);

		const keySec = UI.makeSection('Keys');
		const dl = UI.el('dl', 'keys-list');
		for (let i = 0; i < UI.KEYS.length; i++) {
			const [k, d] = UI.KEYS[i];
			const dt = document.createElement('dt');
			dt.appendChild(UI.el('kbd', '', k));
			dl.append(dt, UI.el('dd', '', d));
		}
		keySec.appendChild(dl);

		const hudRoot = document.getElementById('hud');
		const nodes = hudRoot.querySelectorAll('[data-hud]');
		for (let i = 0; i < nodes.length; i++) {
			UI.hud[nodes[i].getAttribute('data-hud')] = nodes[i];
		}
	},

	setOpen(open) {
		UI.open = !!open;
		UI.panel.classList.toggle('open', UI.open);
		UI.toggleBtn.setAttribute('aria-expanded', UI.open ? 'true' : 'false');
		UI.toggleBtn.textContent = UI.open ? 'close' : 'controls';
	},

	hideHint() {
		UI.hint.classList.add('faded');
		UI.hint.setAttribute('aria-hidden', 'true');
	},

	setHint(key) {
		const parts = UI.HINTS[key];
		const el = UI.hintText;
		el.textContent = '';
		for (let i = 0; i < parts.length; i++) {
			const part = parts[i];
			if (typeof part === 'string') el.appendChild(document.createTextNode(part));
			else el.appendChild(UI.el('span', part[1], part[0]));
		}
	},

	syncParam(key, value) {
		if (key === 'terrainSeed') {
			if (UI.refs.seedInput) UI.refs.seedInput.value = String(Math.round(value));
			return;
		}
		if (key === 'gravity') {
			if (UI.refs.gravityInput) UI.refs.gravityInput.checked = !!value;
			return;
		}
		if (key === 'paused') {
			if (UI.toggles.paused) UI.toggles.paused.set(!!value);
			if (UI.hud.paused) UI.hud.paused.hidden = !value;
			UI.prevHud.paused = !!value;
			return;
		}
		const entry = UI.sliders.get(key);
		if (!entry) return;
		const { spec, input, val, noteEl } = entry;
		const pct = Math.max(0, Math.min(100, ((value - spec.min) / (spec.max - spec.min)) * 100));
		input.value = String(value);
		input.style.setProperty('--p', `${pct}%`);
		val.textContent = spec.format(value);
		if (key === 'magnet' && noteEl) noteEl.textContent = UI.magnetNote(value);
	},

	syncParams(params) {
		for (const key in params) UI.syncParam(key, params[key]);
	},

	syncScene(scene, mapView, coarse) {
		const isRiver = SIM.isRiverScene(scene);
		const isErosion = SIM.isErosionScene(scene);
		const isBanks = scene === 'banks';

		UI.setSegValue(UI.segs.scene, scene);
		UI.refs.sceneNote.textContent = UI.SCENE_NOTES[scene] || '';
		UI.refs.resetBtn.textContent = isRiver ? '↻ restart' : '↻ reshuffle';

		UI.sections.terrain.hidden = !isRiver;
		UI.sections.banks.hidden = !isBanks;
		UI.sections.erosion.hidden = !isErosion;
		UI.sections.river.hidden = !isRiver;
		UI.sections.particles.hidden = scene !== 'particles';

		UI.sliders.get('bankErode').row.hidden = isBanks;
		UI.sliders.get('helicalShift').row.hidden = isBanks;
		UI.sliders.get('erodeRate').noteEl.textContent = isBanks
			? 'how fast pressed outer segments shave ground into bank storage'
			: 'how quickly undersaturated flow cuts terrain and banks';
		UI.sliders.get('depositRate').noteEl.textContent = isBanks
			? 'how fast shrinking or overloaded segments deposit raised bars'
			: 'how quickly loaded flow drops sediment (point bars)';
		UI.sliders.get('shrinkSpeed').noteEl.textContent = isBanks
			? 'stocked shores retreat briskly to build bars · empty shores shrink slowly'
			: 'how fast banks pull inward around the stream';

		const deltaBtn = UI.segs.mapView.buttons.get('delta');
		deltaBtn.hidden = !isErosion;
		UI.segs.mapView.group.style.gridTemplateColumns = `repeat(${isErosion ? 5 : 4}, minmax(0, 1fr))`;
		UI.refs.mapViewSub.textContent = isErosion && mapView === 'delta' ? 'teal cut · gold fill' : 'heightmap overlay';

		UI.refs.riverPtrNote.hidden = !isRiver;
		UI.refs.toolWrap.hidden = isRiver && scene !== 'lab';

		UI.canvas.setAttribute(
			'aria-label',
			isRiver
				? 'River bank soap film simulation. Particles roll downhill and shape shrinking film walls. Move the pointer to push banks.'
				: 'Soap film simulation. Move the pointer to push films, hold the left button to add gas, the right button to sink gas.',
		);

		const hintKey = isBanks ? 'banks' : isErosion ? 'erosion' : isRiver ? 'river' : scene === 'particles' ? 'particles' : coarse ? 'coarse' : 'fine';
		UI.setHint(hintKey);

		UI.hud['particles-wrap'].hidden = !(isRiver || scene === 'particles');
		UI.hud['erosion-wrap'].hidden = !isErosion;
		UI.hud['bank-wrap'].hidden = !isBanks;
		UI.hud['hover-dh-wrap'].hidden = !isErosion;
		UI.hud.formula.textContent = isRiver ? '−∇(h + tilt)' : 'p·v = n·r·t';
	},

	syncView(mapView, primary, dots, fill, isErosion) {
		UI.setSegValue(UI.segs.mapView, mapView);
		UI.refs.mapViewSub.textContent = isErosion && mapView === 'delta' ? 'teal cut · gold fill' : 'heightmap overlay';
		UI.setSegValue(UI.segs.primary, primary);
		UI.toggles.dots.set(dots);
		UI.toggles.fill.set(fill);
	},

	syncGlass(on, scene, glassMode) {
		const active = !!on;
		const isGallery = active && !!glassMode && glassMode !== 'live';
		if (UI.refs.glassInput) UI.refs.glassInput.checked = active;
		if (UI.segs.scene) {
			for (let i = 0; i < UI.GLASS_SCENES.length; i++) {
				const btn = UI.segs.scene.buttons.get(UI.GLASS_SCENES[i].id);
				if (btn) btn.hidden = !active;
			}
			const voidBtn = UI.segs.scene.buttons.get('void');
			if (voidBtn) voidBtn.style.gridColumn = active ? 'span 6' : '';
			if (scene) UI.setSegValue(UI.segs.scene, isGallery ? glassMode : scene);
		}
		if (isGallery) {
			UI.refs.sceneNote.textContent = UI.SCENE_NOTES[glassMode] || '';
			UI.refs.resetBtn.textContent = '↻ reset view';
			UI.sections.terrain.hidden = true;
			UI.sections.banks.hidden = true;
			UI.sections.erosion.hidden = true;
			UI.sections.river.hidden = true;
			UI.sections.particles.hidden = true;
			UI.refs.riverPtrNote.hidden = true;
		}
		if (UI.segs.primary) {
			const btns = UI.segs.primary.buttons;
			const isRiver = !!scene && SIM.isRiverScene(scene);
			const riverOnly = isRiver && scene !== 'lab';
			const orbitBtn = btns.get('orbit');
			if (orbitBtn) orbitBtn.hidden = !active;
			let cols = active ? 1 : 0;
			for (let i = 0; i < UI.TOOLS.length; i++) {
				const id = UI.TOOLS[i].id;
				const btn = btns.get(id);
				if (!btn) continue;
				const show = !isGallery && (!active || !riverOnly || id === 'none');
				btn.hidden = !show;
				if (show) cols++;
			}
			UI.segs.primary.group.style.gridTemplateColumns = `repeat(${Math.max(cols, 1)}, minmax(0, 1fr))`;
			UI.refs.toolWrap.hidden = !active && riverOnly;
		}
	},

	setCopied(kind) {
		for (const key in UI.copyBtns) {
			const entry = UI.copyBtns[key];
			const on = key === kind;
			entry.btn.classList.toggle('is-copied', on);
			entry.btn.textContent = on ? 'Copied' : entry.label;
		}
	},

	updateHud(h, isRiver, isErosion, isBanks) {
		const dom = UI.hud;
		const prev = UI.prevHud;
		if (h.cells !== prev.cells) { prev.cells = h.cells; dom.cells.textContent = String(h.cells); }
		if (h.points !== prev.points) { prev.points = h.points; dom.points.textContent = String(h.points); }
		if (h.junctions !== prev.junctions) { prev.junctions = h.junctions; dom.junctions.textContent = String(h.junctions); }
		if (h.particles !== prev.particles) { prev.particles = h.particles; dom.particles.textContent = String(h.particles); }
		if (h.fps !== prev.fps) { prev.fps = h.fps; dom.fps.textContent = String(h.fps); }
		if (h.paused !== prev.paused) { prev.paused = h.paused; dom.paused.hidden = !h.paused; }
		if (isErosion) {
			const er = h.eroded.toFixed(1);
			if (er !== prev.eroded) { prev.eroded = er; dom.eroded.textContent = er; }
			const dep = h.deposited.toFixed(1);
			if (dep !== prev.deposited) { prev.deposited = dep; dom.deposited.textContent = dep; }
			if (isBanks) {
				const bk = h.bank.toFixed(1);
				if (bk !== prev.bank) { prev.bank = bk; dom.bank.textContent = bk; }
			}
		}
		if (h.hover !== prev.hover || isRiver !== prev.isRiver) {
			prev.hover = h.hover;
			prev.isRiver = isRiver;
			dom['hover-river'].hidden = !(h.hover && isRiver);
			dom['hover-cell'].hidden = !(h.hover && !isRiver);
			dom.formula.hidden = h.hover;
		}
		if (!h.hover) return;
		if (isRiver) {
			if (h.inRiver !== prev.inRiver) {
				prev.inRiver = h.inRiver;
				dom['hover-kind'].textContent = h.inRiver ? 'river' : 'land';
				dom['hover-kind'].className = h.inRiver ? 'c-river' : 'c-dim';
			}
			const hs = h.height.toFixed(3);
			if (hs !== prev.height) { prev.height = hs; dom['hover-h'].textContent = hs; }
			if (isErosion) {
				const ds = UI.fmtSigned(h.delta, 3);
				if (ds !== prev.delta) { prev.delta = ds; dom['hover-dh'].textContent = ds; }
				const cls = h.delta > 0.0005 ? 'c-gold' : h.delta < -0.0005 ? 'c-cyan' : 'c-mid';
				if (cls !== prev.deltaCls) { prev.deltaCls = cls; dom['hover-dh'].className = cls; }
			}
			const gs = h.ground.toFixed(3);
			if (gs !== prev.ground) { prev.ground = gs; dom['hover-g'].textContent = gs; }
			const ss = h.slope.toFixed(4);
			if (ss !== prev.slope) { prev.slope = ss; dom['hover-slope'].textContent = ss; }
			return;
		}
		const ps = h.p.toFixed(3);
		if (ps !== prev.p) { prev.p = ps; dom['hover-p'].textContent = ps; }
		const gas = UI.fmtGas(h.gas);
		if (gas !== prev.gas) { prev.gas = gas; dom['hover-gas'].textContent = gas; }
	},
};

if (typeof module !== 'undefined') module.exports = UI;
