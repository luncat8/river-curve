// owns: boot and wiring only
// edit for: load order, boot, wiring

const $ = id => document.getElementById(id);

const APP = {
	map: null,
	path: null,
	seed: 7,
	depth: 0.05,
	scene: { map: null, river: null },
};

function draw() {
	RENDER.draw(APP.scene);
}

function wire() {
	UI.section('Terrain');
	UI.slider({
		id: 'noise',
		label: 'Noise amplitude',
		min: 0,
		max: 0.2,
		step: 0.01,
		value: 0.1,
		onInput: value => {
			MAP.generate(APP.map, APP.seed, value);
			APP.path = BED.generate(APP.map, APP.map.nx >> 1, 0, RIVER.BAND);
			APP.scene.river = RIVER.create(APP.map, APP.path);
			draw();
		},
	});
	UI.slider({
		id: 'tilt',
		label: 'Global tilt',
		min: 0,
		max: 0.2,
		step: 0.005,
		value: 0.05,
		onInput: value => {
			APP.map.tilt = value;
			for (const reach of APP.scene.river.reaches) RIVER.refresh(APP.map, reach);
			draw();
		},
	});
	UI.section('Views');
	UI.segment({
		id: 'map-view',
		label: 'Map',
		options: [
			{ id: 'height', label: 'Height' },
			{ id: 'gradient', label: 'Total height gradient' },
		],
		value: RENDER.mapView,
		onInput: value => {
			RENDER.setMapView(value);
			draw();
		},
	});
	UI.segment({
		id: 'river-view',
		label: 'River',
		options: [
			{ id: 'speed', label: 'Speed' },
			{ id: 'sediments', label: 'Sediments' },
			{ id: 'curvature', label: 'Curvature' },
		],
		value: RENDER.riverView,
		onInput: value => {
			RENDER.setRiverView(value);
			draw();
		},
	});
	window.addEventListener('resize', () => {
		RENDER.resize();
		draw();
	});
}

function boot() {
	const canvas = $('canv');
	if (!canvas) return;
	APP.map = MAP.create(APP.depth);
	APP.map.tilt = 0.05;
	MAP.generate(APP.map, APP.seed, 0.1);
	APP.path = BED.generate(APP.map, APP.map.nx >> 1, 0, RIVER.BAND);
	APP.scene.map = APP.map;
	APP.scene.river = RIVER.create(APP.map, APP.path);
	RENDER.init(canvas);
	UI.mount();
	RENDER.resize();
	wire();
	draw();
}

if (typeof document !== 'undefined') boot();
if (typeof module !== 'undefined') module.exports = APP;
