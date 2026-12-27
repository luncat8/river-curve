// owns: long-run bank exchange diagnostic for the reported clear-water scene
// edit for: reserve exhaustion, displacement and material accounting
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const BED = global.BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = require('../water.js');
LAW.ERODE_RATE = 0.05;
LAW.BEND_CURVATURE_SCALE = 0.3;
LAW.SOURCE_SEDIMENT = 0;
LAW.SEDIMENT_CAPACITY = 0.76;
const map = MAP.create(0.05);
map.tilt = 0.2;
MAP.generate(map, 7, 0.2);
const river = RIVER.create(map, BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * 0.2), RIVER.BAND));
WATER.seedSediment(river);
WATER.ledgerStart(map, river);
const samples = river.reaches[0].samples;
function snapshot() { return samples.map(s => [s.x, s.y]); }
function distance(previous) {
	let sum = 0;
	for (const s of samples) {
		let best = Infinity;
		for (let i = 1; i < previous.length; i++) {
			const a = previous[i - 1], b = previous[i];
			const dx = b[0] - a[0], dy = b[1] - a[1];
			const length2 = dx * dx + dy * dy;
			const t = Math.max(0, Math.min(1, length2 > 0 ? ((s.x - a[0]) * dx + (s.y - a[1]) * dy) / length2 : 0));
			best = Math.min(best, Math.hypot(s.x - a[0] - t * dx, s.y - a[1] - t * dy));
		}
		sum += best;
	}
	return sum / samples.length;
}
let previous = snapshot();
const windowTravel = [];
for (let i = 0; i < 41390; i++) {
	WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	if ((i + 1) % 10000 === 0 || i === 41389) {
		windowTravel.push(distance(previous));
		previous = snapshot();
	}
}
RIVER.refresh(map, river.reaches[0]);
let zero = 0, tiny = 0, both = 0, diff = 0, reserve = 0, count = 0;
for (const s of samples) {
	let costs = [0, 0];
	for (let side = 0; side < 2; side++) {
		const fp = side ? s.fpOutR : s.fpOutL;
		for (let k = 0; k < fp.n; k++) {
			const c = fp.cells[k];
			costs[side] += MAP.advanceCost(map, c, s.wl, fp.cov[k]);
			reserve += map.reserve[c]; count++;
		}
	}
	if (costs[0] === 0 || costs[1] === 0) zero++;
	if (costs[0] < 1e-6 && costs[1] < 1e-6) tiny++;
	if (s.dnL > 0.049 && s.dnR > 0.049) both++;
	diff += Math.abs(s.dnL - s.dnR) * 0.5;
}
console.log(JSON.stringify({samples:samples.length, windowTravel, zeroCostSides:zero, bothTinyCost:tiny, bothMaxAdvance:both, meanMigration:diff/samples.length, meanReserve:reserve/count, ledger:WATER.ledgerReconcile(map,river)}));
