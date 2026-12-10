// owns: $, root sim namespace, fixed-dt loop, and boot/wiring only.
// edit for: script wiring, boot sequence, frame timing.

const $ = id => document.getElementById(id);

const sim = {
	terrain: null,
	render: null,
	channel: null,
	engine: 'centerline',
	graphMode: false,
	update: null,
	speed: 1,
	time: 0,
	accumulator: 0,
	lastTime: 0,
	debugBanks: false,
	setEngine: null,
};

const DT = 1 / 60;
const MAX_SUBSTEPS = 4;

function frame(now) {
	if (sim.lastTime === 0) sim.lastTime = now;
	const elapsed = Math.min(0.1, (now - sim.lastTime) / 1000);
	sim.lastTime = now;
	sim.speed = Math.max(0, Math.min(8, sim.speed));
	sim.accumulator = Math.min(MAX_SUBSTEPS * DT, sim.accumulator + elapsed * sim.speed);
	let steps = 0;
	while (sim.accumulator >= DT && steps < MAX_SUBSTEPS) {
		if (sim.update) sim.update(DT);
		sim.time += DT;
		sim.accumulator -= DT;
		steps++;
	}
	sim.render.draw();
	gui.update();
	requestAnimationFrame(frame);
}

function stepSimulation(dt) {
	if (sim.graphMode) graph.step(dt);
	else sim.channel.stepReach(dt);
}

// Toggle between the single-reach runners and the 0.4.0 lake-node graph.
function setGraphMode(on) {
	sim.graphMode = on === undefined ? !sim.graphMode : !!on;
	if (sim.graphMode) {
		graph.initReach(sim.engine);
		sim.channel = graph.reaches[0].channel;
		render.overlayGraph = true;
	} else {
		render.overlayGraph = false;
		hydro.ownsFeed = false;
		const mode = sim.engine;
		sim.channel = mode === 'banks' ? channelBanks : channelCenter;
	}
	return sim.graphMode;
}

function setEngine(mode) {
	if (mode !== 'centerline' && mode !== 'banks') return sim.channel;
	if (mode === sim.engine && sim.channel) return sim.channel;
	if (sim.graphMode) {
		graph.setEngine(mode);
		sim.engine = mode;
		sim.channel = graph.reaches.length ? graph.reaches[0].channel : null;
		return sim.channel;
	}
	const next = mode === 'banks' ? channelBanks : channelCenter;
	if (sim.channel) {
		const state = sim.channel.exportState();
		const prevInitial = sim.channel.initialMass;
		next.fromState(state);
		next.initialMass = prevInitial;
	}
	sim.channel = next;
	sim.engine = mode;
	return sim.channel;
}

function onKey(event) {
	if (event.target && /INPUT|SELECT|BUTTON/.test(event.target.tagName)) return;
	if (event.key === 'e' || event.key === 'E') {
		gui.setParam('engine', sim.engine === 'centerline' ? 'banks' : 'centerline');
	}
	if (event.key === 'b' || event.key === 'B') sim.debugBanks = !sim.debugBanks;
	if (event.key === 'g' || event.key === 'G') setGraphMode();
}

function boot() {
	sim.terrain = terrain;
	sim.render = render;
	sim.engine = 'centerline';
	sim.channel = channelCenter;
	sim.update = stepSimulation;
	sim.setEngine = setEngine;
	sim.setGraphMode = setGraphMode;
	terrain.reset(42);
	render.init($('canv'));
	setGraphMode(true);
	gui.init();
	share.init();
	if (typeof window !== 'undefined') {
		window.sim = sim;
		window.addEventListener('keydown', onKey);
	}
	requestAnimationFrame(frame);
}

if (typeof document !== 'undefined') {
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
	else boot();
}

if (typeof module !== 'undefined') module.exports = { $, sim, DT, MAX_SUBSTEPS, frame, stepSimulation, setEngine, boot };
