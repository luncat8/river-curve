// owns: seeded terrain samples, live gradient sampling, and map-to-law resistance
// edit for: terrain dimensions, noise field, sample-time tilt, and terrain palette

var MAP = {
	width: 128,
	height: 256,
	seed: 1729,
	noise: 0.08,
	tilt: 0.025,
	values: new Float64Array(128 * 256),
	canvas: null,
	context: null,

	reset(seed = MAP.seed) {
		MAP.seed = seed >>> 0;
		let state = MAP.seed || 1;
		for (let y = 0; y < MAP.height; y += 16) {
			for (let x = 0; x < MAP.width; x += 16) {
				state = (1664525 * state + 1013904223) >>> 0;
				MAP.values[y * MAP.width + x] = state / 4294967296;
			}
		}
		MAP.paint();
	},

	setNoise(value) {
		MAP.noise = value;
		MAP.paint();
	},

	noiseAt(x, y) {
		const px = Math.max(0, Math.min(MAP.width - 1, x)) / 16;
		const py = Math.max(0, Math.min(MAP.height - 1, y)) / 16;
		const x0 = Math.floor(px), y0 = Math.floor(py);
		const x1 = Math.min(7, x0 + 1), y1 = Math.min(15, y0 + 1);
		const tx = px - x0, ty = py - y0;
		const a = MAP.values[y0 * MAP.width + x0 * 16];
		const b = MAP.values[y0 * MAP.width + x1 * 16];
		const c = MAP.values[y1 * MAP.width + x0 * 16];
		const d = MAP.values[y1 * MAP.width + x1 * 16];
		return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
	},

	sample(x, y) {
		return MAP.noiseAt(x, y) * MAP.noise + MAP.tilt * x / MAP.width;
	},

	resist(x, y) {
		const h = MAP.sample(x, y);
		const hx = MAP.sample(x + 1, y) - h;
		const hy = MAP.sample(x, y + 1) - h;
		return Math.max(0.2, Math.min(1, 0.82 + 3 * Math.hypot(hx, hy)));
	},

	paint() {
		if (!MAP.canvas) {
			if (typeof document === 'undefined') return;
			MAP.canvas = document.createElement('canvas');
			MAP.canvas.width = MAP.width;
			MAP.canvas.height = MAP.height;
			MAP.context = MAP.canvas.getContext('2d');
		}
		const image = MAP.context.createImageData(MAP.width, MAP.height);
		for (let y = 0; y < MAP.height; y++) {
			for (let x = 0; x < MAP.width; x++) {
				const h = MAP.noiseAt(x, y) * MAP.noise;
				const shade = Math.max(0, Math.min(1, 0.42 + h * 1.8));
				const j = (y * MAP.width + x) * 4;
				image.data[j] = 29 + shade * 28;
				image.data[j + 1] = 66 + shade * 54;
				image.data[j + 2] = 63 + shade * 27;
				image.data[j + 3] = 255;
			}
		}
		MAP.context.putImageData(image, 0, 0);
	}
};

if (typeof module !== 'undefined') module.exports = MAP;
