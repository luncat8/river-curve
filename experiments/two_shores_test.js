// owns: two-shores scene contract — discharge, mass, shore validity and drying over a run
// edit for: scene list, run length, tolerances

const assert = require('node:assert/strict');
const { WORLD, build, assertShores } = require('./shore_world.js');
const { MAP, LAW, SHORE, SHOREFLOW, TWOSHORES } = WORLD;

const DT = 0.25;
const STEPS = 2400;
const shoelace = () => {
	let sum = 0;
	for (let k = 0; k < SHORE.loopCount; k++) sum += SHORE.loops[k].area;
	return sum;
};

for (const [scene, outlines] of [['cross', 1], ['rings', 1], ['curved', 1], ['default', 1], ['wave', 1]]) {
	const { map } = build(scene);
	assertShores(`${scene} seed`);
	let water = 0;
	for (let k = 0; k < SHORE.loopCount; k++) if (SHORE.loops[k].area > 0) water++;
	assert.equal(water, outlines, `${scene}: touching channels seed as one body of water`);
	assert.ok(Math.abs(shoelace() - SHOREFLOW.wetArea) < 0.05, `${scene}: cell coverage equals the enclosed area`);
	assert.ok(Math.abs(SHOREFLOW.outflow / TWOSHORES.springQ - 1) < 0.01, `${scene}: seeded flow is steady`);
	let worst = 0;
	for (let i = 1; i <= STEPS; i++) {
		TWOSHORES.step(map, DT, {});
		if (i % 200) continue;
		assert.equal(SHORE.countCrossings(), 0, `${scene}: no shore crosses another at ${i}`);
		assertShores(`${scene} ${i}`);
		worst = Math.max(worst, Math.abs(SHOREFLOW.outflow / TWOSHORES.springQ - 1));
	}
	const { eroded, deposited } = TWOSHORES.ledger;
	assert.ok(worst < 0.1, `${scene}: what the springs give leaves the map (${worst})`);
	assert.ok(eroded > 0 && deposited > 0, `${scene}: shores are cut and built`);
	assert.ok(Math.abs(TWOSHORES.residual(map)) < 1e-7, `${scene}: mass closes`);
	assert.ok(SHOREFLOW.meanWidth < 6, `${scene}: width stays a river's (${SHOREFLOW.meanWidth})`);
	console.log(`scene=${scene} q_err=${worst.toFixed(4)} width=${SHOREFLOW.meanWidth.toFixed(2)} loops=${SHORE.loopCount} joined=${SHORE.stats.joined} parted=${SHORE.stats.parted}`);
}

// loop mode is a closed basin
{
	const { map } = build('curved', { fraction: 0.5 });
	assert.ok(TWOSHORES.ledger.load0 > 0, 'the seed carries the requested sediment');
	for (let i = 0; i < 400; i++) TWOSHORES.step(map, DT, { recycle: true });
	assert.ok(TWOSHORES.ledger.recycled > 0 && TWOSHORES.ledger.exported === 0 && TWOSHORES.ledger.input === 0);
	assert.ok(Math.abs(TWOSHORES.residual(map)) < 1e-7, 'recycled mass closes');
}

// sediment from the spring joins the ledger
{
	const source = LAW.SOURCE_SEDIMENT;
	LAW.SOURCE_SEDIMENT = 0.8;
	const { map } = build('curved');
	for (let i = 0; i < 400; i++) TWOSHORES.step(map, DT, {});
	LAW.SOURCE_SEDIMENT = source;
	assert.ok(TWOSHORES.ledger.input > 0);
	assert.ok(Math.abs(TWOSHORES.residual(map)) < 1e-7, 'spring sediment closes');
}

// only the flow holds shores apart
{
	const { map, river } = build('curved');
	const full = SHOREFLOW.wetArea;
	for (const reach of river.reaches) reach.discharge = 0;
	for (let i = 0; i < 2000; i++) TWOSHORES.step(map, DT, {});
	assert.ok(SHOREFLOW.wetArea < 0.2 * full, `without discharge the shores close (${SHOREFLOW.wetArea} of ${full})`);
	assert.ok(Math.abs(TWOSHORES.residual(map)) < 1e-7, 'drying keeps the mass');
}

// twice the discharge needs a wider river, not a faster one
{
	const widths = [0.02, 0.04].map(q => {
		const { map, river } = build('wave');
		for (const reach of river.reaches) reach.discharge = q;
		for (let i = 0; i < 1500; i++) TWOSHORES.step(map, DT, {});
		return SHOREFLOW.meanWidth;
	});
	assert.ok(widths[1] > 1.4 * widths[0], `width answers discharge ${widths}`);
}

// water leaves over the map edge even from a closed ring
{
	const { map } = build('rings');
	for (let i = 0; i < 6000; i++) TWOSHORES.step(map, DT, {});
	let mouth = false;
	for (let i = 0; i < SHORE.size; i++) if (SHORE.next[i] >= 0 && SHORE.isEdge(i)) mouth = true;
	assert.ok(mouth, 'a fed ring spills downhill until it reaches the edge');
	assert.ok(MAP.total(map) > 0);
}
console.log('two_shores=pass');
