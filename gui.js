// owns: sidebar controls, parameter registry, source selection/popup, and canvas pointer interactions.
// edit for: control ranges/defaults/formats, source actions, and status text.

const riverPresets = {
	meanders: { engine: 'banks', feed: 'loop', tight: 'sinLaw', view: 'natural', speed: 8,
		slope: 0.081, noise: 2.30, seed: 3, erode: 0.85, deposit: 0.65 },
	gentle: { engine: 'banks', feed: 'loop', tight: 'dampCut', view: 'natural', speed: 4,
		slope: 0.020, noise: 1, seed: 42, erode: 0.90, deposit: 0.75 },
	clear: { engine: 'banks', feed: 'clear', tight: 'sinLaw', view: 'natural', speed: 4,
		slope: 0.045, noise: 1.5, seed: 17, erode: 0.85, deposit: 0.60 },
	centerline: { engine: 'centerline', feed: 'loop', tight: 'elastic', view: 'curvature', speed: 4,
		slope: 0.030, noise: 1, seed: 7, erode: 0.90, deposit: 0.70 },
};

const guiParams = [
	{ id: 'engine', el: 'ui-engine', evt: 'change', fmt: String,
		get: () => sim.engine,
		set: v => setSelect('ui-engine', v, sim.setEngine) },
	{ id: 'feed', el: 'ui-feed', evt: 'change', fmt: String,
		get: () => hydro.params.sourceFeed,
		set: v => setSelect('ui-feed', v, value => { hydro.params.sourceFeed = value; }) },
	{ id: 'tight', el: 'ui-tight', evt: 'change', fmt: String,
		get: () => hydro.params.tightMode,
		set: v => setSelect('ui-tight', v, value => { hydro.params.tightMode = value; }) },
	{ id: 'view', el: 'ui-view', evt: 'change', fmt: String,
		get: () => render.viewMode,
		set: v => setSelect('ui-view', v, value => { render.viewMode = value; }) },
	{ id: 'speed', el: 'ui-speed', evt: 'input', fmt: v => v.toFixed(1),
		get: () => sim.speed,
		set: v => { sim.speed = setRange('ui-speed', 'ui-speed-out', v, 1, '×'); } },
	{ id: 'slope', el: 'ui-slope', evt: 'input', fmt: v => v.toFixed(3),
		get: () => terrain.slope,
		set: v => {
			terrain.slope = setRange('ui-slope', 'ui-slope-out', v, 3);
			graph.refreshPotentials();
		} },
	{ id: 'noise', el: 'ui-noise', evt: 'input', fmt: v => v.toFixed(2),
		get: () => terrain.noiseAmplitude,
		set: v => { terrain.noiseAmplitude = setRange('ui-noise', 'ui-noise-out', v, 2, '×'); } },
	{ id: 'seed', el: 'ui-seed', evt: 'change', fmt: v => String(v),
		get: () => Number($('ui-seed').value) >>> 0,
		set: v => { $('ui-seed').value = Math.min(4294967295, Math.max(0, Math.floor(Number(v) || 0))); } },
	{ id: 'erode', el: 'ui-erode', evt: 'input', fmt: v => v.toFixed(2),
		get: () => hydro.params.vErode,
		set: v => {
			const value = setRange('ui-erode', 'ui-erode-out', v, 2);
			hydro.params.vErode = value;
			if (hydro.params.vDeposit >= value - 0.05) {
				hydro.params.vDeposit = Math.max(0.1, value - 0.05);
				$('ui-deposit').value = hydro.params.vDeposit;
				$('ui-deposit-out').textContent = hydro.params.vDeposit.toFixed(2);
			}
		} },
	{ id: 'deposit', el: 'ui-deposit', evt: 'input', fmt: v => v.toFixed(2),
		get: () => hydro.params.vDeposit,
		set: v => {
			const input = $('ui-deposit');
			input.value = v;
			const shown = Number(input.value);
			const value = Math.min(shown, hydro.params.vErode - 0.05);
			if (value !== shown) input.value = value;
			hydro.params.vDeposit = value;
			$('ui-deposit-out').textContent = value.toFixed(2);
		} },
];

const gui = {
	selectedSource: null,
	statusFrame: 0,
	params: guiParams,
	init,
	update,
	drawOverlay,
	setParam,
	setStatus,
	resetMap,
};

function init() {
	for (const param of guiParams) {
		param.set(riverPresets.meanders[param.id]);
		param.def = param.fmt(param.get());
		$(param.el).addEventListener(param.evt, () => param.set($(param.el).value));
	}
	$('ui-preset').value = 'meanders';
	$('ui-preset').addEventListener('change', () => {
		const preset = riverPresets[$('ui-preset').value];
		if (!preset) return;
		for (const param of guiParams) param.set(preset[param.id]);
		resetMap();
		share.syncUrl();
	});
	$('ui-reset').addEventListener('click', resetMap);
	$('canv').addEventListener('click', onMapClick);
	$('canv').addEventListener('contextmenu', onMapContextMenu);
	$('ui-src-slider').addEventListener('input', updateSourceQ);
	$('ui-src-stop').addEventListener('click', stopSelected);
	window.addEventListener('resize', positionSelected);
	window.addEventListener('keydown', onGuiKey);
	setStatus('Click the map to add a water source.');
}

