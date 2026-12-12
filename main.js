// owns: boot and wiring only
// edit for: load order, boot, wiring

var $ = id => document.getElementById(id);

var SETTINGS_DEFAULTS = {
	simSpeed: 1,
	Q: 3,
	tilt: 1,
	noiseAmp: 0.05,
	thr_e: 1,
	thr_d: 1,
	c_ref: 1,
	k_m: 0.5,
	thetaMaxDeg: 100,
	brake: 'damp+cut',
	k_e: 0.05,
	k_d: 0.1,
	d0: 0.5,
	sourceFeed: 'loop',
	view: 'none'
};

var settings = Object.assign({}, SETTINGS_DEFAULTS);
var paused = false;
var mapSeed = 12345;

function buildMap() {
	mapRebuild(mapSeed, settings.noiseAmp);
	mapHill(34, 100, 34, 0.08);
}

function boot() {
	buildMap();
	riverInit(MAPW / 2, 6);
	renderInit();
	panelBuild($('panel'), {
		pause: () => { paused = !paused; },
		step: () => { if (paused) frame(); },
		reset: () => {
			Object.assign(settings, SETTINGS_DEFAULTS);
			buildMap();
			riverInit(MAPW / 2, 6);
			frame();
		}
	}, key => {
		if (key === 'noiseAmp') buildMap();
	});
	requestAnimationFrame(frame);
}

function frame() {
	if (!paused) waterStep(settings.simSpeed / 60);
	renderDraw(river, geo, wtr);
	requestAnimationFrame(frame);
}

boot();
