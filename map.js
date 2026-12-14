// owns: deterministic heightmap generation, sampling and channel erosion
// edit for: terrain resolution, slope field and shore-cut profile
const map = {
	width: 192,
	height: 320,
	heights: null,
	initial: null,
	gradientOut: [0, 0],
	reset() {
		this.heights = new Float32Array(this.width * this.height);
		for (let y = 0; y < this.height; y++) {
			for (let x = 0; x < this.width; x++) {
				const i = y * this.width + x;
				const broad = Math.sin(x * 0.052 + y * 0.012) * 0.045 + Math.cos(y * 0.031 - x * 0.018) * 0.035;
				const detail = Math.sin(x * 0.17 + y * 0.09) * 0.013 + Math.cos(y * 0.13 - x * 0.11) * 0.010;
				const hills = Math.max(0, 0.07 - Math.hypot(x - 52, y - 104) * 0.0007) + Math.max(0, 0.06 - Math.hypot(x - 145, y - 220) * 0.00065);
				const h = 1 - y / (this.height - 1) + broad + detail + hills;
				this.heights[i] = h;
			}
		}
	},
	index(x, y) {
		const ix = Math.max(0, Math.min(this.width - 1, Math.round(x * (this.width - 1))));
		const iy = Math.max(0, Math.min(this.height - 1, Math.round(y * (this.height - 1))));
		return iy * this.width + ix;
	},
	sample(x, y) {
		const fx = Math.max(0, Math.min(this.width - 1, x * (this.width - 1)));
		const fy = Math.max(0, Math.min(this.height - 1, y * (this.height - 1)));
		const x0 = Math.floor(fx), y0 = Math.floor(fy);
		const x1 = Math.min(this.width - 1, x0 + 1), y1 = Math.min(this.height - 1, y0 + 1);
		const tx = fx - x0, ty = fy - y0, a = y0 * this.width + x0;
		const h0 = this.heights[a] * (1 - tx) + this.heights[a + x1 - x0] * tx;
		const b = y1 * this.width + x0;
		const h1 = this.heights[b] * (1 - tx) + this.heights[b + x1 - x0] * tx;
		return h0 * (1 - ty) + h1 * ty;
	},
	gradient(x, y) {
		const dx = 1 / (this.width - 1), dy = 1 / (this.height - 1);
		this.gradientOut[0] = (this.sample(x + dx, y) - this.sample(x - dx, y)) / (2 * dx);
		this.gradientOut[1] = (this.sample(x, y + dy) - this.sample(x, y - dy)) / (2 * dy);
		return this.gradientOut;
	},
	erode(points, count, amount) {
		const cellX = 1 / (this.width - 1), cellY = 1 / (this.height - 1);
		for (let i = 0; i < count; i++) {
			const p = points[i];
			const radius = p.width * 1.9;
			const gx = Math.max(1, Math.ceil(radius / cellX));
			const gy = Math.max(1, Math.ceil(radius / cellY));
			const cx = Math.round(p.x / cellX), cy = Math.round(p.y / cellY);
			for (let oy = -gy; oy <= gy; oy++) {
				const y = cy + oy;
				if (y < 1 || y >= this.height - 1) continue;
				for (let ox = -gx; ox <= gx; ox++) {
					const x = cx + ox;
					if (x < 1 || x >= this.width - 1) continue;
					const dx = ox * cellX, dy = oy * cellY;
					const d = Math.hypot(dx, dy);
					if (d > radius) continue;
					const bank = Math.max(0, 1 - Math.abs(d - p.width * 0.62) / Math.max(cellX * 2.5, p.width * 0.85));
					const channel = Math.max(0, 1 - d / Math.max(p.width * 0.72, cellX));
					const cut = amount * (0.52 * bank + 0.16 * channel) * (0.35 + p.speed * 0.65);
					const index = y * this.width + x;
					this.heights[index] = Math.max(-0.15, this.heights[index] - cut);
				}
			}
		}
	}
};
if (typeof module !== 'undefined') module.exports = map;
