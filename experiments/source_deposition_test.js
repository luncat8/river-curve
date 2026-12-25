// owns: source-sediment behavior across straight and curved reaches
// edit for: straight/bend exchange, centerline migration and the live neighbor fill target

const assert = require('node:assert/strict');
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

const makeWorld = (curved, source) => {
	const map = MAP.create(0.05);
	map.tilt = 0.2;
	MAP.generate(map, 7, 0.1);
	const savedSeed = RIVER.SEED_AMPLITUDE;
	if (!curved) RIVER.SEED_AMPLITUDE = 0;
	const path = curved ? BED.curvePath(map, 16, 120, 0.2) : RIVER.straightPath(map);
	BED.dig(map, path, RIVER.BAND);
	const river = RIVER.create(map, path);
	RIVER.SEED_AMPLITUDE = savedSeed;
	LAW.SOURCE_SEDIMENT = source;
	WATER.seedSediment(river, source);
	WATER.ledgerStart(map, river);
	return { map, river, reach: river.reaches[0] };
};

// Sediment-rich straight flow can fill banks symmetrically but must not steer the centerline.
{
	const { map, river, reach } = makeWorld(false, 0.55);
	const start = reach.samples.map(s => [s.x, s.y]);
	assert.ok(reach.samples.every(s => Math.abs(s.kappa) < 1e-12), 'fixture is geometrically straight');
	let deposited = 0;
	for (let step = 0; step < 400; step++) {
		const result = WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
		deposited += result.deposited;
		for (let i = 0; i < reach.samples.length; i++) {
			assert.ok(Math.abs(reach.samples[i].x - start[i][0]) < 1e-9, 'straight reach does not drift sideways');
		}
	}
	const ledger = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(ledger.residual) < 1e-9, `straight source ledger closes: ${ledger.residual}`);
	assert.ok(ledger.input > 0 && ledger.suspended > 0 && deposited > 0, 'rich source deposits while retaining suspended sediment');
}

// Curved sections should migrate faster for both clear-dominant and sediment-rich sources.
for (const source of [0.3, 0.8]) {
	const { map, river, reach } = makeWorld(true, source);
	const nearStraightTurn = LAW.BEND_DEPOSITION_SCALE * 0.1;
	const bins = [
		{ samples: 0, migration: 0, deposit: 0 },
		{ samples: 0, migration: 0, deposit: 0 },
	];
	let turnScratch = new Float64Array(0);
	const fillCeilingError = { max: -Infinity };
	const migrate = WATER.migrateReach;
	const deposit = WATER.depositFootprint;
	const fill = MAP.fillCapped;
	WATER.migrateReach = function (current, amount) {
		const n = current.samples.length;
		if (turnScratch.length < n) turnScratch = new Float64Array(n);
		for (let i = 0; i < n; i++) {
			const sample = current.samples[i];
			const kappa = Number.isFinite(sample.kappaEff) ? sample.kappaEff : sample.kappa;
			const turn = Math.abs(kappa) * sample.w;
			turnScratch[i] = turn < nearStraightTurn ? 0 : 1;
			if (i > 0 && i < n - 1) bins[turnScratch[i]].samples++;
		}
		const result = migrate.call(WATER, current, amount);
		const gain = amount > 0 ? amount : 1;
		for (let i = 1; i < n - 1; i++) {
			const moved = Math.min(Math.abs(WATER.dispScratch[i] * gain), WATER.MIGRATION_CAP);
			bins[turnScratch[i]].migration += moved;
		}
		return result;
	};
	WATER.depositFootprint = function (currentMap, sample, fp, budget, dnMax, out) {
		const kappa = Number.isFinite(sample.kappaEff) ? sample.kappaEff : sample.kappa;
		const group = bins[Math.abs(kappa) * sample.w < nearStraightTurn ? 0 : 1];
		const result = deposit.call(WATER, currentMap, sample, fp, budget, dnMax, out);
		group.deposit += result.spent;
		return result;
	};
	MAP.fillCapped = function (currentMap, cell, target, coverage, fraction) {
		const result = fill.call(MAP, currentMap, cell, target, coverage, fraction);
		if (result.visible > 0) {
			fillCeilingError.max = Math.max(fillCeilingError.max, currentMap.heights[cell] - target);
		}
		return result;
	};
	try {
		for (let step = 0; step < 5000; step++) WATER.stepRiver(map, river, 0.25, WATER.DN_MAX);
	} finally {
		WATER.migrateReach = migrate;
		WATER.depositFootprint = deposit;
		MAP.fillCapped = fill;
	}
	assert.ok(bins[0].samples > 0 && bins[1].samples > 0, 'run samples both near-straight and curved sections');
	const straightMigration = bins[0].migration / bins[0].samples;
	const curvedMigration = bins[1].migration / bins[1].samples;
	assert.ok(curvedMigration > straightMigration * 1.5,
		`curved sections migrate faster (${curvedMigration} vs ${straightMigration})`);
	const straightDeposit = bins[0].deposit / bins[0].samples;
	const curvedDeposit = bins[1].deposit / bins[1].samples;
	if (source < 0.5) assert.ok(curvedDeposit > straightDeposit * 1.5,
		`curved sections host more deposition per section (${curvedDeposit} vs ${straightDeposit})`);
	else assert.ok(straightDeposit > 0 && curvedDeposit > 0, 'sediment-rich flow deposits in both bins');
	assert.ok(fillCeilingError.max <= 0, `no fill exceeds its local neighbor (${fillCeilingError.max})`);
	const ledger = WATER.ledgerReconcile(map, river);
	assert.ok(Math.abs(ledger.residual) < 1e-9, `curved source ledger closes: ${ledger.residual}`);
	assert.ok(ledger.eroded > 0 && ledger.deposited > 0 && ledger.input > 0, 'curved source both erodes and deposits under live input');
}

console.log('source_deposition_fixtures=pass');
