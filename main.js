// owns: boot and wiring only
// edit for: load order, boot, wiring

const $ = id => document.getElementById(id);

const APP = {
	map: null,
	path: null,
	seed: 7,
	depth: 0.05,
	noise: 0.1,
	tilt: 0.2,
	// inlet row as a fraction of the map height: keeps the source off the top border
	SOURCE_DROP: 0.2,
	// loop returns the sink export to the source instead of feeding the source sediment slider
	recycle: false,
	stepOptions: { recycle: false },
	// test scenes selectable from the panel. `default` walks the generated terrain, a named
	// preset digs its own channel into the same terrain. window.RIVER_PRESET only seeds the
	// initial selection (a deep link can still open straight into a scene).
	presets: { curved: { amplitude: 16, wavelength: 120 } },
	sceneId: (typeof window !== 'undefined' && window.RIVER_PRESET) || 'default',
	scene: { map: null, river: null },
	// simulation clock: sim-seconds per fixed step, steps per second at speed 1, speed multiplier
	speed: 1,
	paused: false,
	steps: 0,
	frameId: 0,
	lastTime: 0,
	accumulator: 0,
	dt: 0.25,
	STEPS_PER_SECOND: 60,
	maxStepsPerFrame: 32,
};

function draw() {
	RENDER.draw(APP.scene);
}

// advance the simulation by one fixed step
function advance() {
	if (!APP.scene.river) return;
	APP.stepOptions.recycle = APP.recycle;
	WATER.stepRiver(APP.map, APP.scene.river, APP.dt, WATER.DN_MAX, APP.stepOptions);
	APP.steps++;
}

// switch scene from the panel: the world is rebuilt from scratch on the selected preset
function setScene(id) {
	if (id !== 'default' && !APP.presets[id]) return;
	APP.sceneId = id;
	buildWorld();
	draw();
}

function buildWorld() {
	APP.map = MAP.create(APP.depth);
	APP.map.tilt = APP.tilt;
	MAP.generate(APP.map, APP.seed, APP.noise);
	const preset = APP.presets[APP.sceneId] || null;
	if (preset) {
		APP.path = BED.curvePath(APP.map, preset.amplitude, preset.wavelength, APP.SOURCE_DROP);
		BED.dig(APP.map, APP.path, RIVER.BAND);
	} else {
		APP.path = BED.generate(APP.map, APP.map.nx >> 1, Math.round((APP.map.ny - 1) * APP.SOURCE_DROP), RIVER.BAND);
	}
	APP.scene.map = APP.map;
	APP.scene.river = RIVER.create(APP.map, APP.path);
	// a loop is a closed basin: its water starts clear and only recycled export carries sediment
	WATER.seedSediment(APP.scene.river, APP.recycle ? 0 : LAW.SOURCE_SEDIMENT);
	WATER.ledgerStart(APP.map, APP.scene.river);
	APP.steps = 0;
	APP.accumulator = 0;
}

// real-time loop: wall time buys fixed steps at STEPS_PER_SECOND × speed, bounded per frame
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
		if (ran > 0) draw();
	}
	APP.frameId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(loop) : 0;
}

function startLoop() {
	if (typeof requestAnimationFrame !== 'function' || APP.frameId) return;
	APP.lastTime = 0;
	APP.frameId = requestAnimationFrame(loop);
}

// copy a report and flash the button label for a second so the click is visible
function flashCopied(button, text) {
	REPORT.copy(text);
	if (!button || !button.dataset) return;
	const label = button.textContent;
	button.textContent = 'Copied';
	button.dataset.copied = '1';
	setTimeout(() => {
		button.textContent = label;
		delete button.dataset.copied;
	}, 900);
}

// push a law constant back into its slider row so the panel always shows the clamped pair
function setLawSlider(id, key, value) {
	LAW[key] = value;
	UI.setSliderValue(id, value);
}

// live panel values as one plain object for REPORT.settings
function captureSettings() {
	const reach = APP.scene.river && APP.scene.river.reaches[0];
	return {
		speed: APP.speed,
		paused: APP.paused,
		steps: APP.steps,
		dt: APP.dt,
		seed: APP.seed,
		scene: APP.sceneId,
		noise: APP.noise,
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
		mapView: RENDER.mapView,
		riverView: RENDER.riverView,
	};
}

