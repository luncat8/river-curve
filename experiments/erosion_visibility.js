// owns: erosion visibility measurement — centerline travel, width and curvature growth per noise level
// edit for: noise levels, step budget, source row

const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
global.RIVER = RIVER;
const WATER = require('../water.js');

const STEPS = Number(process.argv[2]) || 12000;
const SOURCE_DROP = 0.2;
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;

for (const noise of [0, 0.01, 0.1, 0.2]) {
	const map = MAP.create(0.05);
	map.tilt = 0.05;
	MAP.generate(map, 7, noise);
	const path = BED.generate(map, map.nx >> 1, Math.round((map.ny - 1) * SOURCE_DROP), RIVER.BAND);
	const river = RIVER.create(map, path);
	const samples = river.reaches[0].samples;
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	const x0 = samples.map(sample => sample.x);
	const y0 = samples.map(sample => sample.y);
	const width0 = mean(samples.map(sample => sample.w));
	let asymmetric = 0;
	let symmetric = 0;
	const migrate = WATER.migrateReach;
	WATER.migrateReach = (reach, amount) => {
		for (const sample of reach.samples) {
			asymmetric += Math.abs(sample.dnL - sample.dnR) * 0.5;
			symmetric += Math.abs(sample.dnL + sample.dnR);
		}
		return migrate(reach, amount);
	};
	const time0 = process.hrtime.bigint();
	for (let i = 0; i < STEPS; i++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	const ms = Number(process.hrtime.bigint() - time0) / 1e6;
	WATER.migrateReach = migrate;
	RIVER.refresh(map, river.reaches[0]);
	LAW.updateReach(river.reaches[0]);
	let travel = 0;
	for (let i = 0; i < Math.min(samples.length, x0.length); i++) {
		travel = Math.max(travel, Math.hypot(samples[i].x - x0[i], samples[i].y - y0[i]));
	}
	const ledger = WATER.ledgerReconcile(map, river);
	let saturation = 0;
	let loadMax = 0;
	let qZero = 0;
	for (let i = 0; i < samples.length; i++) {
		const sample = samples[i];
		const sat = LAW.saturation(sample.load, WATER.sectionLength(samples, i));
		saturation += sat;
		if (sample.load > loadMax) loadMax = sample.load;
		if (!(sample.q > 0)) qZero++;
	}
	const kappa = Math.max(...samples.map(sample => Math.abs(sample.kappa)));
	console.log(`noise=${noise} steps=${STEPS} samples=${samples.length} max_travel_cells=${travel.toFixed(2)} width0=${width0.toFixed(2)} width1=${mean(samples.map(sample => sample.w)).toFixed(2)} width_max=${Math.max(...samples.map(sample => sample.w)).toFixed(2)} load_mean=${mean(samples.map(sample => sample.load)).toFixed(2)} load_max=${loadMax.toFixed(2)} saturation_mean=${(saturation / samples.length).toFixed(3)} q_zero_sections=${qZero} asymmetric_dn=${asymmetric.toFixed(1)} symmetric_dn=${symmetric.toFixed(1)} kappa_max=${kappa.toFixed(3)} eroded=${ledger.eroded.toFixed(1)} deposited=${ledger.deposited.toFixed(1)} suspended=${ledger.suspended.toFixed(1)} drift=${ledger.drift.toExponential(1)} ms_per_step=${(ms / STEPS).toFixed(2)}`);
}
