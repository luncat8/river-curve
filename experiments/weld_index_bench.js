// owns: same-process baseline/post weld-broadphase benchmark on identical long-run fixtures
// edit for: scene list, step count, metric keys

const assert = require('node:assert/strict');
// shore_profile's side effects install the classic-script globals and export its scene builder
const { buildScene } = require('./shore_profile.js');
const SHORE = require('../shores.js');

const timingKeys = ['ms_step', 'ms_weld', 'ms_spacing', 'ms_sweep'];
const countKeys = ['weld', 'spacing', 'sweep', 'rejected', 'faces', 'n'];

function run(scene, steps, indexed) {
	SHORE.useEdgeIndex = indexed;
	SHORE.nextId = 0;
	const built = buildScene(scene);
	SHORE.seed(built.river, 0);
	if (!SHORE.current) return null;
	const m = { step: 0, weld: 0, spacing: 0, sweep: 0, rebuilds: 0, weldOps: 0, spacingOps: 0, sweepOps: 0, rejected: 0 };
	const orig = {
		weldPass: SHORE.weldPass,
		spacingPass: SHORE.spacingPass,
		sweepPass: SHORE.sweepPass,
		rebuildEdgeGrid: SHORE.rebuildEdgeGrid,
	};
	SHORE.weldPass = function (tolerance) {
		const t0 = performance.now();
		const r = orig.weldPass.call(this, tolerance);
		m.weld += performance.now() - t0;
		m.weldOps += r;
		return r;
	};
	SHORE.spacingPass = function () {
		const t0 = performance.now();
		const r = orig.spacingPass.call(this);
		m.spacing += performance.now() - t0;
		m.spacingOps += r;
		return r;
	};
	SHORE.sweepPass = function () {
		const t0 = performance.now();
		const r = orig.sweepPass.call(this);
		m.sweep += performance.now() - t0;
		m.sweepOps += r;
		return r;
	};
	SHORE.rebuildEdgeGrid = function () {
		m.rebuilds++;
		return orig.rebuildEdgeGrid.call(this);
	};
	for (let i = 0; i < steps; i++) {
		const t0 = performance.now();
		SHORE.step(built.map, 0.25, { recycle: false });
		m.step += performance.now() - t0;
		m.rejected += SHORE.stepResult.rejected;
	}
	Object.assign(SHORE, orig);
	let n = 0;
	for (const reach of SHORE.current.reaches) n += reach.n;
	return {
		ms_step: m.step / steps,
		ms_weld: m.weld / steps,
		ms_spacing: m.spacing / steps,
		ms_sweep: m.sweep / steps,
		rebuilds: m.rebuilds,
		weld: m.weldOps,
		spacing: m.spacingOps,
		sweep: m.sweepOps,
		rejected: m.rejected,
		faces: SHORE.stepResult.faces,
		n,
	};
}

const fmt3 = (v) => v.toFixed(3);

function variantLine(scene, variant, m) {
	return 'scene=' + scene + ' variant=' + variant +
		' ms_step=' + fmt3(m.ms_step) +
		' ms_weld=' + fmt3(m.ms_weld) +
		' ms_spacing=' + fmt3(m.ms_spacing) +
		' ms_sweep=' + fmt3(m.ms_sweep) +
		' rebuilds=' + m.rebuilds +
		' weld=' + m.weld +
		' spacing=' + m.spacing +
		' sweep=' + m.sweep +
		' rejected=' + m.rejected +
		' faces=' + m.faces +
		' n=' + m.n;
}

// topology counts must be identical — a nonzero delta means the index changed behavior;
// timing deltas over 5% are flagged for the decision, not treated as failures
function compareLine(scene, off, on) {
	for (const key of countKeys) {
		assert.equal(on[key], off[key], scene + ': ' + key + ' must match the baseline exactly');
	}
	let flag = 0;
	let out = 'scene=' + scene + ' cmp=1';
	for (const key of timingKeys) {
		const delta = off[key] === 0 ? 0 : (on[key] - off[key]) / off[key] * 100;
		if (Math.abs(delta) > 5) flag = 1;
		out += ' d_' + key + '=' + (delta >= 0 ? '+' : '') + delta.toFixed(1) + '%';
	}
	for (const key of countKeys) out += ' d_' + key + '=' + (on[key] - off[key]);
	return out + ' flag=' + flag;
}

function main() {
	const scenes = process.argv[2] && process.argv[2] !== 'all'
		? [process.argv[2]]
		: ['cross', 'rings', 'curved'];
	const steps = Number(process.argv[3]) || 5000;
	for (const scene of scenes) {
		// discarded warmup of both variants: without it the second run inherits the
		// JIT tier of shared step code and timing deltas reflect order, not the index
		const warm = Math.min(500, steps);
		run(scene, warm, false);
		run(scene, warm, true);
		const off = run(scene, steps, false);
		const on = run(scene, steps, true);
		if (!off || !on) {
			console.log('scene=' + scene + ' seed=dropped');
			continue;
		}
		console.log(variantLine(scene, 'off', off));
		console.log(variantLine(scene, 'on', on));
		console.log(compareLine(scene, off, on));
	}
}

if (require.main === module) main();
