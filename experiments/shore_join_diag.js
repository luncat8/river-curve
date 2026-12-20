// owns: joined-score diagnostics — bank-rejection class per attempt and mouth-split id leaks
// edit for: scene, step budget, failure sample count

const { buildScene } = require('./shore_profile.js');
const SHORE = require('../shores.js');
const SHOREFACES = require('../shore_faces.js');

const scene = process.argv[2] || 'cross';
const STEPS = Number(process.argv[3]) || 300;
const SAMPLES = 12;

const tally = {
	attempts: 0, inversion: 0, crossing: 0, other: 0,
	mouthCross: 0, sharedCross: 0, freshId0: 0, freshIdOther: 0,
	rcTrue: 0, rcFalse: 0, reland: 0, relandOk: 0, hits: 0,
};
const firstFail = {};
const cells = new Set();
let samplesLeft = SAMPLES;
let stepNo = 0;
let lastSample = '';
const dumped = {};

// re-derive the failure class after the real candidateOk refuses: the sim deltas and
// the shared candidate scratch are still current, so the same checks classify the refusal
const realCandidateOk = SHORE.candidateOk;
SHORE.candidateOk = function (reach) {
	const ok = realCandidateOk.call(this, reach);
	if (ok) return ok;
	tally.attempts++;
	const n = reach.n;
	const cand = this.candidateFor(reach);
	const sim = this.sim;
	let reason = 'inversion';
	let at = -1;
	for (let i = 1; i < n - 1; i++) {
		const s = reach.samples[i];
		const nx = s.nx;
		const ny = s.ny;
		const lx = reach.leftX[i] - nx * sim.dwR[i];
		const ly = reach.leftY[i] - ny * sim.dwR[i];
		const rx = reach.rightX[i] + nx * sim.dwL[i];
		const ry = reach.rightY[i] + ny * sim.dwL[i];
		if ((rx - lx) * nx + (ry - ly) * ny < 0) { reason = 'inversion'; at = i; break; }
		cand.leftX[i] = lx;
		cand.leftY[i] = ly;
		cand.rightX[i] = rx;
		cand.rightY[i] = ry;
		reason = '';
	}
	if (reason === 'inversion') tally.inversion++;
	else {
		reason = this.validateCand(reach, cand, false);
		if (reason === 'crossing') tally.crossing++;
		else tally.other++;
	}
	const r = SHORE.current.reaches.indexOf(reach);
	if (!(r in firstFail)) firstFail[r] = stepNo;
	const mouth = this.firstCrossingMouth(cand, reach);
	if (reason === 'crossing') {
		if (mouth.mouth) tally.mouthCross++;
		if (mouth.shared) tally.sharedCross++;
	}
	// one sample per step and reach: the retry loop would otherwise fill the budget
	// with halved-gain repeats of the same station
	const slot = stepNo + ':' + r;
	if (samplesLeft > 0 && slot !== lastSample) {
		lastSample = slot;
		samplesLeft--;
		const i = at >= 0 ? at : -1;
		const chord = i >= 0
			? Math.hypot(reach.leftX[i] - reach.rightX[i], reach.leftY[i] - reach.rightY[i])
			: -1;
		const dw = i >= 0 ? sim.dwL[i] + sim.dwR[i] : -1;
		const s = i >= 0 ? reach.samples[i] : null;
		const widthN = s ? (reach.rightX[i] - reach.leftX[i]) * s.nx +
			(reach.rightY[i] - reach.leftY[i]) * s.ny : -1;
		const shared = s ? (this.sharedNode(reach, i) ? 1 : 0) : 0;
		const x = reason === 'inversion' && i >= 0 ? (reach.leftX[i] + reach.rightX[i]) * 0.5 : mouth.x;
		const y = reason === 'inversion' && i >= 0 ? (reach.leftY[i] + reach.rightY[i]) * 0.5 : mouth.y;
		console.log(
			'fail step=' + stepNo + ' reach=' + r + ' reason=' + reason +
			' i=' + i + ' chord=' + chord.toFixed(4) + ' widthN=' + widthN.toFixed(4) +
			' n=' + (s ? s.nx.toFixed(3) + ',' + s.ny.toFixed(3) : '-') +
			' dw=' + dw.toFixed(5) + ' shared=' + shared +
			' mouth=' + (mouth.mouth ? 1 : 0) +
			' x=' + x.toFixed(2) + ' y=' + y.toFixed(2)
		);
		if (reason === 'inversion' && !(r in dumped)) {
			dumped[r] = 1;
			for (let k = Math.max(1, i - 2); k <= Math.min(reach.n - 2, i + 2); k++) {
				const t = reach.samples[k];
				console.log(
					'  st=' + k + ' L=' + reach.leftX[k].toFixed(2) + ',' + reach.leftY[k].toFixed(2) +
					' R=' + reach.rightX[k].toFixed(2) + ',' + reach.rightY[k].toFixed(2) +
					' c=' + t.x.toFixed(2) + ',' + t.y.toFixed(2) +
					' n=' + t.nx.toFixed(3) + ',' + t.ny.toFixed(3) +
					' ids=' + reach.idL[k] + '/' + reach.idR[k]
				);
			}
		}
		cells.add(Math.floor(x / 2) + '_' + Math.floor(y / 2));
	}
	return ok;
};

