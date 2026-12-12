// owns: boot and wiring only
// edit for: load order, boot, wiring

var $ = id => document.getElementById(id);

var SETTINGS_DEFAULTS = {
	simSpeed: 8,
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
	mode: 'shores',
	view: 'none'
};

var settings = Object.assign({}, SETTINGS_DEFAULTS);
var paused = false;
var mapSeed = 12345;
var pickPt = { x: 0, y: 0 };

function buildMap() {
	mapRebuild(mapSeed, settings.noiseAmp);
	mapHill(34, 100, 34, 0.08);
}

// shores -> central is free (cv is the synced medial); central -> shores offsets w/2 along n (0.2)
function modeConvert() {
	if (settings.mode !== 'shores') return;
	for (var i = 0; i < rivers.length; i++) shoresFromMedial(rivers[i]);
}

function bindCanvas() {
	var canv = $('canv');
	canv.addEventListener('pointerdown', function (e) {
		if (renderPick(e.clientX, e.clientY, pickPt)) riverClick(pickPt.x, pickPt.y, settings.Q);
	});
	canv.addEventListener('pointermove', function (e) {
		var hit = renderPick(e.clientX, e.clientY, pickPt) && riverPickAt(pickPt.x, pickPt.y);
		canv.style.cursor = hit ? 'pointer' : '';
	});
	canv.addEventListener('pointerleave', function () {
		riverPickOff();
		canv.style.cursor = '';
	});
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
		else if (key === 'Q') riverSetQ(settings.Q);
		else if (key === 'mode') modeConvert();
	});
	bindCanvas();
	requestAnimationFrame(frame);
}

function frame() {
	if (!paused) waterStep(settings.simSpeed / 60);
	renderDraw(rivers, geo, wtr, rivPick);
	requestAnimationFrame(frame);
}

boot();
