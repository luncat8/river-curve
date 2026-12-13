// owns: the cross-section bank law — speed-scaled erosion, sediment-limited deposition, turn damping
// edit for: hydraulic reference values, bank rates, deposition, damping
//
// section() is the only source of bank rates. the centerline engine and the two-shore engine
// consume it; neither owns the formulas. rates are cells per unit time.

var LAW = {
	p: {
		manningN: 0.03, slope: 0.02,
		qRef: 20, wRef: 10, geomExp: 0.3,
		migK: 0.10,
		turnMode: 1, turnMax: 120, turnFloor: 0.15,
		smoothK: 0.2,
		supply: 0,
		capK: 0.9, capExp: 2
	},
	depthRef: 0.598,

	out: { eOut: 0, eIn: 0, dOut: 0, dIn: 0 },

	wrap(a) {
		while (a > Math.PI) a -= 2 * Math.PI;
		while (a < -Math.PI) a += 2 * Math.PI;
		return a;
	},

	depth(q) {
		const p = LAW.p;
		return LAW.depthRef * Math.pow(q / p.qRef, p.geomExp);
	},

	wEq(q, slope) {
		const p = LAW.p;
		return q * p.manningN / (Math.pow(LAW.depth(q), 5 / 3) * Math.sqrt(slope));
	},

	vEq(q, slope) {
		return q / (LAW.wEq(q, slope) * LAW.depth(q));
	},

	speed(q, w) {
		return q / (w * LAW.depth(q));
	},

	speedNorm(q, w) {
		const p = LAW.p;
		return LAW.speed(q, w) / LAW.vEq(p.qRef, p.slope);
	},

	// elastic mode reaches zero at turnMax; it is bend resistance, not a width bound.
	turnGain(deg) {
		const p = LAW.p;
		const u = deg / p.turnMax;
		if (u >= 1) return 0;
		if (p.turnMode === 1) return (1 - u) * (1 - u);
		if (p.turnMode === 2) return Math.sin((1 - u) * Math.PI / 2);
		return Math.max(p.turnFloor, 1 - u * u);
	},

	smoothCap(ds) {
		return 0.2 * ds * ds;
	},

	capacity(sNorm) {
		const p = LAW.p;
		const ex = sNorm > 1 ? sNorm - 1 : 0;
		return p.capK * (1 + p.capExp * ex);
	},

	// speedNorm is actual speed relative to the reference speed; kappa is signed 1/cell.
	// availRate is the suspended load available for deposition, in cells per unit time.
	section(speedNorm, kappa, availRate) {
		const p = LAW.p;
		const o = LAW.out;
		const bend = Math.abs(kappa) * p.wRef;
		const erode = p.migK * speedNorm * bend;
		const depositPotential = p.supply > 0 ? p.supply * p.migK * bend / speedNorm : 0;
		o.eOut = erode;
		o.eIn = 0;
		o.dOut = 0;
		o.dIn = Math.min(depositPotential, availRate);
		return o;
	}
};

if (typeof module !== 'undefined') module.exports = LAW;