// first strict self-crossing of the candidate loop: where it sits and whether it
// involves a mouth chord or a shared junction station (geometry from cand, ids from reach)
SHORE.firstCrossingMouth = function (cand, reach) {
	const n = cand.n;
	const count = 2 * n;
	const station = (idx) => (idx < n ? idx : 2 * n - 1 - idx);
	for (let i = 0; i < count; i++) {
		const i1 = (i + 1) % count;
		const ax = this.loopX(cand, i);
		const ay = this.loopY(cand, i);
		const bx = this.loopX(cand, i1);
		const by = this.loopY(cand, i1);
		for (let j = i + 2; j < count; j++) {
			if (i === 0 && j === count - 1) continue;
			const j1 = (j + 1) % count;
			const cx = this.loopX(cand, j);
			const cy = this.loopY(cand, j);
			const dx = this.loopX(cand, j1);
			const dy = this.loopY(cand, j1);
			const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
			const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
			const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
			const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
			if (!(abC * abD < -1e-12 && cdA * cdB < -1e-12)) continue;
			const mouth = i === n - 1 || i === count - 1 || j === n - 1 || j === count - 1;
			let shared = false;
			for (const idx of [i, i1, j, j1]) {
				if (this.sharedNode(reach, station(idx))) shared = true;
			}
			return { mouth, shared, x: (ax + cx) * 0.5, y: (ay + cy) * 0.5 };
		}
	}
	return { mouth: false, shared: false, x: -1, y: -1 };
};

// a mouth split must leave the fresh station on real ids; zero means growIds' empty slot
const realResolveMouth = SHORE.resolveMouth;
SHORE.resolveMouth = function (list, hit) {
	const done = realResolveMouth.call(this, list, hit);
	if (!done) return done;
	const fromFirst = !!hit.m1;
	const reach = list[fromFirst ? hit.r2 : hit.r1];
	const at = (fromFirst ? hit.j2 : hit.j1) + 1;
	if (reach.idL[at] === 0 && reach.idR[at] === 0) tally.freshId0++;
	else tally.freshIdOther++;
	return done;
};

