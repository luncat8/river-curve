// owns: two-shore bank pair seeding and flow-body fixtures
// edit for: seed rules, cap geometry, pairing, wave and ledger assertions

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// index.html load order runs in one browser-like scope
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.ok(sources.indexOf('shores.js') > sources.indexOf('river.js'), 'shores.js loads after river.js');
assert.ok(sources.indexOf('shores.js') < sources.indexOf('main.js'), 'shores.js loads before main.js');
assert.equal(sources[sources.length - 1], 'main.js', 'main.js boots last');
const scope = vm.createContext({});
for (const src of sources) vm.runInContext(fs.readFileSync(path.join(root, src), 'utf8'), scope, { filename: src });
assert.equal(vm.runInContext('typeof SHORES.seed', scope), 'function');
const run = code => vm.runInContext(code, scope);
const step = run('SHORES.step');
const reconcile = run('WATER.ledgerReconcile');
const ledgerStart = run('WATER.ledgerStart');
const close = (actual, expected, label, tol = 1e-9) =>
	assert.ok(Math.abs(actual - expected) < tol, `${label}: ${actual} != ${expected}`);

// pair exists only while its mode is active: entering two-shores seeds pair and flow body
run('buildWorld()');
assert.equal(run('SHORES.pair'), null, 'central-line boot leaves no pair');
run('setMode("two-shores")');
let pair = run('SHORES.pair');
let flow = run('SHORES.flow');
const reach = run('APP.scene.river.reaches[0]');
const map = run('APP.map');
assert.ok(pair && flow, 'entering two-shores seeds pair and flow');
assert.equal(run('APP.scene.shores === SHORES.pair'), true, 'scene carries the seeded pair');
assert.equal(flow.samples.length, pair.n, 'one hydraulic section per station');
assert.equal(flow.discharge, reach.discharge, 'flow takes the source discharge');
assert.equal(flow.roughness, run('RIVER.ROUGHNESS'), 'flow takes the shared roughness');

// paired stations reproduce the hydraulic width and share one arc coordinate
for (let i = 0; i < reach.samples.length; i++) {
	const d = Math.hypot(pair.lx[i] - pair.rx[i], pair.ly[i] - pair.ry[i]);
	assert.ok(Math.abs(d - reach.samples[i].w) < 1e-6, `station ${i} width ${d} != ${reach.samples[i].w}`);
	assert.ok(pair.s[i + 1] > pair.s[i], `arc strictly grows at ${i}`);
	assert.equal(flow.samples[i].w, pair.w[i], `section ${i} w is bank-owned`);
}
assert.ok(pair.w[pair.n - 1] > 0, 'sink mouth has positive width');

// source cap sits in the map at the source row; sink cap is out of the map on the bottom edge
const sm = reach.samples;
assert.ok(pair.ly[0] >= 0 && pair.ly[0] < map.ny && pair.ry[0] >= 0 && pair.ry[0] < map.ny, 'source cap in map');
assert.ok(Math.abs(pair.ly[0] - sm[0].y) <= sm[0].w, 'source cap centered on the source');
assert.ok(pair.ly[pair.n - 1] >= map.ny - 1e-6, 'left bank runs past the bottom edge');
assert.ok(pair.ry[pair.n - 1] >= map.ny - 1e-6, 'right bank runs past the bottom edge');

// the polygon winds once: left forward then right backward is negative under screen y-down
let area2 = 0;
for (let i = 0; i < pair.n - 1; i++) area2 += pair.lx[i] * pair.ly[i + 1] - pair.lx[i + 1] * pair.ly[i];
for (let i = pair.n - 1; i > 0; i--) area2 += pair.rx[i] * pair.ry[i - 1] - pair.rx[i - 1] * pair.ry[i];
area2 += pair.lx[pair.n - 1] * pair.ly[0] - pair.lx[0] * pair.ly[pair.n - 1];
assert.ok(area2 < -1e-6, `polygon winds once, got ${area2 / 2}`);

