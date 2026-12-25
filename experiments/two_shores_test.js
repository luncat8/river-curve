// owns: two-shores scene contract — discharge, mass, shore validity and drying over a run
// edit for: scene list, run length, tolerances

const assert = require('node:assert/strict');
const { WORLD, build, assertShores } = require('./shore_world.js');
const { MAP, LAW, SHORE, SHOREFLOW, SHORELAND, TWOSHORES } = WORLD;

global.BALANCE = require('../balance.js');
const SHOREMETRICS = require('../shore_metrics.js');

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
	// the water soon runs clear, and clear water closes at the slowest rate
	for (const reach of river.reaches) reach.discharge = 0;
	for (let i = 0; i < 4000; i++) TWOSHORES.step(map, DT, {});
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

// Land answers the river: the same bends eat less of a high bank, and what they leave is a
// lower bed or a bar at the water, never the old land.
{
	const retreat = lift => {
		const { map } = build('curved');
		const wetAtSeed = SHORELAND.wet.slice();
		for (let i = 0; i < map.heights.length; i++) if (!wetAtSeed[i]) map.heights[i] += lift;
		TWOSHORES.ledger.terrain0 = MAP.total(map);
		const before = map.heights.map((h, i) => h + map.reserve[i]);
		for (let i = 0; i < 1500; i++) TWOSHORES.step(map, DT, {});
		assert.ok(Math.abs(TWOSHORES.residual(map)) < 1e-7, 'the lifted land closes');
		let taken = 0;
		let left = 0;
		let lowered = 0;
		for (let i = 0; i < map.heights.length; i++) {
			if (!wetAtSeed[i] && SHORELAND.wet[i] === 1) {
				taken++;
				if (map.heights[i] + map.reserve[i] < before[i] - 0.5 * map.depth) lowered++;
			}
			if (wetAtSeed[i] === 1 && !SHORELAND.wet[i] && map.reserve[i] > 0.5 * map.depth) left++;
		}
		assert.ok(lowered > 0.9 * taken, `taken land is cut down (${lowered} of ${taken})`);
		assert.ok(left > 0, 'sediment rebuilds the ground the river left');
		return taken;
	};
	const low = retreat(0);
	const high = retreat(0.15);
	console.log(`taken_low=${low} taken_high=${high}`);
	assert.ok(high < 0.8 * low, `high land holds the river back (${high} against ${low})`);
}

// clear water leaves the spring and picks its sediment up on the way
{
	const { map } = build('wave');
	for (let i = 0; i < 3000; i++) TWOSHORES.step(map, DT, {});
	const carried = [0, 0];
	const water = [0, 0];
	for (let k = 0; k < SHOREFLOW.n; k++) {
		const c = SHOREFLOW.cell[k];
		const half = c / SHOREFLOW.stride < map.ny ? 0 : 1;
		carried[half] += SHOREFLOW.load[c];
		water[half] += SHOREFLOW.area[c];
	}
	assert.ok(carried[1] / water[1] > 1.3 * carried[0] / water[0], 'sediment travels down the river');
	assert.ok(TWOSHORES.ledger.exported > 0, 'and leaves over the map edge');
}

// a cut-off bend is plugged at its necks first: the water between them stays as a lake
{
	const { map } = build('oxbow');
	const wetAt = (x, y) => SHORELAND.wet[x + y * map.nx] > 0;
	let lake = false;
	for (let i = 0; i < 2000; i++) {
		TWOSHORES.step(map, DT, {});
		let water = 0;
		for (let k = 0; k < SHORE.loopCount; k++) if (SHORE.loops[k].area > 0) water++;
		if (water > 1 && wetAt(50, 62)) lake = true;
	}
	assert.ok(lake, 'the far side of the bend is still wet after both necks closed');
	assert.ok(Math.abs(SHOREFLOW.outflow / TWOSHORES.springQ - 1) < 0.02, 'the river itself runs on');
}

