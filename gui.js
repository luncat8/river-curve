// owns: sidebar controls, source selection/popup, and canvas pointer interactions.
// edit for: control ranges, source actions, and status text.

const gui = {
	selectedSource: null,
	statusFrame: 0,
	init,
	update,
	drawOverlay,
};

function init() {
	$('ui-engine').value = sim.engine;
	$('ui-feed').value = hydro.params.sourceFeed;
	$('ui-tight').value = hydro.params.tightMode;
	$('ui-speed').addEventListener('input', () => {
		sim.speed = Number($('ui-speed').value);
		$('ui-speed-out').textContent = sim.speed.toFixed(1) + '×';
	});
	$('ui-engine').addEventListener('change', () => sim.setEngine($('ui-engine').value));
	$('ui-feed').addEventListener('change', () => { hydro.params.sourceFeed = $('ui-feed').value; });
	$('ui-tight').addEventListener('change', () => { hydro.params.tightMode = $('ui-tight').value; });
	$('ui-view').addEventListener('change', () => { render.viewMode = $('ui-view').value; });
	bindSlider('ui-slope', 'ui-slope-out', value => {
		terrain.slope = value;
		graph.refreshPotentials();
	}, 3);
	bindSlider('ui-noise', 'ui-noise-out', value => { terrain.noiseAmplitude = value; }, 2, '×');
	bindSlider('ui-erode', 'ui-erode-out', value => {
		hydro.params.vErode = value;
		if (hydro.params.vDeposit >= value - 0.05) {
			hydro.params.vDeposit = Math.max(0.1, value - 0.05);
			$('ui-deposit').value = hydro.params.vDeposit;
			$('ui-deposit-out').textContent = hydro.params.vDeposit.toFixed(2);
		}
	}, 2);
	bindSlider('ui-deposit', 'ui-deposit-out', value => {
		hydro.params.vDeposit = Math.min(value, hydro.params.vErode - 0.05);
		if (hydro.params.vDeposit !== value) {
			$('ui-deposit').value = hydro.params.vDeposit;
			$('ui-deposit-out').textContent = hydro.params.vDeposit.toFixed(2);
		}
	}, 2);
	$('ui-reset').addEventListener('click', resetMap);
	$('canv').addEventListener('click', onMapClick);
	$('canv').addEventListener('contextmenu', onMapContextMenu);
	$('ui-src-slider').addEventListener('input', updateSourceQ);
	$('ui-src-remove').addEventListener('click', retireSelected);
	window.addEventListener('resize', positionSelected);
	window.addEventListener('keydown', onGuiKey);
	setStatus('Click the map to add a spring.');
}

function bindSlider(inputId, outputId, apply, decimals, suffix) {
	const input = $(inputId);
	const output = $(outputId);
	input.addEventListener('input', () => {
		const value = Number(input.value);
		apply(value);
		output.textContent = Number(input.value).toFixed(decimals) + (suffix || '');
	});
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
		setStatus('Unable to add a spring: the graph has reached its node or reach limit.');
		return;
	}
	selectSource(source);
	setStatus('Spring added. Its channel joins the first river it reaches.');
}

function onMapContextMenu(event) {
	event.preventDefault();
	const point = render.screenToMap(event.clientX, event.clientY);
	if (!point) return;
	const hit = graph.findNode(point.x, point.y, 8);
	if (hit && hit.kind === 'source') {
		gui.selectedSource = hit;
		retireSelected();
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
	node.qSrc = Number($('ui-src-slider').value);
	$('ui-src-q').textContent = node.qSrc.toFixed(1);
}

function retireSelected() {
	const node = gui.selectedSource;
	if (!graph.removeSource(node)) return hideSourcePopup();
	gui.selectedSource = null;
	hideSourcePopup();
	setStatus('Spring retired. Its carved channel remains in the terrain.');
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
		sources++;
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