// seeding is deterministic
const again = run('SHORES.seed(APP.scene.river.reaches[0], APP.map)');
assert.deepEqual(Array.from(again.lx), Array.from(pair.lx), 'fixed world reseeds identical banks');
assert.deepEqual(Array.from(run('SHORES.flow.samples.map(s => s.q)')), Array.from(flow.samples.map(s => s.q)), 'fixed world reseeds identical discharge');

// one step: v = Q/(w*d) on bank width, terrain untouched, banks untouched
const pairW = Float64Array.from(pair.w);
const terrain0 = run('MAP.total(APP.map)');
step(map, 0.25, { recycle: false });
flow = run('SHORES.flow');
for (let i = 0; i < flow.samples.length; i++) {
	const s = flow.samples[i];
	close(s.speed, s.q / (s.w * s.d), `speed = Q/(w*d) at ${i}`, 1e-12);
	assert.equal(s.w, pair.w[i], `bank width holds at ${i}`);
}
assert.equal(run('MAP.total(APP.map)'), terrain0, 'flow-only step leaves terrain alone');
assert.deepEqual(Array.from(run('SHORES.pair.w')), Array.from(pairW), 'flow-only step leaves banks alone');

// Source Q enters at the source and travels downstream as a wave, not a global jump
const q0 = flow.discharge;
const qNew = q0 + 0.02;
run(`SHORES.setDischarge(${qNew})`);
step(map, 0.25, { recycle: false });
flow = run('SHORES.flow');
assert.equal(flow.samples[0].qBase, qNew, 'inlet takes the new discharge');
assert.equal(flow.samples[flow.samples.length - 1].qBase, q0, 'downstream still holds the old discharge');
let k = 0;
for (; k < 6000 && flow.samples[flow.samples.length - 1].qBase < qNew - 1e-6; k++) step(map, 0.25, { recycle: false });
assert.ok(k < 6000, `wave arrives at the sink in ${k} steps`);
flow = run('SHORES.flow');
for (let i = 0; i < flow.samples.length; i++) {
	const s = flow.samples[i];
	assert.ok(Math.abs(s.qBase - qNew) < 1e-5, `station ${i} settled at ${s.qBase}`);
	assert.equal(s.w, pair.w[i], `bank width holds after the wave at ${i}`);
	close(s.speed, s.q / (s.w * s.d), `post-wave speed at ${i}`, 1e-12);
}

// open basin ledger: source feed + suspended + export close with no erosion or deposition
run('LAW.SOURCE_SEDIMENT = 0.3');
run('seedTwoShores()');
ledgerStart(run('APP.map'), run('SHORES.river'));
let exported = 0;
for (k = 0; k < 6000 && !(exported > 0); k++) exported = step(run('APP.map'), 0.25, { recycle: false }).exported;
assert.ok(exported > 0, 'load reaches the out-of-map sink');
let rec = reconcile(run('APP.map'), run('SHORES.river'));
assert.ok(rec.input > 0, 'source feeds suspended sediment');
assert.ok(Math.abs(rec.residual) < 1e-9, `open ledger closes, residual ${rec.residual}`);

// recycle basin: the sink export returns to the source, nothing is exported
ledgerStart(run('APP.map'), run('SHORES.river'));
let recycled = 0;
for (k = 0; k < 500 && !(recycled > 0); k++) recycled = step(run('APP.map'), 0.25, { recycle: true }).recycled;
assert.ok(recycled > 0, 'recycle feeds the sink export back');
rec = reconcile(run('APP.map'), run('SHORES.river'));
assert.equal(rec.exported, 0, 'recycle mode exports nothing');
assert.ok(Math.abs(rec.residual) < 1e-9, `recycle ledger closes, residual ${rec.residual}`);

// clear water carries no sediment: no input, no export, residual stays zero
run('LAW.SOURCE_SEDIMENT = 0');
run('seedTwoShores()');
ledgerStart(run('APP.map'), run('SHORES.river'));
for (k = 0; k < 200; k++) step(run('APP.map'), 0.25, { recycle: false });
rec = reconcile(run('APP.map'), run('SHORES.river'));
assert.equal(rec.input, 0, 'clear source injects no sediment');
assert.equal(rec.exported, 0, 'clear water exports nothing');
assert.ok(Math.abs(rec.residual) < 1e-12, `clear ledger closes, residual ${rec.residual}`);

