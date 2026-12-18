// owns: two-shore bank pair seeding fixtures
// edit for: seed rules, cap geometry, pairing assertions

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

// boot world, then seed banks from the live reach
vm.runInContext('buildWorld()', scope);
const pair = vm.runInContext('SHORES.pair', scope);
const reach = vm.runInContext('APP.scene.river.reaches[0]', scope);
const map = vm.runInContext('APP.map', scope);
assert.ok(pair, 'buildWorld seeds the bank pair');
assert.equal(pair.n, reach.samples.length + 1, 'one sink-extension station past the centerline samples');

// paired stations reproduce the hydraulic width and share one arc coordinate
for (let i = 0; i < reach.samples.length; i++) {
	const d = Math.hypot(pair.lx[i] - pair.rx[i], pair.ly[i] - pair.ry[i]);
	assert.ok(Math.abs(d - reach.samples[i].w) < 1e-6, `station ${i} width ${d} != ${reach.samples[i].w}`);
	assert.ok(pair.s[i + 1] > pair.s[i], `arc strictly grows at ${i}`);
}
assert.ok(pair.w[pair.n - 1] > 0, 'sink mouth has positive width');

// source cap sits in the map at the source row; sink cap is out of the map on the bottom edge
const sm = reach.samples;
assert.ok(pair.ly[0] >= 0 && pair.ly[0] < map.ny && pair.ry[0] >= 0 && pair.ry[0] < map.ny, 'source cap in map');
assert.ok(Math.abs(pair.ly[0] - sm[0].y) <= sm[0].w, 'source cap centered on the source');
assert.ok(pair.ly[pair.n - 1] >= map.ny - 1e-6, 'left bank runs past the bottom edge');
assert.ok(pair.ry[pair.n - 1] >= map.ny - 1e-6, 'right bank runs past the bottom edge');

// the polygon is simple and winds once: left forward then right backward is negative under screen y-down
let area2 = 0;
for (let i = 0; i < pair.n - 1; i++) area2 += pair.lx[i] * pair.ly[i + 1] - pair.lx[i + 1] * pair.ly[i];
for (let i = pair.n - 1; i > 0; i--) area2 += pair.rx[i] * pair.ry[i - 1] - pair.rx[i - 1] * pair.ry[i];
area2 += pair.lx[pair.n - 1] * pair.ly[0] - pair.lx[0] * pair.ly[pair.n - 1];
assert.ok(area2 < -1e-6, `polygon winds once, got ${area2 / 2}`);

// seeding is deterministic and a terrain rebuild reseeds a fresh pair
const again = vm.runInContext('SHORES.seed(APP.scene.river.reaches[0], APP.map)', scope);
assert.deepEqual(Array.from(again.lx), Array.from(pair.lx), 'fixed world reseeds identical banks');
const prev = pair;
vm.runInContext('APP.sceneId = "curved"; buildWorld()', scope);
const curved = vm.runInContext('SHORES.pair', scope);
assert.ok(curved && curved !== prev, 'scene rebuild swaps in a fresh pair');
assert.ok(curved.n > 10, 'curved scene banks are sampled');
assert.ok(curved.ly[curved.n - 1] >= vm.runInContext('APP.map.ny', scope) - 1e-6, 'curved sink also out of map');
vm.runInContext('APP.sceneId = "default"; buildWorld()', scope);

// no pair without geometry: null reach clears it
assert.equal(vm.runInContext('SHORES.seed(null, APP.map)', scope), null, 'null reach clears the pair');
vm.runInContext('buildWorld()', scope);

console.log('shores_test=pass');
