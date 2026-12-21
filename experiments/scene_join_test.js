// owns: geometric join scenes — the plus-cross and concentric rings seed, merge and
// step into one connected wet shore system
// edit for: scene path shapes, join expectations, scene step stability

const assert = require('node:assert/strict');
// classic-script order arrives as globals; scenes dig through BED before RIVER seeds
global.MAP = require('../map.js');
global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
global.RIVER = require('../river.js');
global.WATER = require('../water.js');
global.SHOREFACES = require('../shore_faces.js');
const SHORE = require('../shores.js');

// mirrors buildWorld's shape branch: dig every path, one reach per path, uniform width
function buildScene(shape) {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	MAP.generate(map, 7, 0);
	const paths = shape === 'rings' ? BED.ringPaths(map) : BED.crossPaths(map);
	for (const path of paths) BED.dig(map, path, RIVER.BAND);
	const reaches = [];
	for (const path of paths) {
		const one = RIVER.create(map, path);
		for (const reach of one.reaches) {
			for (let i = 0; i < reach.samples.length; i++) {
				const sample = reach.samples[i];
				sample.w = 2;
				sample.wRef = 2;
				sample.wExcess = 0;
			}
			const last = reach.samples.length - 1;
			if (reach.samples[0].wl <= reach.samples[last].wl) {
				for (let i = 0; i < reach.samples.length; i++) {
					const sample = reach.samples[i];
					sample.q = reach.discharge;
					sample.qBase = reach.discharge;
					sample.qRef = reach.discharge;
				}
			}
			RIVER.buildFootprints(map, reach);
			reaches.push(reach);
		}
	}
	return { map, river: { reaches } };
}

// ids from reach 0 that also occur on reach 1: the seam of a joined junction
function sharedAcross() {
	const a = SHORE.current.reaches[0];
	const b = SHORE.current.reaches[1];
	const ids = new Set();
	for (let i = 0; i < a.n; i++) {
		ids.add(a.idL[i]);
		ids.add(a.idR[i]);
	}
	let shared = 0;
	for (let i = 0; i < b.n; i++) {
		if (ids.has(b.idL[i])) shared++;
		if (ids.has(b.idR[i])) shared++;
	}
	return shared;
}

// all-pairs strict scan over bank edges; only open reaches have physical mouth chords
function strictCrossings() {
	const reaches = SHORE.current.reaches;
	const segs = (reach) => {
		const out = [];
		for (let i = 0; i < reach.n - 1; i++) {
			out.push([reach.leftX[i], reach.leftY[i], reach.leftX[i + 1], reach.leftY[i + 1]]);
			out.push([reach.rightX[i], reach.rightY[i], reach.rightX[i + 1], reach.rightY[i + 1]]);
		}
		if (!reach.seam) {
			out.push([reach.leftX[0], reach.leftY[0], reach.rightX[0], reach.rightY[0]]);
			out.push([reach.leftX[reach.n - 1], reach.leftY[reach.n - 1],
				reach.rightX[reach.n - 1], reach.rightY[reach.n - 1]]);
		}
		return out;
	};
	const hit = (a, b) => {
		const den = (a[2] - a[0]) * (b[3] - b[1]) - (a[3] - a[1]) * (b[2] - b[0]);
		if (!(Math.abs(den) > 1e-12)) return false;
		const t = ((b[0] - a[0]) * (b[3] - b[1]) - (b[1] - a[1]) * (b[2] - b[0])) / den;
		if (!(t > 1e-9 && t < 1 - 1e-9)) return false;
		const u = ((b[0] - a[0]) * (a[3] - a[1]) - (b[1] - a[1]) * (a[2] - a[0])) / den;
		return u > 1e-9 && u < 1 - 1e-9;
	};
	let found = 0;
	for (let r1 = 0; r1 < reaches.length; r1++) {
		const s1 = segs(reaches[r1]);
		for (let r2 = r1; r2 < reaches.length; r2++) {
			const s2 = segs(reaches[r2]);
			for (let i = 0; i < s1.length; i++) {
				for (let j = r1 === r2 ? i + 1 : 0; j < s2.length; j++) {
					if (r1 === r2 && Math.abs(i - j) <= 1) continue;
					if (hit(s1[i], s2[j])) found++;
				}
			}
		}
	}
	return found;
}

function stepShore(map, steps) {
	let rejected = 0;
	for (let k = 0; k < steps; k++) {
		SHORE.step(map, 0.25, { recycle: false });
		rejected += SHORE.stepResult.rejected;
	}
	return rejected;
}

// scene A: two straight channels crossing — the sweep joins the four corners and wet
// water sits inside the crossed shores
const cross = buildScene('cross');
assert.equal(cross.river.reaches.length, 2, 'the cross scene builds two centerlines');
SHORE.seed(cross.river, 0);
assert.equal(SHORE.current.reaches.length, 2, 'both cross corridors expand');
assert.equal(stepShore(cross.map, 300), 0, 'the cross keeps evolving after the merge');
assert.ok(sharedAcross() >= 4, 'the crossing joins into four shared junction nodes');
assert.equal(strictCrossings(), 0, 'no strict crossing survives in the cross scene');
let wetCenter = false;
for (const reach of SHORE.current.reaches) {
	for (let i = 0; i < reach.samples.length; i++) {
		const s = reach.samples[i];
		if (Math.abs(s.x - 32) < 4 && Math.abs(s.y - 64) < 4 && s.w > 0) wetCenter = true;
	}
}
assert.ok(wetCenter, 'water sits inside the crossed shores');
console.log('cross join: shared=' + sharedAcross() + ' strict=' + strictCrossings() + ' wetCenter=' + wetCenter);

// scene B: concentric rings one channel apart — proximity welds them into a single
// circular river that stays finite through stepping
const rings = buildScene('rings');
assert.equal(rings.river.reaches.length, 2, 'the rings scene builds two circles');
SHORE.seed(rings.river, 0);
assert.equal(SHORE.current.reaches.length, 2, 'both ring corridors expand');
assert.equal(stepShore(rings.map, 1200), 0, 'ring banks keep evolving through local contacts');
assert.ok(sharedAcross() >= 1, 'the concentric rings weld into one system');
assert.equal(strictCrossings(), 0, 'no strict crossing survives in the rings scene');
for (const reach of SHORE.current.reaches) {
	let wet = 0;
	for (let i = 0; i < reach.n; i++) {
		assert.ok(Number.isFinite(reach.leftX[i]) && Number.isFinite(reach.leftY[i]),
			'shore banks stay finite');
		if (reach.samples[i].w > 0) wet++;
	}
	assert.ok(wet > 0, 'the circular river carries water');
}
console.log('rings join: shared=' + sharedAcross() + ' strict=' + strictCrossings());
console.log('scene_join_fixtures=pass');
