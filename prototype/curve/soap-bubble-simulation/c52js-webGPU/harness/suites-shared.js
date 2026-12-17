// owns: smoke-page shared state — query params, the device session, scene fixtures, small helpers.
// edit for: changing how a suite acquires a device or builds its scene fixture.

'use strict';

var q = BrowserTest.queryParams();
var FRAMES = Math.max(30, Number(q && q.get('frames')) || 240);
var BUDGET = Math.max(1, Number(q && q.get('budget')) || 50);
var session = null; // harness device session { adapter, device, fallback, format, tsQuery }
var keepAlive = []; // adapters/devices created by a suite, released only when the page ends

async function ensureDevice(ctx) {
	if (session) return session;
	var init = await WebGPUHarness.initDevice({ timestampQuery: true });
	BrowserTest.hookDevice(init.device);
	session = init;
	ctx.note('boot', Env.captureLine(init.adapter, init.fallback));
	if (init.fallback) ctx.note('boot', 'software adapter — numbers are relative-only, not a hardware verdict');
	return init;
}

/* ---------------- device: adapter + production shader compilation ---------------- */
function scriptSim(sim, f) {
	var dt = 1 / 60;
	var x = sim.cx + sim.hx * 0.55 * Math.sin(f * dt * 1.1);
	var y = sim.cy + sim.hy * 0.5 * Math.sin(f * dt * 1.7 + 0.6);
	sim.pointerAt(x, y, true);
	var phase = (f * dt) % 4;
	sim.gasMode = phase < 1 ? 1 : (phase >= 2 && phase < 2.5 ? -1 : 0);
	if (f % 90 === 45) sim.addBubble(x, y);
}
function finite(arr) { for (var i = 0; i < arr.length; i++) if (!Number.isFinite(arr[i])) return false; return true; }
var particleStage = null;
var PARTICLE_NODES = 700;
function buildRiverParticles(W, H, params) {
	var sim = SIM.create(W, H, params, 1337);
	sim.reset('river');
	for (var f = 0; f < 120; f++) { scriptSim(sim, f); sim.frame(1 / 60); }
	var guard = 0;
	while (sim.particles.length < PARTICLE_NODES && guard++ < 6000) { if (!sim.spawnRiverParticle()) break; }
	for (var g = 0; g < 90; g++) { scriptSim(sim, 120 + g); sim.frame(1 / 60); }
	sim.pointerGone();
	return sim;
}
function snapshotParticles(sim) {
	var out = [];
	for (var i = 0; i < sim.particles.length; i++) {
		var p = sim.particles[i];
		out.push({
			x: p.x, y: p.y, vx: p.vx, vy: p.vy, radius: p.radius, face: p.face, born: p.born,
			bend: p.bend, sediment: p.sediment || 0, previousX: p.previousX, previousY: p.previousY,
			bankX: p.bankX, bankY: p.bankY, bankW: p.bankW,
		});
	}
	return out;
}
function restoreParticles(sim, snap) {
	var out = new Array(snap.length);
	for (var i = 0; i < snap.length; i++) {
		var p = Object.assign({}, snap[i]);
		p.previousX = p.x;
		p.previousY = p.y;
		out[i] = p;
	}
	sim.particles = out;
}
function copyInto(target, source) {
	for (var i = 0; i < source.length; i++) target[i] = source[i];
}
function medianOf(values) {
	var copy = values.slice().sort(function (a, b) { return a - b; });
	return copy[copy.length >> 1];
}
function stageNote(text) {
	var el = document.getElementById('stage-note');
	if (el) el.textContent = text;
}
/* ---------------- P3c: cpu vs gpu backend over a long run, invariants only ---------------- */
