// owns: long-run bank exchange diagnostic for the reported clear-water scene
// edit for: reserve exhaustion, displacement and material accounting
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP; global.LAW = LAW; global.CURVE = CURVE;
const BED = require('../bed.js');
const RIVER = require('../river.js'); global.RIVER = RIVER;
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
for (let i = 0; i < 41390; i++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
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
console.log(JSON.stringify({samples:samples.length, zeroCostSides:zero, bothTinyCost:tiny, bothMaxAdvance:both, meanMigration:diff/samples.length, meanReserve:reserve/count, ledger:WATER.ledgerReconcile(map,river)}));
