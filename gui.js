// owns: sidebar controls, parameter registry, source selection/popup, and canvas pointer interactions.
// edit for: control ranges/defaults/formats, source actions, and status text.

const riverPresets = {
	meanders: { mode: 'shores', feed: 'loop', view: 'natural', speed: 8,
		slope: 0, noise: 2.30, seed: 3, erode: 0.85, shoreErode: 2.5, bedErode: 0.5 },
	gentle: { mode: 'shores', feed: 'loop', view: 'natural', speed: 4,
		slope: 0, noise: 1, seed: 42, erode: 0.90, shoreErode: 2.0, bedErode: 0.4 },
	clear: { mode: 'shores', feed: 'clear', view: 'natural', speed: 4,
		slope: 0, noise: 1.5, seed: 17, erode: 0.85, shoreErode: 2.5, bedErode: 0.5 },
	curvature: { mode: 'shores', feed: 'loop', view: 'curvature', speed: 4,
		slope: 0, noise: 1, seed: 7, erode: 0.90, shoreErode: 2.2, bedErode: 0.45 },
};

const guiParams = [
	{ id: 'mode', el: 'ui-mode', evt: 'change', fmt: String,
		get: () => graph.channelMode,
		set: v => setSelect('ui-mode', v, value => {
			if (value === graph.channelMode) return;
			graph.setMode(value);
			share.syncUrl();
		}) },
	{ id: 'feed', el: 'ui-feed', evt: 'change', fmt: String,
		get: () => hydro.params.sourceFeed,
		set: v => setSelect('ui-feed', v, value => { hydro.params.sourceFeed = value; }) },
	{ id: 'view', el: 'ui-view', evt: 'change', fmt: String,
		get: () => render.viewMode,
		set: v => setSelect('ui-view', v, value => { render.viewMode = value; }) },
	{ id: 'speed', el: 'ui-speed', evt: 'input', fmt: v => v.toFixed(1),
		get: () => sim.speed,
		set: v => { sim.speed = setRange('ui-speed', 'ui-speed-out', v, 1, '×'); } },
	// The map carries its own inclination; this is a uniform override, off at 0.
	{ id: 'slope', el: 'ui-slope', evt: 'input', fmt: v => v > 0 ? v.toFixed(3) : 'off',
		get: () => terrain.overrideSlope,
		set: v => {
			terrain.overrideSlope = setRange('ui-slope', 'ui-slope-out', v, 3);
			if (terrain.overrideSlope === 0) $('ui-slope-out').textContent = 'off';
			terrain.applySlope();
			graph.regenerate(Number($('ui-seed').value) >>> 0);
		} },
	{ id: 'noise', el: 'ui-noise', evt: 'input', fmt: v => v.toFixed(2),
		get: () => terrain.noiseAmplitude,
		// Amplitude is live: the heightmap rebuilds under the running river, so the
		// slider works during the simulation instead of arming the next rebuild.
		set: v => {
			const value = setRange('ui-noise', 'ui-noise-out', v, 2, '×');
			if (value === terrain.noiseAmplitude) return;
			terrain.noiseAmplitude = value;
			graph.regenerate(Number($('ui-seed').value) >>> 0);
		} },
	{ id: 'seed', el: 'ui-seed', evt: 'change', fmt: v => String(v),
		get: () => Number($('ui-seed').value) >>> 0,
		set: v => { $('ui-seed').value = Math.min(4294967295, Math.max(0, Math.floor(Number(v) || 0))); } },
	{ id: 'erode', el: 'ui-erode', evt: 'input', fmt: v => v.toFixed(2),
		get: () => hydro.params.erodeOnset,
		set: v => { hydro.params.erodeOnset = setRange('ui-erode', 'ui-erode-out', v, 2); } },
	// Two independent controls: how fast a shore moves sideways, and how fast the
	// bed cuts down. Neither implies the other.
	{ id: 'shoreErode', el: 'ui-shore-erode', evt: 'input', fmt: v => v.toFixed(2),
		get: () => hydro.params.shoreErode,
		set: v => { hydro.params.shoreErode = setRange('ui-shore-erode', 'ui-shore-erode-out', v, 2); } },
	{ id: 'bedErode', el: 'ui-bed-erode', evt: 'input', fmt: v => v.toFixed(2),
		get: () => hydro.params.bedErode,
		set: v => { hydro.params.bedErode = setRange('ui-bed-erode', 'ui-bed-erode-out', v, 2); } },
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

// A new heightmap does not erase the watershed: the live curves are stamped into
// the regenerated terrain, so noise and seed are applied without losing the river.
function resetMap() {
	const seed = Number($('ui-seed').value) >>> 0;
	graph.regenerate(seed);
	gui.selectedSource = null;
	hideSourcePopup();
	setStatus('Generated seed ' + seed + ' with ' + terrain.noiseAmplitude.toFixed(2) +
		'× terrain noise; the river was carved into the new map.');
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
	const source = graph.spawnSource(point.x, point.y, 1);
	if (!source) {
		setStatus('Unable to add a water source: the graph has reached its node or reach limit.');
		return;
	}
	selectSource(source);
	setStatus('Water source added. Its channel flows downhill until it meets another river or the map edge.');
}

function onMapContextMenu(event) {
	event.preventDefault();
	const point = render.screenToMap(event.clientX, event.clientY);
	if (!point) return;
	const hit = graph.findNode(point.x, point.y, 8);
	if (!hit || hit.kind !== 'source') return;
	gui.selectedSource = hit;
	stopSelected();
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
	setStatus(sources + ' spring' + (sources === 1 ? '' : 's') +
		' · Q ' + discharge.toFixed(2) + ' · sediment/terrain drift ' + drift.toFixed(3));
}

function setStatus(message) {
	$('ui-status').textContent = message;
}

function drawOverlay(ctx) {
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
