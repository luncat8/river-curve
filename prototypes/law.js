// owns: the cross-section bank law — width band, bend attack, saturation, turn damping
// edit for: rate constants, band widths, damping modes
//
// section() is the only source of bank rates. the centerline engine and the two-shore
// engine both consume it; neither owns the formulas.
// units: cells, and time in app ticks. outputs are cells per unit time.

var LAW = {
	p: {
		manningN: 0.03, slope: 0.02,
		qRef: 20, wRef: 10, geomExp: 0.3,
		eBand: 0.06, dBand: 0.06,   // width dead band around vEq, vEq units
		widthK: 0.08,               // width relaxation, cells per unit time
		migK: 0.10,                 // peak centerline migration, cells per unit time
		satR: 2.5,                  // attack peaks at bend radius satR*w, decays tighter
		turnMode: 1, turnMax: 120, turnFloor: 0.15,
		smoothK: 0.2,               // surface tension: stabilizes the grid-scale sawtooth
		supply: 0,                  // source sediment feed: 0 = clear water, 1 = graded equilibrium load
		capK: 0.9, capExp: 2,       // carrying capacity: concentration = capK*(1+capExp*(v/vEq-1))
		wMin: 2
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

	// total turn through the bend window, degrees -> migration gain.
	// mode 0 damp+cut: soft gain, floor keeps stalls from freezing the reach
	// mode 1 elastic: vanishes exactly at turnMax, so a bend cannot wind past it
	// mode 2 sin law: gentler approach, still reaches 0 at turnMax
	turnGain(deg) {
		const p = LAW.p;
		const u = deg / p.turnMax;
		if (u >= 1) return 0;
		if (p.turnMode === 1) return (1 - u) * (1 - u);
		if (p.turnMode === 2) return Math.sin((1 - u) * Math.PI / 2);
		return Math.max(p.turnFloor, 1 - u * u);
	},

	// bend attack: 1 at bend radius satR*w, less for flatter and tighter bends
	attack(kw) {
		const p = LAW.p;
		const a = Math.abs(kw) * p.satR;
		return 2 * a / (1 + a * a);
	},

	// max stable anti-diffusion coefficient; the migration term must stay under it
	smoothCap(ds) {
		return 0.2 * ds * ds;
	},

	// graded supply: sediment concentration a river picks up at the source equals what it can
	// carry near equilibrium, so the reach starts neither starved nor overloaded
	capacity(sNorm) {
		const p = LAW.p;
		const ex = sNorm > 1 ? sNorm - 1 : 0;
		return p.capK * (1 + p.capExp * ex);
	},

	// sNorm = v/vEq. kw = signed lagged curvature * width. avail = suspended thickness, cells.
	section(sNorm, kw, avail) {
		const p = LAW.p;
		const o = LAW.out;
		const m = p.migK * sNorm * LAW.attack(kw);
		const err = sNorm - 1;
		let wd = 0;
		if (err > p.eBand) wd = p.widthK * (err - p.eBand);
		else if (err < -p.dBand) wd = p.widthK * (err + p.dBand);
		const up = wd > 0 ? wd : 0;
		const down = wd < 0 ? -wd : 0;
		let dOut = down;
		let dIn = m + down;
		const cap = avail / (up + dOut + dIn);
		if (cap < 1) {
			dOut *= cap;
			dIn *= cap;
		}
		o.eOut = m + up;
		o.eIn = up;
		o.dOut = dOut;
		o.dIn = dIn;
		return o;
	}
};

if (typeof module !== 'undefined') module.exports = LAW;
