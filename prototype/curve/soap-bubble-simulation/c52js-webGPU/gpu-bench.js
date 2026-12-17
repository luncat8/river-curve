// owns: headless kernel profile for the GPU-port decision (which CPU pass eats the frame, at what scale)
// edit for: scene list, scale ladder, timed kernel list
// run: node gpu-bench.js [frames]

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = __dirname;
const root = path.resolve(dir, '../../../..');
const scope = vm.createContext({ console, Math, Date, Number, String, Array, Object, Map, Set, Float32Array, Float64Array, Int32Array, Uint8Array, Uint8ClampedArray, ArrayBuffer, performance });
for (const rel of ['map.js', 'report.js']) vm.runInContext(fs.readFileSync(path.join(root, rel), 'utf8'), scope, { filename: rel });
for (const rel of ['erosion.js', 'banks.js', 'sim.js', 'mesh.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(dir, rel), 'utf8'), scope, { filename: rel });
const SIM = vm.runInContext('SIM', scope);
const MAP = vm.runInContext('MAP', scope);
const EROSION = vm.runInContext('EROSION', scope);
const BANKS = vm.runInContext('BANKS', scope);
const RENDER = vm.runInContext('RENDER', scope);

const FRAMES = Math.max(10, Number(process.argv[2] || 180));

// ---- instrumentation: wrap prototype kernels, accumulate ms + calls ----
const totals = new Map();
function wrap(obj, name, key) {
	const orig = obj[name];
	if (typeof orig !== 'function') return;
	obj[name] = function (...args) {
		const t0 = performance.now();
		const out = orig.apply(this, args);
		let rec = totals.get(key);
		if (!rec) totals.set(key, rec = { ms: 0, calls: 0 });
		rec.ms += performance.now() - t0;
		rec.calls++;
		return out;
	};
}
const proto = SIM.Sim.prototype;
for (const m of ['advanceRiverParticles', 'advanceParticles', 'computePressure', 'applyRiverParticleForces', 'applyParticleForces', 'applyRiverShrink', 'collide', 'remesh', 'rebuildFaces', 'resolveCrossings', 'housekeeping', 'locate', 'resolveParticleContact', 'sampleTerrain', 'substep', 'frame']) wrap(proto, m, m);
wrap(EROSION, 'smoothRiverBed', 'erosionSmooth');
wrap(EROSION, 'exchangeParticle', 'erosionExchange');
wrap(BANKS, 'step', 'banksStep');
wrap(BANKS, 'smoothBed', 'banksSmooth');

function script(sim, f) {
	const t = f / 60;
	const x = sim.cx + sim.hx * 0.55 * Math.sin(t * 1.1);
	const y = sim.cy + sim.hy * 0.5 * Math.sin(t * 1.7 + 0.6);
	sim.pointerAt(x, y, true);
	const phase = t % 12;
	sim.gasMode = phase >= 2 && phase < 5 ? 1 : phase >= 8 && phase < 9.5 ? -1 : 0;
	if (f % 150 === 75) sim.addBubble(x, y);
}

function aliveEdges(sim) {
	let n = 0;
	for (let e = 0; e < sim.ealive.length; e++) if (sim.ealive[e]) n++;
	return n;
}

function runScene(scene, W, H, params, frames) {
	totals.clear();
	const sim = SIM.create(W, H, params, 1337);
	const t0 = performance.now();
	sim.reset(scene);
	const resetMs = performance.now() - t0;
	for (let f = 0; f < 60; f++) { script(sim, f); sim.frame(1 / 60); }
	totals.clear();
	const start = performance.now();
	for (let f = 0; f < frames; f++) { script(sim, 60 + f); sim.frame(1 / 60); }
	const wallMs = performance.now() - start;
	const frameRec = totals.get('frame') || { ms: wallMs, calls: frames };
	const subMs = (totals.get('substep') || { ms: 0 }).ms;
	const rows = [];
	for (const [k, v] of totals) {
		if (k === 'frame' || k === 'substep') continue;
		rows.push([k, v.ms, v.calls]);
	}
	rows.sort((a, b) => b[1] - a[1]);
	console.log(`scene=${scene} size=${W}x${H} reset_ms=${resetMs.toFixed(1)} frame_ms=${(frameRec.ms / frames).toFixed(3)} nodes=${sim.nx.length} edges=${aliveEdges(sim)} faces=${sim.fgas.length} particles=${sim.particles.length} cells=${sim.stats.cells}`);
	for (const [k, ms, calls] of rows.slice(0, 10)) console.log(`  kernel=${k} ms_frame=${(ms / frames).toFixed(3)} calls_frame=${(calls / frames).toFixed(1)}`);
	// direct substep children only (nested kernels like resolveParticleContact/sampleTerrain live inside advance*)
	const direct = ['advanceRiverParticles', 'advanceParticles', 'computePressure', 'applyRiverParticleForces', 'applyParticleForces', 'applyRiverShrink', 'collide', 'remesh'];
	let directMs = 0;
	for (const k of direct) if (totals.has(k)) directMs += totals.get(k).ms;
	console.log(`  kernel=cloth-edges+bend+angle+integrate(substep residual) ms_frame=${(Math.max(0, subMs - directMs) / frames).toFixed(3)}`);
	return sim;
}

// gas + cloth scenes (current shipped scales)
runScene('foam', 1240, 780, SIM.defaultParams(), FRAMES);
runScene('drift', 1240, 780, SIM.defaultParams(), FRAMES);
runScene('particles', 1240, 780, SIM.defaultParams(), FRAMES);
// river particles + erosion scenes (no live gas in these today)
runScene('erosion', 536, 1048, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), FRAMES);
runScene('banks', 536, 1048, Object.assign(SIM.defaultParams(), SIM.banksDefaults()), FRAMES);
// combined gas + river particles + erosion (added for this profile)
if (SIM.SCENES_WITH_GAS_RIVER) runScene('lab', 536, 1048, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), FRAMES);

