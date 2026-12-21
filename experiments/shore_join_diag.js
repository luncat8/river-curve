// owns: joined-score diagnostics — bank-rejection class per attempt and mouth-split id leaks
// edit for: scene, step budget, failure sample count

const { buildScene } = require('./shore_profile.js');
const SHORE = require('../shores.js');
const SHOREFACES = require('../shore_faces.js');

const scene = process.argv[2] || 'cross';
const STEPS = Number(process.argv[3]) || 300;
const SAMPLES = 12;

const tally = {
	attempts: 0, inversion: 0, crossing: 0, pinch: 0, other: 0,
	mouthCross: 0, sharedCross: 0, freshId0: 0, freshIdOther: 0,
	rcTrue: 0, rcFalse: 0, reland: 0, relandOk: 0, hits: 0,
};
const firstFail = {};
const cells = new Set();
let samplesLeft = SAMPLES;
let stepNo = 0;
let lastSample = '';
const dumped = {};

// classify the actual gate result; candidateOk now receives its gain and local scale
// explicitly, so rebuilding a different candidate here would corrupt the diagnosis.
const realCandidateOk = SHORE.candidateOk;
SHORE.candidateOk = function (reach, gain, bankScale) {
	const ok = realCandidateOk.call(this, reach, gain, bankScale);
	if (ok) return ok;
	tally.attempts++;
	const failure = this.candidateFailure;
	const reason = failure.reason || 'other';
	if (reason === 'inversion') tally.inversion++;
	else if (reason === 'crossing') tally.crossing++;
	else if (reason === 'pinch') tally.pinch++;
	else tally.other++;
	const r = this.current.reaches.indexOf(reach);
	if (!(r in firstFail)) firstFail[r] = stepNo;
	const hit = failure.crossing;
	const cand = this.candGeom;
	const edgeMid = (side, edge) => {
		if (side < 0) {
			const i = edge === 0 ? 0 : cand.n - 1;
			return { x: (cand.leftX[i] + cand.rightX[i]) * 0.5, y: (cand.leftY[i] + cand.rightY[i]) * 0.5 };
		}
		const xs = side === 0 ? cand.leftX : cand.rightX;
		const ys = side === 0 ? cand.leftY : cand.rightY;
		return { x: (xs[edge] + xs[edge + 1]) * 0.5, y: (ys[edge] + ys[edge + 1]) * 0.5 };
	};
	let x = -1;
	let y = -1;
	if (hit) {
		const a = edgeMid(hit.sideA, hit.edgeA);
		const b = edgeMid(hit.sideB, hit.edgeB);
		x = (a.x + b.x) * 0.5;
		y = (a.y + b.y) * 0.5;
		if (hit.sideA < 0 || hit.sideB < 0) tally.mouthCross++;
		const sharedEdge = (side, edge) => {
			const stations = side < 0 ? [edge === 0 ? 0 : reach.n - 1] : [edge, edge + 1];
			return stations.some((i) => i >= 0 && i < reach.n && this.sharedNode(reach, i));
		};
		if (sharedEdge(hit.sideA, hit.edgeA) || sharedEdge(hit.sideB, hit.edgeB)) tally.sharedCross++;
	} else if (failure.station >= 0) {
		const i = failure.station;
		x = (reach.leftX[i] + reach.rightX[i]) * 0.5;
		y = (reach.leftY[i] + reach.rightY[i]) * 0.5;
	}
	const slot = stepNo + ':' + r;
	if (samplesLeft > 0 && slot !== lastSample) {
		lastSample = slot;
		samplesLeft--;
		const i = failure.station;
		const s = i >= 0 ? reach.samples[i] : null;
		const chord = s ? Math.hypot(reach.leftX[i] - reach.rightX[i], reach.leftY[i] - reach.rightY[i]) : -1;
		const widthN = s ? (reach.rightX[i] - reach.leftX[i]) * s.nx +
			(reach.rightY[i] - reach.leftY[i]) * s.ny : -1;
		const shared = s ? (this.sharedNode(reach, i) ? 1 : 0) : 0;
		console.log(
			'fail step=' + stepNo + ' reach=' + r + ' reason=' + reason +
			' gain=' + gain.toFixed(6) + ' i=' + i + ' chord=' + chord.toFixed(4) +
			' widthN=' + widthN.toFixed(4) + ' shared=' + shared +
			' crossing=' + (hit ? hit.sideA + ':' + hit.edgeA + 'x' + hit.sideB + ':' + hit.edgeB : '-') +
			' x=' + x.toFixed(2) + ' y=' + y.toFixed(2)
		);
		if (reason === 'inversion' && i >= 0 && !(r in dumped)) {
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
		if (Number.isFinite(x) && Number.isFinite(y)) cells.add(Math.floor(x / 2) + '_' + Math.floor(y / 2));
	}
	return ok;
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
		' pinch=' + tally.pinch +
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
