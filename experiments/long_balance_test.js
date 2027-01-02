// owns: the long default-scene balance — thousands of steps of the meander must stay bounded
// edit for: the limits (widest section, largest discharge, stranded amount), the seam tolerance
// usage: node experiments/long_balance_test.js
// Every short fixture passes on a river that is quietly wrong. A joint seam can hold on to the
// water its neighbours hand it and widen every step until its section is wider than the map, and
// it only does that past t=5000 of a run nobody else takes. This file takes it: the amount that
// must never strand in a handover, the bounds a trunk of this size keeps, and the pool that
// shares a vertex's cross-section — the seam has to read as one channel.
const assert = require('node:assert/strict');
const MAP = global.MAP = require('../map.js');
const LAW = global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
const FLOWGRAPH = global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const Q = 0.02;
const STEP = 0.25;
const STEPS = 6000;
// the default scene of index.html: 64x128, seed 7, tilt 0.2, both wraps on
const scene = () => {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	map.wrapX = map.wrapY = true;
	MAP.generate(map, 7, 0.1, 16);
	const sourceRow = Math.round(map.ny * 0.2);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, sourceRow));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	for (const r of river.reaches) {
		if (FLOWGRAPH.isSpring(r)) r.discharge = Q;
	}
	WATER.amountStart(river);
	return { map, river };
};
const widest = river => {
	let w = 0;
	let q = 0;
	for (const r of river.reaches) for (const s of r.samples) {
		if (s.w > w) w = s.w;
		if (s.q > q) q = s.q;
	}
	return { w, q };
};
// one vertex, one cross-section: every party shareJoints pooled must come out of it holding the
// same water per unit length of channel, since that ratio is what sets its width
const pooledAgree = river => {
	let groups = 0;
	for (const list of RIVER.jointGroups) {
		let hi = 0;
		let lo = Infinity;
		let parties = 0;
		for (const k of list) {
			const m = RIVER.jointMembers[k];
			if (!m || !m.pooled) continue;
			parties++;
			const per = m.s.vol / m.span;
			hi = Math.max(hi, per);
			lo = Math.min(lo, per);
		}
		if (parties < 2) continue;
		groups++;
		assert.ok(hi - lo < 1e-12 * Math.max(1, hi),
			`pooled seam disagrees on its section: ${lo} vs ${hi}`);
	}
	return groups;
};

const { map, river } = scene();
let pooledEver = 0;
let seamGroups = 0;
let peak = { w: 0, q: 0 };
let late = { w: 0, q: 0 };
const LATE = 1200;
for (let t = 0; t < STEPS; t++) {
	// the springs feed at a constant rate; where that water goes is what is under test
	for (const r of river.reaches) {
		if (FLOWGRAPH.isSpring(r)) r.discharge = Q;
	}
	WATER.stepRiver(map, river, STEP, WATER.DN_MAX);
	if (RIVER.jointPooled > pooledEver) pooledEver = RIVER.jointPooled;
	const w = widest(river);
	if (w.w > peak.w) peak.w = w.w;
	if (w.q > peak.q) peak.q = w.q;
	if (t >= STEPS - LATE) {
		if (w.w > late.w) late.w = w.w;
		if (w.q > late.q) late.q = w.q;
	}
}

// a mouth hands its water to a station that can take it away again: nothing may sit in the node
assert.equal(WATER.amount.held, 0, `water stranded in a handover: ${WATER.amount.held}`);
const rec = WATER.amountReconcile(river);
assert.ok(Math.abs(rec.residual) < 1e-9 * Math.max(1, Math.abs(rec.spring)),
	`amount ledger over ${STEPS} steps: ${rec.residual}`);
// a trunk of ~10 carrying 0.02; a seam that stops draining grows without bound until the
// section is wider than the map — that is the disease these bounds guard. A piece being
// reabsorbed may pool one window of wide cross-sections and recover (the settled regime
// of the run's last stretch stays a trunk), so the sustained bound is the contract:
assert.ok(late.w < 30, `widest section grew to ${late.w}`);
assert.ok(late.q < 0.3, `largest discharge grew to ${late.q}`);
// the pool must be part of this run, not a branch nobody reaches
assert.ok(pooledEver > 0, 'no joint seam pooled in 6000 steps of the default scene');
// the pool's own contract, checked as it applies it: a shared vertex ends the pass holding the
// same water per unit length of channel whatever the number of parties
RIVER.fuseJoints(map, river, WATER.endTarget);
seamGroups = pooledAgree(river);
assert.ok(seamGroups > 0, 'pooled groups gone by the end of the run');
console.log(`long_balance: ${STEPS} steps widest=${peak.w.toFixed(2)} qMax=${peak.q.toFixed(4)} ` +
	`stored=${WATER.storedVolume(river).toFixed(4)} pooled=${pooledEver} seams=${seamGroups}`);

console.log('long_balance_fixtures=pass');
