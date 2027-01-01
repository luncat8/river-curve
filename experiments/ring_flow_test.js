// owns: the wrapped river as closed topology — a ring's tail feeds its head, so no end
//        of a live network ever holds its water without a target
// edit for: scene, step count, what a stranded end means
const assert = require('node:assert/strict');
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = require('../river.js');
global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const map = MAP.create(0.05, 64, 128);
map.tilt = 0.2;
map.wrapX = true;
map.wrapY = true;
MAP.generate(map, 7, 0.1, 16);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round(map.ny * 0.2), RIVER.BAND));
WATER.seedSediment(river);
WATER.ledgerStart(map, river);

const ringBefore = [];
for (let t = 0; t < 8000; t++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	if (t % 2000 !== 0) continue;
	const amount = WATER.amountReconcile(river);
	ringBefore.push(`${t}:${amount.held.toFixed(0)}`);
}

const amount = WATER.amountReconcile(river);
assert.equal(amount.held, 0, `no water is stranded at a wrapped end: ${amount.held.toFixed(3)} held`);
assert.ok(Math.abs(amount.residual) < 1e-8, `amount ledger closes: ${amount.residual}`);
assert.equal(amount.exported, 0, 'a wrapped map exports no water');
assert.ok(amount.stored > amount.spring * 0.5, 'the fed river keeps its water in the world');

// toroidal gap between a station and a folded position: what "lands on" means for a ring
function gapTo(map, a, b) {
	const dx = MAP.deltaX(map, b.x - a.x);
	const dy = MAP.deltaY(map, b.y - a.y);
	return Math.hypot(dx, dy);
}

let rings = 0;
for (const reach of river.reaches) {
	const head = RIVER.endFacts(map, reach, false).kind;
	const tail = RIVER.endFacts(map, reach, true).kind;
	if (tail === 'ring') rings++;
	if (tail !== 'ring') continue;
	assert.equal(head, 'ring', 'a ring is closed at both ends');
	const s = reach.samples;
	const toHead = WATER.endTarget(map, river, reach, true);
	const toTail = WATER.endTarget(map, river, reach, false);
	// a ring end lands either on the opposite mouth one lap home (a self-closing reach)
	// or on a contact station shared with the piece across the split (same cell)
	const onRing = (t) => gapTo(map, t, s[0]) <= RIVER.DOCK_R || gapTo(map, t, s[s.length - 1]) <= RIVER.DOCK_R;
	assert.ok(onRing(toHead), 'a ring tail lands on a ring station');
	assert.ok(onRing(toTail), 'a ring head lands on a ring station');
	for (const t of [toHead, toTail]) {
		assert.ok(river.reaches.some((h) => h.samples.indexOf(t) >= 0), 'a ring station is a live reach station');
	}
}
assert.ok(rings > 0, 'the wrapped scene grew a ring');

for (const reach of river.reaches) {
	for (const last of [false, true]) {
		const kind = RIVER.endFacts(map, reach, last).kind;
		const target = WATER.endTarget(map, river, reach, last);
		if (kind === 'ring' || kind === 'link') assert.ok(target && target !== 'exit', `${kind} end resolves a station`);
		if (kind === 'pool') assert.equal(target, null, 'a free mouth holds its own water');
		if (kind === 'missing') assert.equal(target, null, 'a cut end without a hand-off is reported, never guessed');
	}
}

const G = FLOWGRAPH;
assert.ok(G.seamCount > 0, 'the wrapped scene registers its ring as a seam pair');
for (let k = 0; k < G.seamCount; k++) {
	const tail = G.seamTail[k];
	assert.notEqual(tail, G.seamHead[k], 'seam endpoints are not unioned');
	assert.equal(G.outlet[tail], 1, 'the seam tail is a recovery boundary');
	assert.equal(G.drains[tail], 0, 'no pinned drain at the seam tail');
}

const led = WATER.ledgerReconcile(map, river);
assert.ok(Math.abs(led.residual) < 1e-6, `sediment ledger closes: ${led.residual}`);

console.log(`ring_flow ok rings=${rings} stored=${amount.stored.toFixed(3)} spring=${amount.spring.toFixed(3)} held=${amount.held} held_trail=${ringBefore.join(',')}`);