// a scene rebuild under the mode swaps in a fresh pair and flow
const prev = pair;
run('APP.sceneId = "curved"; buildWorld()');
pair = run('SHORES.pair');
flow = run('SHORES.flow');
assert.ok(pair && pair !== prev, 'scene rebuild swaps in a fresh pair');
assert.ok(pair.n > 10, 'curved scene banks are sampled');
assert.equal(flow.samples.length, pair.n, 'flow tracks the fresh pair');
assert.ok(pair.ly[pair.n - 1] >= run('APP.map.ny') - 1e-6, 'curved sink also out of map');
run('APP.sceneId = "default"; buildWorld()');

// flat world: no head means no flow; live tilt opens the gate without a rebuild
const flat = run('(function () { const m = MAP.create(0.05); MAP.generate(m, 7, 0); m.tilt = 0; const r = RIVER.create(m, RIVER.straightPath(m)).reaches[0]; SHORES.seed(r, m); return { m: m, r: r }; })()');
scope.FLAT = flat;
let fflow = run('SHORES.flow');
for (let i = 0; i < fflow.samples.length; i++) assert.equal(fflow.samples[i].q, 0, `flat world holds q=0 at ${i}`);
for (k = 0; k < 10; k++) step(flat.m, 0.25, { recycle: false });
fflow = run('SHORES.flow');
for (let i = 0; i < fflow.samples.length; i++) {
	assert.equal(fflow.samples[i].q, 0, `no head keeps q=0 at ${i}`);
	assert.equal(fflow.samples[i].speed, 0, `no head keeps v=0 at ${i}`);
	assert.ok(Number.isFinite(fflow.samples[i].wl), `waterline finite at ${i}`);
}
flat.m.tilt = 0.2;
run('SHORES.setDischarge(0.08)');
step(flat.m, 0.25, { recycle: false });
fflow = run('SHORES.flow');
assert.equal(fflow.samples[0].q, fflow.discharge, 'tilt opens the source gate');
assert.equal(fflow.samples[fflow.samples.length - 1].q, 0, 'wave has not crossed yet');
k = 0;
for (; k < 6000 && fflow.samples[fflow.samples.length - 1].q < fflow.discharge - 1e-6; k++) step(flat.m, 0.25, { recycle: false });
fflow = run('SHORES.flow');
assert.ok(k < 6000, `tilt-driven wave arrives in ${k} steps`);
const sink = fflow.samples[fflow.samples.length - 1];
assert.ok(sink.q >= fflow.discharge - 1e-6, `sink settled at ${sink.q}`);
close(sink.speed, sink.q / (sink.w * sink.d), 'sink speed = Q/(w*d)', 1e-12);

// bank segments carry the flow body's per-station view colors (speed varies with ground depth)
const drawn = [];
const recCtx = {
	save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
	fill() {}, stroke() { drawn.push(String(this.strokeStyle)); },
	fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: '', lineJoin: ''
};
const recFit = { scale: 4, x: 4, y: 4 };
const R = run('RENDER');
const S = run('SHORES');
const savedView = R.riverView;
R.drawShores(recCtx, { dt: 0.25, shores: S.pair, shoreRiver: S.river }, recFit);
assert.equal(R.lastRange.valid, true, 'two-shore view range valid');
assert.ok(new Set(drawn).size > 1, `bank segments carry per-station colors, got ${drawn.length} strokes / ${new Set(drawn).size} colors`);
R.drawShores(recCtx, { dt: 0.25, shores: null, shoreRiver: null }, recFit);
R.riverView = savedView;

// no geometry clears the body; a rebuild under the mode restores it
assert.equal(run('SHORES.seed(null, APP.map)'), null, 'null reach clears the pair');
assert.equal(run('SHORES.flow'), null, 'null reach clears the flow body');
run('buildWorld()');
assert.ok(run('SHORES.pair'), 'rebuild under the mode restores the pair');

console.log('shores_test=pass');
