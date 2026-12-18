// owns: explicit two-bank geometry seeded from a live reach
// edit for: bank sampling and initial correspondence

const SHORE = {
	current: null,

	loopX(bank, i) {
		return i < bank.n ? bank.leftX[i] : bank.rightX[2 * bank.n - 1 - i];
	},

	loopY(bank, i) {
		return i < bank.n ? bank.leftY[i] : bank.rightY[2 * bank.n - 1 - i];
	},

	crosses(bank) {
		const count = 2 * bank.n;
		for (let i = 0; i < count; i++) {
			const i1 = (i + 1) % count;
			const ax = this.loopX(bank, i);
			const ay = this.loopY(bank, i);
			const bx = this.loopX(bank, i1);
			const by = this.loopY(bank, i1);
			for (let j = i + 2; j < count; j++) {
				if (i === 0 && j === count - 1) continue;
				const j1 = (j + 1) % count;
				const cx = this.loopX(bank, j);
				const cy = this.loopY(bank, j);
				const dx = this.loopX(bank, j1);
				const dy = this.loopY(bank, j1);
				const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
				const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
				const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
				const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
				if (abC * abD < -1e-12 && cdA * cdB < -1e-12) return true;
			}
		}
		return false;
	},

	projectContact(px, py, ax, ay, bx, by, tolerance, out) {
		const dx = bx - ax;
		const dy = by - ay;
		const len2 = dx * dx + dy * dy;
		let t = len2 > 1e-12 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
		if (t < 0) t = 0;
		if (t > 1) t = 1;
		const ex = ax + dx * t;
		const ey = ay + dy * t;
		const rx = px - ex;
		const ry = py - ey;
		if (rx * rx + ry * ry > tolerance * tolerance) return false;
		const da = (px - ax) * (px - ax) + (py - ay) * (py - ay);
		const db = (px - bx) * (px - bx) + (py - by) * (py - by);
		if (da <= tolerance * tolerance && da <= db) t = 0;
		else if (db <= tolerance * tolerance) t = 1;
		out.t = t;
		out.x = ax + dx * t;
		out.y = ay + dy * t;
		out.endpoint = t === 0 || t === 1;
		return true;
	},

	commit(candidate) {
		if (!candidate || !candidate.reaches) return false;
		for (let i = 0; i < candidate.reaches.length; i++) {
			if (this.crosses(candidate.reaches[i])) return false;
		}
		this.current = candidate;
		return true;
	},

	resamplePair(leftX, leftY, rightX, rightY, spacing) {
		if (!(spacing > 0)) spacing = 2;
		const n = leftX.length;
		const arc = new Float64Array(n);
		for (let i = 1; i < n; i++) {
			const ax = (leftX[i - 1] + rightX[i - 1]) * 0.5;
			const ay = (leftY[i - 1] + rightY[i - 1]) * 0.5;
			const bx = (leftX[i] + rightX[i]) * 0.5;
			const by = (leftY[i] + rightY[i]) * 0.5;
			arc[i] = arc[i - 1] + Math.hypot(bx - ax, by - ay);
		}
		const length = arc[n - 1];
		if (!(length > 1e-12)) return { leftX, leftY, rightX, rightY, n };
		const count = Math.max(2, Math.round(length / spacing) + 1);
		if (count === n) return { leftX, leftY, rightX, rightY, n };
		const outLeftX = new Float64Array(count);
		const outLeftY = new Float64Array(count);
		const outRightX = new Float64Array(count);
		const outRightY = new Float64Array(count);
		let j = 0;
		for (let k = 0; k < count; k++) {
			const target = length * k / (count - 1);
			while (j < n - 2 && arc[j + 1] < target) j++;
			const span = arc[j + 1] - arc[j];
			const t = span > 0 ? (target - arc[j]) / span : 0;
			outLeftX[k] = leftX[j] + (leftX[j + 1] - leftX[j]) * t;
			outLeftY[k] = leftY[j] + (leftY[j + 1] - leftY[j]) * t;
			outRightX[k] = rightX[j] + (rightX[j + 1] - rightX[j]) * t;
			outRightY[k] = rightY[j] + (rightY[j + 1] - rightY[j]) * t;
		}
		return { leftX: outLeftX, leftY: outLeftY, rightX: outRightX, rightY: outRightY, n: count };
	},

	seed(river) {
		const source = river && river.reaches;
		if (!source || !source.length) {
			this.current = null;
			return null;
		}
		const reaches = [];
		const spacing = typeof RIVER !== 'undefined' ? RIVER.SAMPLE_SPACING : 2;
		for (let r = 0; r < source.length; r++) {
			const samples = source[r].samples;
			const n = samples.length;
			if (n < 2) continue;
			const leftX = new Float64Array(n);
			const leftY = new Float64Array(n);
			const rightX = new Float64Array(n);
			const rightY = new Float64Array(n);
			for (let i = 0; i < n; i++) {
				const s = samples[i];
				const half = Math.max(0, s.w) * 0.5;
				leftX[i] = s.x - s.nx * half;
				leftY[i] = s.y - s.ny * half;
				rightX[i] = s.x + s.nx * half;
				rightY[i] = s.y + s.ny * half;
			}
			const pair = this.resamplePair(leftX, leftY, rightX, rightY, spacing);
			pair.id = source[r].id;
			reaches.push(pair);
		}
		const candidate = { reaches };
		if (!this.commit(candidate)) return this.current;
		return this.current;
	},
};

if (typeof module !== 'undefined') module.exports = SHORE;