// a mouth whose outlets all lie above the water still lets the river out in the same solve
{
	const { map } = build('curved');
	for (let i = 0; i < 400; i++) TWOSHORES.step(map, DT, {});
	for (let k = 0; k < SHOREFLOW.n; k++) {
		const c = SHOREFLOW.cell[k];
		if (SHOREFLOW.edge[c]) SHOREFLOW.level[c] = SHORELAND.outletGround(map, SHOREFLOW.mapCell(map, c)) - 1e-4;
	}
	SHOREFLOW.solve(map, DT * 4, TWOSHORES.sources, TWOSHORES.conveyance, TWOSHORES.depth, SHOREFLOW.STEP_ITERATIONS);
	const share = SHOREFLOW.outflow / TWOSHORES.springQ;
	assert.ok(share > 0.8 && share < 1.2, `a closed mouth reopens: outflow ${share}`);
}

// new land levels off with the plain: water full of sediment builds no walls, however high it stands
{
	const source = LAW.SOURCE_SEDIMENT;
	LAW.SOURCE_SEDIMENT = 1;
	for (const scene of ['rings', 'default']) {
		const { map } = build(scene);
		const plain = map.heights.slice();
		MAP.generate({ ...map, heights: plain, reserve: map.reserve.slice() }, 7, scene === 'rings' ? 0 : 0.1, 64);
		for (let i = 0; i < 4000; i++) TWOSHORES.step(map, DT, {});
		let worst = 0;
		for (let y = 1; y < map.ny - 1; y++) {
			for (let x = 1; x < map.nx - 1; x++) {
				let top = -Infinity;
				for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) top = Math.max(top, plain[x + u + (y + v) * map.nx]);
				worst = Math.max(worst, map.heights[x + y * map.nx] - top);
			}
		}
		console.log(`scene=${scene} new_land_above_plain=${(worst / map.depth).toFixed(3)}d`);
		assert.ok(worst < 0.15 * map.depth, `${scene}: new land stands ${worst} above the land around`);
	}
	LAW.SOURCE_SEDIMENT = source;
}

// colours follow the river: no blink of the whole water, no cell that pops for a moment
{
	const range = { cmin: 0, cmax: 1, valid: false };
	const colors = (map, view) => {
		SHOREMETRICS.prepare(map, view);
		SHOREMETRICS.scale(view, range);
		const out = new Map();
		for (let k = 0; k < SHOREFLOW.n; k++) {
			const at = (SHOREMETRICS.value(view, k) - range.cmin) / (range.cmax - range.cmin);
			out.set(SHOREFLOW.cell[k], Math.max(0, Math.min(1, at)));
		}
		return out;
	};
	for (const scene of ['curved', 'cross']) {
		for (const view of ['saturation', 'curvature', 'q']) {
			const { map } = build(scene);
			for (let i = 0; i < 1500; i++) TWOSHORES.step(map, DT, {});
			let last = colors(map, view);
			let worst = 0;
			let jumps = 0;
			for (let i = 0; i < 400; i++) {
				TWOSHORES.step(map, DT, {});
				const now = colors(map, view);
				let sum = 0;
				let all = 0;
				for (const [c, v] of now) {
					const by = last.has(c) ? Math.abs(v - last.get(c)) : 0;
					// by visible water: a sliver at the rim is not a pop
					const wet = SHOREFLOW.area[c];
					all += wet;
					sum += by * wet;
					if (by > 0.15) jumps += wet;
				}
				worst = Math.max(worst, sum / all);
				last = now;
			}
			console.log(`scene=${scene} view=${view} worst_change=${worst.toFixed(4)} jumps=${jumps.toFixed(1)}`);
			assert.ok(worst < 0.015, `${scene} ${view}: the whole river does not change colour in one step (${worst})`);
			assert.ok(jumps < 60, `${scene} ${view}: cells do not pop (${jumps})`);
		}
	}
}
console.log('two_shores=pass');
