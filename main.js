// owns: application root, shared DOM lookup, event wiring, and browser boot
// edit for: script-facing controls, event bindings, and startup order

const $ = id => document.getElementById(id);
const appRoot = $('app-root');
const canvas = $('river-canvas');
const mapWrap = $('map-wrap');
const sourcePopover = $('source-popover');

function boot() {
	void appRoot;
	MAP.reset(1729);
	RENDER.init(canvas);
	UI.init($('settings-panel'), $('status-line'), sourcePopover);
	WORLD.reset();
	UI.restoreDefaults();
	UI.setActionState(WORLD.geometry);
	$('reset-action').addEventListener('click', resetScenario);
	$('pause-action').addEventListener('click', togglePause);
	$('engine-action').addEventListener('click', toggleGeometry);
	canvas.addEventListener('click', placeSource);
	mapWrap.addEventListener('pointermove', moveSourcePopover);
	mapWrap.addEventListener('pointerleave', hideSourcePopover);
	$('map-legend').textContent = RENDER.legend(UI.values.view);
	requestAnimationFrame(WORLD.frame);
}

function resetScenario() {
	WORLD.reset();
	UI.restoreDefaults();
	UI.setActionState(WORLD.geometry);
	$('pause-action').textContent = 'Pause';
	$('map-legend').textContent = RENDER.legend(UI.values.view);
}

function togglePause() {
	WORLD.togglePause();
	$('pause-action').textContent = WORLD.paused ? 'Resume' : 'Pause';
	WORLD.status();
}

function toggleGeometry() {
	WORLD.toggleGeometry();
	UI.setActionState(WORLD.geometry);
}

function placeSource(event) {
	if (event.target !== canvas) return;
	const point = RENDER.worldPoint(event);
	if (point.x < 0 || point.x > MAP.width || point.y < 0 || point.y > MAP.height) return;
	WORLD.placeSource(point.x, point.y, UI.placementValue);
	WORLD.status();
}

function moveSourcePopover(event) {
	if (event.target !== canvas) return;
	const point = RENDER.worldPoint(event);
	if (point.x < 0 || point.x > MAP.width || point.y < 0 || point.y > MAP.height) {
		sourcePopover.hidden = true;
		return;
	}
	const bounds = mapWrap.getBoundingClientRect();
	sourcePopover.hidden = false;
	sourcePopover.style.left = Math.min(bounds.width - 176, Math.max(10, event.clientX - bounds.left + 14)) + 'px';
	sourcePopover.style.top = Math.min(bounds.height - 74, Math.max(10, event.clientY - bounds.top + 14)) + 'px';
}

function hideSourcePopover() {
	sourcePopover.hidden = true;
}

function onParameterChange(key) {
	if (key === 'view') $('map-legend').textContent = RENDER.legend(UI.values.view);
}

UI.onChange = (key, value) => {
	WORLD.setParameter(key, value);
	onParameterChange(key);
};

boot();
