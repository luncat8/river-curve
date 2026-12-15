// owns: root, $, the shared app object and the boot tail
// edit for: load order, boot, wiring

const $ = id => document.getElementById(id);

const APP = {
	map: null,
	seed: 7,
	noise: 0.1,
};

// explicit terrain reset: rebuild heights and rebaseline the virtual reserve together
function regenerateTerrain() {
	MAP.generate(APP.map, APP.seed, APP.noise);
	RENDER.draw(APP.map);
}

// tilt is a read-time potential, so writing it changes neither heights nor the ledger
function setTilt(value) {
	APP.map.tilt = value;
	RENDER.draw(APP.map);
}

function boot() {
	APP.map = MAP.create(0.05);
	MAP.generate(APP.map, APP.seed, APP.noise);
	UI.build();
	UI.set('noise', APP.noise);
	UI.set('tilt', APP.map.tilt);
	UI.rows.noise.input.addEventListener('input', () => {
		APP.noise = Number(UI.rows.noise.input.value);
		UI.set('noise', APP.noise);
	});
	UI.rows.tilt.input.addEventListener('input', () => {
		const value = Number(UI.rows.tilt.input.value);
		UI.set('tilt', value);
		setTilt(value);
	});
	UI.rows.view.control.addEventListener('change', () => {
		RENDER.setView(UI.rows.view.control.value);
	});
	UI.rows.regenerate.addEventListener('click', regenerateTerrain);
	RENDER.init(APP, $('canv'));
}

if (typeof document !== 'undefined') boot();