function setSelect(id, value, apply) {
	const input = $(id);
	input.value = value;
	if (input.value === value) apply(value);
}

function setRange(id, outputId, value, decimals, suffix) {
	const input = $(id);
	input.value = value;
	const number = Number(input.value);
	$(outputId).textContent = number.toFixed(decimals) + (suffix || '');
	return number;
}

function setParam(id, value) {
	const param = guiParams.find(item => item.id === id);
	if (!param) return false;
	param.set(value);
	return true;
}

function resetMap() {
	const seed = Number($('ui-seed').value) >>> 0;
	terrain.reset(seed);
	graph.initReach(sim.engine);
	sim.graphMode = true;
	sim.channel = graph.reaches[0].channel;
	render.overlayGraph = true;
	gui.selectedSource = null;
	hideSourcePopup();
	setStatus('Generated seed ' + seed + ' with ' + terrain.noiseAmplitude.toFixed(2) + '× terrain noise.');
}

function onMapClick(event) {
	if (event.button !== 0) return;
	const point = render.screenToMap(event.clientX, event.clientY);
	if (!point) return;
	const hit = graph.findNode(point.x, point.y, 7);
	if (hit) {
		if (hit.kind === 'source') selectSource(hit);
		else setStatus('That point is a ' + hit.kind + ' node.');
		return;
	}
	if (!sim.graphMode) setGraphMode(true);
	const source = graph.spawnSource(point.x, point.y, 1);
	if (!source) {
		setStatus('Unable to add a water source: the graph has reached its node or reach limit.');
		return;
	}
	selectSource(source);
	setStatus('Water source added. Its channel joins the first river it reaches.');
}

function onMapContextMenu(event) {
	event.preventDefault();
	const point = render.screenToMap(event.clientX, event.clientY);
	if (!point) return;
	const hit = graph.findNode(point.x, point.y, 8);
	if (hit && hit.kind === 'source') {
		gui.selectedSource = hit;
		stopSelected();
	}
}

function selectSource(node) {
	gui.selectedSource = node;
	$('ui-src-slider').value = node.qSrc.toFixed(1);
	$('ui-src-q').textContent = node.qSrc.toFixed(1);
	positionSelected();
	$('ui-src-pop').hidden = false;
}

function updateSourceQ() {
	const node = gui.selectedSource;
	if (!node || !node.active || node.kind !== 'source') return hideSourcePopup();
	graph.setSourceDischarge(node, Number($('ui-src-slider').value));
	$('ui-src-q').textContent = node.qSrc.toFixed(1);
}

function stopSelected() {
	const node = gui.selectedSource;
	if (!graph.setSourceDischarge(node, 0)) return hideSourcePopup();
	$('ui-src-slider').value = '0';
	$('ui-src-q').textContent = '0.0';
	setStatus('Water stopped. The connected shores will settle as flow drains away.');
}

function positionSelected() {
	const node = gui.selectedSource;
	if (!node || !node.active || node.kind !== 'source') return hideSourcePopup();
	const point = render.mapToScreen(node.x, node.y);
	const popup = $('ui-src-pop');
	const left = Math.min(window.innerWidth - 204, Math.max(8, point.x + 14));
	const top = Math.min(window.innerHeight - 130, Math.max(8, point.y - 24));
	popup.style.left = left + 'px';
	popup.style.top = top + 'px';
}

function hideSourcePopup() {
	$('ui-src-pop').hidden = true;
}

function onGuiKey(event) {
	if (event.target && /INPUT|SELECT|BUTTON/.test(event.target.tagName)) return;
	if (event.key === 'Escape') {
		gui.selectedSource = null;
		hideSourcePopup();
	}
}

function update() {
	gui.statusFrame++;
	if (gui.statusFrame % 15 !== 0) return;
	let sources = 0;
	let discharge = 0;
	for (let i = 0; i < graph.nodes.length; i++) {
		const node = graph.nodes[i];
		if (node.kind !== 'source') continue;
		if (node.qSrc > 0) sources++;
		discharge += node.qSrc;
	}
	const drift = graph.systemMass() - graph.initialMass;
	setStatus(sim.engine + ' · ' + sources + ' spring' + (sources === 1 ? '' : 's') +
		' · Q ' + discharge.toFixed(2) + ' · sediment/terrain drift ' + drift.toFixed(3));
}

function setStatus(message) {
	$('ui-status').textContent = message;
}

function drawOverlay(ctx) {
	if (!sim.graphMode) return;
	for (let i = 0; i < graph.nodes.length; i++) {
		const node = graph.nodes[i];
		if (!node.active || node.kind !== 'source') continue;
		ctx.beginPath();
		ctx.arc(node.x, node.y, node.r + 0.75, 0, Math.PI * 2);
		ctx.fillStyle = gui.selectedSource === node ? 'rgba(188, 235, 148, 0.95)' : 'rgba(123, 211, 194, 0.9)';
		ctx.fill();
		ctx.beginPath();
		ctx.arc(node.x, node.y, Math.max(0.8, node.r * 0.35), 0, Math.PI * 2);
		ctx.fillStyle = '#24342b';
		ctx.fill();
	}
}
