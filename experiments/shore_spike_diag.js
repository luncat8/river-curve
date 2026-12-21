// owns: hairpin/duplicate station generator diagnosis — which op creates them
// edit for: scene, step budget, detection threshold
const { buildScene } = require('./shore_profile.js');
const SHORE = require('../shores.js');

const scene = process.argv[2] || 'rings';
const STEPS = Number(process.argv[3] || 600);
const { map, river } = buildScene(scene);
SHORE.seed(river, 0);

const THRESH = 0.1;
function dups() {
	const list = SHORE.current ? SHORE.current.reaches : [];
	const found = [];
	for (let r = 0; r < list.length; r++) {
		const b = list[r];
		if (!b.idL || b.n < 3) continue;
		for (const side of [0, 1]) {
			const xs = side === 0 ? b.leftX : b.rightX;
			const ys = side === 0 ? b.leftY : b.rightY;
			for (let i = 0; i < b.n; i++) {
				for (let j = i + 2; j < b.n; j++) {
					if (b.seam && i === 0 && j === b.n - 1) continue;
					const d = Math.hypot(xs[i] - xs[j], ys[i] - ys[j]);
					if (d < THRESH) found.push({ r, side, i, j, d, x: xs[i], y: ys[i] });
				}
			}
		}
	}
	return found;
}

let stepNo = 0;
let known = new Set();
const key = (f) => f.r + '.' + f.side + '.' + f.i + '.' + f.j;
let catching = false;
// bank-only hairpin: a turn the section line never takes, so reversed() misses it
function flaps() {
	const list = SHORE.current ? SHORE.current.reaches : [];
	const found = [];
	for (let r = 0; r < list.length; r++) {
		const b = list[r];
		if (!b.idL || b.n < 3) continue;
		for (const side of [0, 1]) {
			const xs = side === 0 ? b.leftX : b.rightX;
			const ys = side === 0 ? b.leftY : b.rightY;
			for (let k = 1; k + 1 < b.n; k++) {
				const ax = xs[k] - xs[k - 1];
				const ay = ys[k] - ys[k - 1];
				const bx = xs[k + 1] - xs[k];
				const by = ys[k + 1] - ys[k];
				const la = Math.hypot(ax, ay);
				const lb = Math.hypot(bx, by);
				if (la < 1e-9 || lb < 1e-9) continue;
				const cos = (ax * bx + ay * by) / (la * lb);
				if (cos > 0) continue;
				found.push({ r, side, i: k, j: k, d: Math.acos(Math.max(-1, Math.min(1, cos))), x: xs[k], y: ys[k] });
			}
		}
	}
	return found;
}
const report = (op, args) => {
	if (catching) return;
	const now = dups().concat(flaps());
	const fresh = now.filter(f => !known.has(key(f)));
	if (!fresh.length) return;
	catching = true;
	for (const f of fresh) known.add(key(f));
	const list = SHORE.current.reaches;
	const b = list[fresh[0].r];
	const side = fresh[0].side;
	const xs = side === 0 ? b.leftX : b.rightX;
	const ys = side === 0 ? b.leftY : b.rightY;
	const at = Math.max(0, fresh[0].i - 3);
	const pts = [];
	for (let k = at; k < Math.min(b.n, fresh[0].j + 4); k++) pts.push(k + ':(' + xs[k].toFixed(2) + ',' + ys[k].toFixed(2) + ')');
	console.log('step=' + stepNo + ' op=' + op + ' dup r' + fresh[0].r + '.s' + side +
		' ' + fresh[0].i + '-' + fresh[0].j + ' d=' + fresh[0].d.toFixed(4));
	console.log('  chain ' + pts.join(' '));
	console.log('  active=' + active.join('>'));
	catching = false;
};

// capture the chain around the weld before commit so the report can show what moved
const weldCtx = { before: null };
const ops = ['insertStation', 'spaceSplit', 'spaceFold', 'applyWeld', 'resolveCrossing',
	'resolveSelfCrossing', 'crossSection', 'crossSide', 'relandMouth', 'resolveMouth',
	'weld', 'weldPass', 'spacingPass', 'sweepPass', 'moveBanks', 'evolveBanks', 'commitSim'];
const origWeld = SHORE.weld;
SHORE.weld = function (reachIndex, side, station, tolerance) {
	const list = this.current ? this.current.reaches : [];
	const snap = list.map(b => b.idL ? {
		n: b.n,
		lx: Float64Array.from(b.leftX), ly: Float64Array.from(b.leftY),
		rx: Float64Array.from(b.rightX), ry: Float64Array.from(b.rightY),
	} : null);
	weldCtx.before = { reachIndex, side, station, snap };
	const r = origWeld.apply(this, arguments);
	if (!r || !r.applied) weldCtx.before = null;
	return r;
};
const origApply = SHORE.applyWeld;
SHORE.applyWeld = function (reachA, reachB, candA, candB, sideA, station, best, split) {
	const r = origApply.apply(this, arguments);
	if (weldCtx.before && process.env.WELDCTX) {
		const ctx = weldCtx.before;
		const list = this.current.reaches;
		const ra = list.indexOf(reachA);
		const rb = list.indexOf(reachB);
		const b = ctx.snap[ra];
		if (b && b.n <= reachA.n + 2) {
			const lo = Math.max(0, Math.min(ctx.station, best.j) - 3);
			const hi = Math.min(reachA.n, Math.max(ctx.station, best.j) + 6);
			const fmt = (xs, ys, n) => {
				const out = [];
				for (let k = lo; k < Math.min(n, hi); k++) out.push(k + ':(' + xs[k].toFixed(2) + ',' + ys[k].toFixed(2) + ')');
				return out.join(' ');
			};
			console.log('WELD step=' + stepNo + ' rA=' + ra + ' rB=' + rb +
				' side=' + sideA + ' station=' + ctx.station +
				' best.j=' + best.j + ' t=' + best.t.toFixed(3) + ' split=' + !!split +
				' hit=(' + best.x.toFixed(2) + ',' + best.y.toFixed(2) + ')');
			console.log('  A before ' + fmt(b.lx, b.ly, b.n));
			console.log('  A after  ' + fmt(reachA.leftX, reachA.leftY, reachA.n));
		}
	}
	return r;
};
const active = [];
for (const name of ops) {
	const orig = SHORE[name];
	if (typeof orig !== 'function') continue;
	SHORE[name] = function () {
		active.push(name);
		let r;
		try {
			r = orig.apply(this, arguments);
		} finally {
			active.pop();
		}
		report(name, arguments);
		return r;
	};
}

for (let i = 1; i <= STEPS; i++) {
	stepNo = i;
	SHORE.step(map, 0.25, {});
}
const list = SHORE.current.reaches;
let n = 0;
for (const b of list) n += b.n;
console.log('done steps=' + STEPS + ' n=' + n + ' dups=' + dups().length);
