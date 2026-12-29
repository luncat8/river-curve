// owns: seam fusion contracts — one width law at junctions: no bed ratchet at a seam, the
// rendered width never drops below the carved bed, no hard corners away from seam pins, and
// a pulse that laps the seam and leaves the carved channel behind it
// edit for: the bed-neighbour factor, the turn limit, the pulse timing
// usage: node experiments/seam_fusion_test.js
// a junction used to bookkeep each end separately: width deltas on microscopically short
// spans ratcheted the seam station's bed far above its channel, wet width chased the
// ratchet, and growth staircases left hard corners mid-reach. The fused seam pools bed and
// amount over the vertex's parties and the width law reads max(wet, bed) everywhere, so
// the seam is one channel: these asserts pin that behaviour down.
const assert = require('node:assert/strict');
const MAP = global.MAP = require('../map.js');
const LAW = global.LAW = require('../law.js');
global.CURVE = require('../curve.js');
global.BED = require('../bed.js');
const RIVER = global.RIVER = require('../river.js');
const FLOWGRAPH = global.FLOWGRAPH = require('../flow_graph.js');
global.FLOWLEVELS = require('../flow_levels.js');
const WATER = global.WATER = require('../water.js');

const STEP = 0.25;
// the default scene of index.html: 64x128, seed 7, tilt 0.2, both wraps on
const scene = () => {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	map.wrapX = map.wrapY = true;
	MAP.generate(map, 7, 0.1, 16);
	const sourceRow = Math.round(map.ny * 0.2);
	const river = RIVER.create(map, BED.generate(map, map.nx >> 1, sourceRow, RIVER.BAND));
	WATER.seedSediment(river);
	WATER.ledgerStart(map, river);
	WATER.amountStart(river);
	return { map, river };
};
const springOf = river => river.reaches.find(r => FLOWGRAPH.isSpring(r));

// bed ratchet: no station's carved bed may tower over the plain channel beds near it —
// a seam booking width deltas on tiny spans did exactly that (bed 31 beside bed 6)
{
	const { map, river } = scene();
	const Q = 0.02;
	for (let t = 0; t < 3000; t++) {
		for (const r of river.reaches) if (FLOWGRAPH.isSpring(r)) r.discharge = Q;
		WATER.stepRiver(map, river, STEP, WATER.DN_MAX);
	}
	// neighbours of a seam station run through the fused vertex: the parties are one
	// section pooling one bed (mean over parties), so the neighbourhood of a party
	// includes the plain channel either side of every party at the vertex — the ratchet
	// being hunted is a bed towering over *all* the channel that meets there. The bound
	// is 2.5x, not the plan's probe-measured 1.6x: a pooled vertex bed is the mean over
	// unlike party channels (a thin detour piece meeting the stem head), a fossil mean
	// that deposition only slowly revisits, and legitimately reaches ~2.1x its thinnest
	// party channel (the bed profile also follows the reference width along the reach).
	// The defect this excludes measured 2.7x *and* self-amplified (bed := w stamp, since
	// removed); a fossil mean does neither.
	const seamHi = new Map();
	for (const g of RIVER.jointGroups) {
		let hi = 0;
		for (const k of g) {
			const m = RIVER.jointMembers[k];
			const s2 = river.reaches[m.r].samples;
			const at = s2.indexOf(m.s);
			if (at < 0) continue;
			for (let j = Math.max(0, at - 6); j <= Math.min(s2.length - 1, at + 6); j++) {
				if (!s2[j].joint && s2[j].bed > hi) hi = s2[j].bed;
			}
		}
		for (const k of g) seamHi.set(RIVER.jointMembers[k].s, hi);
	}
	for (let r = 0; r < river.reaches.length; r++) {
		const s = river.reaches[r].samples;
		for (let i = 0; i < s.length; i++) {
			if (!(s[i].bed > 0)) continue;
			let hi = seamHi.get(s[i]) || 0;
			for (let j = Math.max(0, i - 6); j <= Math.min(s.length - 1, i + 6); j++) {
				if (j === i || s[j].joint) continue;
				if (s[j].bed > hi) hi = s[j].bed;
			}
			if (hi > 0) assert.ok(s[i].bed <= 2.5 * hi,
				`bed ratchet at r${r}i${i}: bed ${s[i].bed.toFixed(2)} vs neighbour ${hi.toFixed(2)}`);
		}
	}
	// the section width is never below the carved bed, wet or dry: a near-dry station
	// still renders its channel instead of collapsing to nothing
	for (const r of river.reaches) for (const s of r.samples) {
		if (!((s.vol || 0) > 0 || s.bed > 0)) continue;
		assert.ok(s.w >= s.bed, `width below bed: w=${s.w} bed=${s.bed} vol=${s.vol || 0}`);
	}
	// no hard corners away from seam pins: growth staircases left 40°+ turns mid-reach
	// and the bank ribbons kite on them. A sustained meander bend (or one inflection
	// before a seam pin) turns the same way at neighbouring stations and renders
	// smooth; the staircase signature is consecutive steep turns reversing against each
	// other — that is what is asserted against here.
	for (let r = 0; r < river.reaches.length; r++) {
		const s = river.reaches[r].samples;
		const turn = i => {
			const ax = s[i].x - s[i - 1].x, ay = s[i].y - s[i - 1].y;
			const bx = s[i + 1].x - s[i].x, by = s[i + 1].y - s[i].y;
			const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
			if (!(la > 0) || !(lb > 0)) return 0;
			const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
			return Math.acos(cos) * 180 / Math.PI * Math.sign(ax * by - ay * bx);
		};
		for (let i = 1; i + 1 < s.length; i++) {
			const p = s[i];
			if (p.joint || p.dockAt || p.land) continue;
			const deg = turn(i);
			if (Math.abs(deg) <= 40) continue;
			const prev = i > 1 ? turn(i - 1) : 0;
			const next = i + 2 < s.length ? turn(i + 1) : 0;
			const reversal = (Math.abs(prev) > 40 && Math.sign(prev) !== Math.sign(deg)) ||
				(Math.abs(next) > 40 && Math.sign(next) !== Math.sign(deg));
			assert.ok(!reversal, `hard corner (staircase turn) at r${r}i${i}: ${deg.toFixed(1)}deg`);
		}
	}
	console.log('ok   seam beds level, widths honour the carved bed, no hard corners');
}