function wire() {
	UI.section('Simulation');
	UI.buttons({
		id: 'playback',
		label: 'Playback',
		options: [
			{
				id: 'play',
				label: 'Pause',
				onClick: button => {
					APP.paused = !APP.paused;
					APP.lastTime = 0;
					button.textContent = APP.paused ? 'Play' : 'Pause';
				},
			},
			{
				id: 'step',
				label: 'Step',
				onClick: () => {
					advance();
					draw();
				},
			},
			{
				id: 'reset',
				label: 'Reset',
				onClick: () => {
					buildWorld();
					draw();
				},
			},
		],
	});
	UI.segment({
		id: 'scene',
		label: 'Scene',
		value: APP.sceneId,
		options: [
			{ id: 'default', label: 'Default' },
			{ id: 'curved', label: 'Curved' },
		],
		onInput: setScene,
	});
	UI.slider({
		id: 'speed',
		label: 'Speed',
		min: 0,
		max: 32,
		step: 0.5,
		value: APP.speed,
		format: value => `${value.toFixed(2)}x`,
		onInput: value => {
			APP.speed = value;
		},
	});
	UI.section('River');
	UI.slider({
		id: 'discharge',
		label: 'Source Q',
		min: 0.005,
		max: 0.08,
		step: 0.005,
		value: RIVER.DISCHARGE,
		format: value => value.toFixed(3),
		onInput: value => {
			for (const reach of APP.scene.river.reaches) RIVER.setReachQ(APP.map, reach, value);
			draw();
		},
	});
	UI.slider({
		id: 'roughness',
		label: 'Roughness n',
		min: 0.01,
		max: 0.1,
		step: 0.01,
		value: RIVER.ROUGHNESS,
		format: value => value.toFixed(2),
		onInput: value => {
			for (const reach of APP.scene.river.reaches) RIVER.setRoughness(APP.map, reach, value);
			draw();
		},
	});
	UI.section('Sediment');
	UI.slider({
		id: 'erosion-rate',
		label: 'Erosion rate',
		min: 0,
		max: 0.05,
		step: 0.001,
		value: LAW.ERODE_RATE,
		format: value => value.toFixed(3),
		onInput: value => {
			LAW.ERODE_RATE = value;
		},
	});
	UI.slider({
		id: 'curv-knee',
		label: 'Curvature knee',
		min: 0.005,
		max: 0.06,
		step: 0.001,
		value: LAW.BEND_CURVATURE_KNEE,
		format: value => value.toFixed(3),
		onInput: value => {
			LAW.BEND_CURVATURE_KNEE = value;
			if (LAW.BEND_CURVATURE_SCALE <= value) {
				setLawSlider('curv-scale', 'BEND_CURVATURE_SCALE', value + 0.005);
			}
		},
	});
	UI.slider({
		id: 'curv-scale',
		label: 'Bend response scale',
		min: 0.02,
		max: 0.3,
		step: 0.005,
		value: LAW.BEND_CURVATURE_SCALE,
		format: value => value.toFixed(3),
		onInput: value => {
			LAW.BEND_CURVATURE_SCALE = value;
			if (LAW.BEND_CURVATURE_KNEE >= value) {
				setLawSlider('curv-knee', 'BEND_CURVATURE_KNEE', Math.max(0.005, value - 0.001));
			}
		},
	});
	UI.slider({
		id: 'source-sediment',
		label: 'Source sediment',
		min: 0,
		max: 1,
		step: 0.05,
		value: LAW.SOURCE_SEDIMENT,
		format: value => `${Math.round(value * 100)}%`,
		onInput: value => {
			LAW.SOURCE_SEDIMENT = value;
		},
	});
	UI.checkbox({
		id: 'recycle',
		label: 'Loop output to source',
		value: APP.recycle,
		onInput: value => {
			APP.recycle = value;
			UI.setDisabled('source-sediment', value);
		},
	});
	UI.slider({
		id: 'sediment-capacity',
		label: 'Sediment capacity',
		min: 0.01,
		max: 1,
		step: 0.01,
		value: LAW.SEDIMENT_CAPACITY,
		format: value => value.toFixed(2),
		onInput: value => {
			LAW.SEDIMENT_CAPACITY = value;
		},
	});
	UI.section('Terrain');
	UI.slider({
		id: 'noise',
		label: 'Noise amplitude',
		min: 0,
		max: 0.2,
		step: 0.01,
		value: APP.noise,
		onInput: value => {
			APP.noise = value;
			buildWorld();
			draw();
		},
	});
	UI.slider({
		id: 'tilt',
		label: 'Global tilt (±)',
		min: 0,
		max: 0.2,
		step: 0.01,
		value: APP.tilt,
		format: value => `±${value.toFixed(2)}`,
		onInput: value => {
			APP.tilt = value;
			for (const reach of APP.scene.river.reaches) RIVER.setTilt(APP.map, reach, value);
			draw();
		},
	});
	UI.section('Views');
	UI.segment({
		id: 'map-view',
		label: 'Map',
		options: [
			{ id: 'height', label: 'Height' },
			{ id: 'total', label: 'Total' },
			{ id: 'gradient', label: 'Total gradient' },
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
			{ id: 'width', label: 'Width' },
			{ id: 'curvature', label: 'Curvature' },
		],
		value: RENDER.riverView,
		onInput: value => {
			RENDER.setRiverView(value);
			draw();
		},
	});
	UI.section('Report');
	UI.buttons({
		id: 'report',
		label: 'Copy for chat',
		options: [
			{
				id: 'settings',
				label: 'Settings',
				onClick: button => flashCopied(button, REPORT.settings(captureSettings())),
			},
			{
				id: 'river',
				label: 'River data',
				onClick: button => flashCopied(button, REPORT.settings(captureSettings()) + '\n' + REPORT.river(APP.map, APP.scene.river)),
			},
		],
	});
	window.addEventListener('resize', () => {
		RENDER.resize();
		draw();
	});
	const canvas = $('canv');
	if (canvas) {
		canvas.addEventListener('pointermove', event => {
			RENDER.setPointer(event.clientX, event.clientY);
			draw();
		});
		canvas.addEventListener('pointerleave', () => {
			RENDER.clearPointer();
			draw();
		});
	}
}

function boot() {
	const canvas = $('canv');
	if (!canvas) return;
	buildWorld();
	RENDER.init(canvas);
	UI.mount();
	RENDER.resize();
	wire();
	draw();
	startLoop();
}

if (typeof document !== 'undefined') boot();
if (typeof module !== 'undefined') module.exports = APP;
