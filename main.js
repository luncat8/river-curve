// owns: $, root sim namespace, fixed-dt loop, and boot/wiring only.
// edit for: script wiring, boot sequence, frame timing.

const $ = id => document.getElementById(id);

const sim = {
	terrain: null,
	render: null,
	channel: null,
	update: null,
	speed: 1,
	time: 0,
	accumulator: 0,
	lastTime: 0,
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
	requestAnimationFrame(frame);
}

function stepSimulation(dt) {
	sim.channel.stepReach(dt);
}

function boot() {
	sim.terrain = terrain;
	sim.render = render;
	sim.channel = channelCenter;
	sim.update = stepSimulation;
	terrain.reset(42);
	channelCenter.initReach(64, 24, 64, 255, 1, 0.15);
	render.init($('canv'));
	requestAnimationFrame(frame);
}

if (typeof document !== 'undefined') {
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
	else boot();
}

if (typeof module !== 'undefined') module.exports = { $, sim, DT, MAX_SUBSTEPS, frame, stepSimulation, boot };
