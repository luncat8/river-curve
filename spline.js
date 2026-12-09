// owns: Catmull-Rom resampling, Frenet frames, causal curvature lag, bend turn, spatial hash.
// edit for: sampling density, curvature filtering, segment hashing.

const spline = {
	MAX_PTS: 512,
	DS: 1.5,
	MAX_HASH_ENTRIES: 2048,
	head: new Int32Array(128 * 256),
	next: new Int32Array(2048),
	segment: new Int32Array(2048),
	hashCount: 0,
	resample,
	evaluate,
	clearHash,
	buildHash,
};

const arcLength = new Float64Array(spline.MAX_PTS);

function resample(x, y, w, load, n, outX, outY, outW, outLoad) {
	if (n < 2) return n;
	arcLength[0] = 0;
	for (let i = 1; i < n; i++) {
		const dx = x[i] - x[i - 1];
		const dy = y[i] - y[i - 1];
		arcLength[i] = arcLength[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	const total = arcLength[n - 1];
	if (total < 1e-6) {
		for (let i = 0; i < 4; i++) {
			outX[i] = x[0];
			outY[i] = y[0];
			outW[i] = w[0];
			outLoad[i] = load[0];
		}
		return 4;
	}
	const count = Math.max(4, Math.min(spline.MAX_PTS, Math.round(total / spline.DS) + 1));
	const step = total / (count - 1);
	outX[0] = x[0];
	outY[0] = y[0];
	outW[0] = w[0];
	outLoad[0] = load[0];
	let seg = 1;
	for (let i = 1; i < count - 1; i++) {
		const target = i * step;
		while (seg < n - 2 && arcLength[seg + 1] < target) seg++;
		const span = arcLength[seg + 1] - arcLength[seg];
		const t = span > 1e-9 ? (target - arcLength[seg]) / span : 0;
		const p0 = Math.max(0, seg - 1);
		const p1 = seg;
		const p2 = seg + 1;
		const p3 = Math.min(n - 1, seg + 2);
		const d01 = Math.sqrt(Math.max(1e-9, pointDistance(x, y, p0, p1)));
		const d12 = Math.sqrt(Math.max(1e-9, pointDistance(x, y, p1, p2)));
		const d23 = Math.sqrt(Math.max(1e-9, pointDistance(x, y, p2, p3)));
		outX[i] = catmullRom(x, p0, p1, p2, p3, t, d01, d12, d23);
		outY[i] = catmullRom(y, p0, p1, p2, p3, t, d01, d12, d23);
		outW[i] = w[p1] + (w[p2] - w[p1]) * t;
		outLoad[i] = load[p1] + (load[p2] - load[p1]) * t;
	}
	outX[count - 1] = x[n - 1];
	outY[count - 1] = y[n - 1];
	outW[count - 1] = w[n - 1];
	outLoad[count - 1] = load[n - 1];
	return count;
}

function catmullRom(values, p0, p1, p2, p3, t, d01, d12, d23) {
	const t1 = d01;
	const t2 = t1 + d12;
	const t3 = t2 + d23;
	const interval = t2 - t1;
	const m1 = (values[p2] - values[p0]) / t2;
	const m2 = (values[p3] - values[p1]) / (t3 - t1);
	const t2v = t * t;
	const t3v = t2v * t;
	return (2 * t3v - 3 * t2v + 1) * values[p1] +
		(t3v - 2 * t2v + t) * interval * m1 +
		(-2 * t3v + 3 * t2v) * values[p2] +
		(t3v - t2v) * interval * m2;
}

function pointDistance(x, y, a, b) {
	const dx = x[a] - x[b];
	const dy = y[a] - y[b];
	return dx * dx + dy * dy;
}

function evaluate(x, y, w, n, tx, ty, nx, ny, kappaRaw, kappaLag, theta) {
	// A 2ds frame keeps endpoint migration from rotating the shore normal into a bow tie.
	for (let i = 0; i < n; i++) {
		const before = Math.max(0, i - 2);
		const after = Math.min(n - 1, i + 2);
		const dx = x[after] - x[before];
		const dy = y[after] - y[before];
		const length = Math.sqrt(dx * dx + dy * dy);
		if (length > 1e-9) {
			tx[i] = dx / length;
			ty[i] = dy / length;
		} else {
			tx[i] = 0;
			ty[i] = 1;
		}
		nx[i] = -ty[i];
		ny[i] = tx[i];
	}
	for (let i = 0; i < n; i++) {
		const before = Math.max(0, i - 2);
		const after = Math.min(n - 1, i + 2);
		const dx = x[after] - x[before];
		const dy = y[after] - y[before];
		const length = Math.sqrt(dx * dx + dy * dy);
		if (length < 1e-9) {
			kappaRaw[i] = 0;
			continue;
		}
		const dtx = (tx[after] - tx[before]) / length;
		const dty = (ty[after] - ty[before]) / length;
		kappaRaw[i] = ty[i] * dtx - tx[i] * dty;
	}
	kappaLag[0] = kappaRaw[0];
	for (let i = 1; i < n; i++) {
		const alpha = spline.DS / (2.5 * Math.max(0.5, w[i]) + spline.DS);
		kappaLag[i] = kappaLag[i - 1] + alpha * (kappaRaw[i] - kappaLag[i - 1]);
	}
	measureBends(kappaRaw, kappaLag, theta, n);
}

function measureBends(kappaRaw, kappaLag, theta, n) {
	let start = 0;
	let sign = 0;
	let turn = 0;
	for (let i = 0; i < n; i++) {
		const value = kappaLag[i];
		const nextSign = Math.abs(value) < 1e-3 ? 0 : value > 0 ? 1 : -1;
		if (nextSign !== 0 && sign !== 0 && nextSign !== sign) {
			assignBend(theta, start, i - 1, turn);
			start = i;
			turn = 0;
		}
		turn += Math.abs(kappaRaw[i]) * spline.DS;
		if (nextSign !== 0) sign = nextSign;
	}
	assignBend(theta, start, n - 1, turn);
}

function assignBend(theta, start, end, turn) {
	for (let i = start; i <= end; i++) theta[i] = turn;
}

function clearHash() {
	spline.head.fill(-1);
	spline.hashCount = 0;
}

function buildHash(x, y, n) {
	clearHash();
	for (let seg = 0; seg < n - 1; seg++) {
		const x0 = x[seg];
		const y0 = y[seg];
		const dx = x[seg + 1] - x0;
		const dy = y[seg + 1] - y0;
		const steps = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy) * 2));
		let lastCell = -1;
		for (let j = 0; j <= steps; j++) {
			const t = j / steps;
			const px = Math.max(0, Math.min(127, Math.floor(x0 + dx * t)));
			const py = Math.max(0, Math.min(255, Math.floor(y0 + dy * t)));
			const cell = py * 128 + px;
			if (cell === lastCell) continue;
			lastCell = cell;
			if (spline.hashCount >= spline.MAX_HASH_ENTRIES) return;
			const entry = spline.hashCount++;
			spline.next[entry] = spline.head[cell];
			spline.segment[entry] = seg;
			spline.head[cell] = entry;
		}
	}
}

if (typeof module !== 'undefined') module.exports = spline;