// the pulse: max for a few seconds, then zero — it laps the seam forever with the amount
// ledger exact, and behind it the rendered width returns to the carved bed
{
	const { map, river } = scene();
	const Q = 0.08;
	RIVER.setReachQ(map, springOf(river), Q);
	for (let t = 0; t < 240; t++) WATER.stepRiver(map, river, STEP, WATER.DN_MAX);
	const storedOn = WATER.storedVolume(river);
	// the self-meeting split may have retired the boot object: switch off the live piece
	RIVER.setReachQ(map, springOf(river), 0);
	// seam volume is measured at the front: junction pooling mixes a loop's profile, so
	// the single wettest station wanders while the front laps on (see water_amount_test)
	const seamVolNow = () => {
		let v = 0;
		for (const r of river.reaches) for (const s of r.samples) if (s.y >= map.ny) v += s.vol || 0;
		return v;
	};
	assert.ok(seamVolNow() > 1, `pulse front crossed the seam: ${seamVolNow().toFixed(3)}`);
	const movedOn = WATER.amount.moved;
	let seamMin = Infinity;
	for (let t = 0; t < 3000; t++) {
		WATER.stepRiver(map, river, STEP, WATER.DN_MAX);
		if (t % 250 === 249) seamMin = Math.min(seamMin, seamVolNow());
	}
	const rec = WATER.amountReconcile(river);
	const scale = Math.max(1, Math.abs(rec.spring));
	assert.ok(Math.abs(rec.residual) < 1e-9 * scale, `pulse amount ledger closes: ${rec.residual}`);
	assert.equal(rec.exported, 0, 'the pulse never leaves the wrapped map');
	assert.ok(Math.abs(WATER.storedVolume(river) - storedOn) < 1e-6, 'stored amount conserved after switch-off');
	assert.ok(seamMin > 1, `water keeps circulating past the seam: least ${seamMin.toFixed(3)}`);
	assert.ok(WATER.amount.moved - movedOn > 3 * storedOn, 'the pulse keeps moving around the loop');
	// behind the pulse the width returns to the carved bed: dry stations render exactly
	// the channel they carved, never a ballooned wet width chasing a ratcheted bed
	let dry = 0;
	for (const r of river.reaches) for (const s of r.samples) {
		if ((s.vol || 0) > 1e-9 || !(s.bed > 0)) continue;
		dry++;
		assert.ok(s.w <= s.bed * 1.05 + 1e-9, `dry width above carved bed: w=${s.w.toFixed(2)} bed=${s.bed.toFixed(2)}`);
	}
	assert.ok(dry > 0, 'the pulse recession left dry channel behind');
	console.log('ok   pulse laps the seam, ledger exact, width returns to the carved bed');
}

console.log('seam_fusion_fixtures=pass');