// catch the op that first stacks two identical stations: zero-length spans make the
// next refresh derive garbage normals and the pair inverts for good
const dupSeen = new Set();
function scanDup(label) {
	const list = SHORE.current ? SHORE.current.reaches : [];
	for (let r = 0; r < list.length; r++) {
		const reach = list[r];
		if (!reach.idL) continue;
		for (let i = 1; i < reach.n; i++) {
			if (reach.leftX[i] !== reach.leftX[i - 1] || reach.leftY[i] !== reach.leftY[i - 1]) continue;
			if (reach.rightX[i] !== reach.rightX[i - 1] || reach.rightY[i] !== reach.rightY[i - 1]) continue;
			const key = r + ':' + reach.leftX[i].toFixed(4) + ':' + reach.leftY[i].toFixed(4);
			if (dupSeen.has(key)) continue;
			dupSeen.add(key);
			console.log(
				'dup step=' + stepNo + ' after=' + label + ' reach=' + r + ' at=' + i +
				' ids=' + reach.idL[i] + '/' + reach.idR[i] +
				' Lprev=' + reach.leftX[i - 1] + ',' + reach.leftY[i - 1] +
				' L=' + reach.leftX[i] + ',' + reach.leftY[i] +
				' Rprev=' + reach.rightX[i - 1] + ',' + reach.rightY[i - 1] +
				' R=' + reach.rightX[i] + ',' + reach.rightY[i]
			);
		}
	}
}
const realWeld = SHORE.weld;
SHORE.weld = function (reachIndex, side, station, tol) {
	const r = realWeld.call(this, reachIndex, side, station, tol);
	if (!r.applied) return r;
	const best = this.best;
	scanDup('weld split=' + r.split + ' t=' + best.t + ' end=' + best.endpoint +
		' dist=' + best.dist + ' mover=r' + reachIndex + 's' + side + 'st' + station +
		' edge=r' + best.r + 's' + best.side + 'j' + best.j);
	return r;
};
for (const op of ['resolveCrossing', 'resolveMouth', 'spaceSplit', 'spaceFold', 'moveBanks']) {
	const real = SHORE[op];
	SHORE[op] = function () {
		const r = real.apply(this, arguments);
		scanDup(op);
		return r;
	};
}
const realResolveCrossing = SHORE.resolveCrossing;
SHORE.resolveCrossing = function (list, hit) {
	const r = realResolveCrossing.call(this, list, hit);
	if (r) tally.rcTrue++;
	else tally.rcFalse++;
	return r;
};
const realReland = SHORE.relandMouth;
SHORE.relandMouth = function (reach, side, at, hit) {
	tally.reland++;
	const r = realReland.call(this, reach, side, at, hit);
	if (r) tally.relandOk++;
	return r;
};
const realFind = SHORE.findCrossing;
SHORE.findCrossing = function (list) {
	const h = realFind.call(this, list);
	if (h && tally.hits < 8) {
		tally.hits++;
		console.log(
			'hit step=' + stepNo + ' mouth=' + (h.m1 || h.m2 ? 1 : 0) +
			' pair=' + h.r1 + ':' + h.s1 + ':' + h.j1 + 'x' + h.r2 + ':' + h.s2 + ':' + h.j2 +
			' t=' + h.t1.toFixed(8) + ',' + h.t2.toFixed(8) +
			' at=' + h.x.toFixed(3) + ',' + h.y.toFixed(3)
		);
	}
	return h;
};

const built = buildScene(scene);
SHORE.seed(built.river, 0);
if (!SHORE.current) {
	console.log('scene=' + scene + ' seed=dropped');
	process.exit(1);
}
let rejected = 0;
for (stepNo = 1; stepNo <= STEPS; stepNo++) {
	SHORE.step(built.map, 0.25, { recycle: false });
	rejected += SHORE.stepResult.rejected;
}
let id0 = 0;
let n = 0;
for (const reach of SHORE.current.reaches) {
	n += reach.n;
	for (let i = 0; i < reach.n; i++) {
		if (reach.idL[i] === 0) id0++;
		if (reach.idR[i] === 0) id0++;
	}
}
let face0 = 'none';
for (let f = 0; f < SHOREFACES.faceCount; f++) {
	if (SHOREFACES.faceIds[f] !== 0) continue;
	let ports = '';
	for (let p = SHOREFACES.idHead[0]; p; p = SHOREFACES.portNext[p - 1]) {
		const at = p - 1;
		ports += (ports ? ',' : '') + SHOREFACES.portReach[at] + ':' + SHOREFACES.portStation[at];
	}
	face0 = 'ports=' + ports;
}
console.log(
	'scene=' + scene + ' steps=' + STEPS + ' rejected=' + rejected +
	' attempts=' + tally.attempts +
	' inversion=' + tally.inversion +
	' crossing=' + tally.crossing +
	' mouthCross=' + tally.mouthCross +
	' sharedCross=' + tally.sharedCross +
	' other=' + tally.other +
	' freshId0=' + tally.freshId0 +
	' freshIdOther=' + tally.freshIdOther +
	' rcTrue=' + tally.rcTrue + ' rcFalse=' + tally.rcFalse +
	' reland=' + tally.reland + ' relandOk=' + tally.relandOk +
	' failCells=' + cells.size +
	' n=' + n + ' id0=' + id0 +
	' faces=' + SHOREFACES.faceCount +
	' face0=' + face0
);
console.log('first_fail ' + JSON.stringify(firstFail));