// ---- scale ladder: denser film, longer river (1000+ segments), particle cap lifted ----
console.log('--- scale ladder ---');
runScene('foam', 2480, 1560, SIM.defaultParams(), FRAMES);
runScene('lab', 536, 2096, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), FRAMES);
runScene('erosion', 536, 1048, Object.assign(SIM.defaultParams(), SIM.erosionDefaults(), { maxParticles: 1200, spawnRate: 300 }), FRAMES);

// ---- heightmap scale ladder: generation, CPU terrain-image build (per-frame today), sampling ----
console.log('--- heightmap ladder (cells = nx*ny) ---');
for (const [nx, ny] of [[128, 256], [512, 1024], [1024, 1024], [1024, 2048]]) {
	MAP.NX = nx; MAP.NY = ny;
	const map = MAP.create(0.05);
	let t = performance.now(); MAP.generate(map, 6, 0.1); const genMs = performance.now() - t;
	const er = EROSION.create(nx, ny); EROSION.resetBaseline(er, map);
	RENDER.ensureTerrainImage(map, 1, 'height', er, true);
	t = performance.now(); for (let v = 2; v <= 6; v++) RENDER.ensureTerrainImage(map, v, 'height', er, true); const imgMs = (performance.now() - t) / 5;
	// erosion marks the map dirty every frame, so the image build above is a per-frame cost today
	const sim = SIM.create(536, 1048, SIM.defaultParams(), 1); sim.map = map;
	const out = sim.terrainScratch;
	t = performance.now(); for (let i = 0; i < 20000; i++) sim.sampleTerrain(100 + (i % 300), 100 + (i % 700), out); const sampleMs = (performance.now() - t) / 20000 * 1000;
	console.log(`map=${nx}x${ny} cells=${nx * ny} generate_ms=${genMs.toFixed(1)} terrain_image_ms=${imgMs.toFixed(2)} sample_us=${sampleMs.toFixed(2)} upload_mb=${(nx * ny * 4 / 1048576).toFixed(1)}`);
}
MAP.NX = 128; MAP.NY = 256;
