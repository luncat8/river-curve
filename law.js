// owns: law constants, rate formulas, parameter defaults and turn gain rules
// edit for: rate formulas, thresholds, turn damping, capacity
const LAW = {
	DEG: Math.PI / 180,
	DEPTH: 1,
	SIN_MAX: 1.25,
	RATE: 50,
	DEPOSIT_COEF: 0.08,
	defaults() {
		return {
			roughness: 0.035,
			tilt: 2,
			noiseAmp: 0.1,
			Q: 12,
			speed: 1,
			thrErode: 0,
			thrDeposit: 0,
			capacityA: 0.5,
			capacityK: 1,
			migration: 0.2,
			bendRunWidths: 10,
			elasticLimit: 100,
			tightenRule: 'elastic',
			sedimentFeed: 'clear',
			erosionShore: true,
			erosionBed: false,
			view: 'speed',
			mode: 'centerline',
			seed: 20261214,
			paused: false,
		};
	},
	speed(Q, w, d) {
		if (!(Q > 0) || !(w > 0) || !(d > 0)) return 0;
		return Q / (w * d);
	},
	wRef(Q, n, d, S) {
		if (!(Q > 0) || !(n > 0) || !(d > 0) || !(S > 0)) return 0;
		return Q * n / (Math.pow(d, 5 / 3) * Math.sqrt(S));
	},
	slope(drop, L) {
		return drop > 0 && L > 0 ? drop / L : 0;
	},
	conductance(w, d, S, L) {
		if (!(w > 0) || !(d > 0) || !(S > 0) || !(L > 0)) return 0;
		return w * d * Math.sqrt(S) / Math.max(L, w);
	},
	outletWeight(w, d, drop, L) {
		if (!(drop > 0) || !(L > 0)) return 0;
		return LAW.conductance(w, d, drop / L, L) * drop;
	},
	erodeRate(kappa, v, gain) {
		return Math.abs(kappa) * v * gain;
	},
	depositPotential(v) {
		return v > 0 ? 1 / v : 0;
	},
	capacity(a, v, vErode, k) {
		const ex = v - vErode;
		return ex > 0 && a > 0 && k > 0 ? a * Math.pow(ex, k) : 0;
	},
	// turnAbs in radians; result is 1 for straight, non-increasing to exactly 0 at/past limitRad
	turnGain(turnAbs, rule, limitRad, peakRad) {
		if (!(limitRad > 0)) return 1;
		if (rule === 'sin') {
			if (turnAbs <= 0) return 1;
			if (turnAbs >= limitRad) return 0;
			const peak = peakRad > 0 && peakRad < limitRad ? peakRad : limitRad * 0.6;
			const top = LAW.SIN_MAX;
			if (turnAbs <= peak) return 1 + (top - 1) * Math.sin(0.5 * Math.PI * turnAbs / peak);
			return top * Math.cos(0.5 * Math.PI * (turnAbs - peak) / (limitRad - peak));
		}
		if (rule === 'dampcut') return turnAbs >= limitRad && turnAbs > 0 ? 0 : 1;
		const u = Math.min(Math.max(turnAbs, 0) / limitRad, 1);
		const t = 1 - u;
		return t * t;
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = LAW;
