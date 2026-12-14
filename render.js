// owns: aspect-preserving canvas drawing and terrain visualization
// edit for: terrain palette, channel layers and flow overlays
const render = {
	canvas: null,
	ctx: null,
	terrainCanvas: null,
	terrainCtx: null,
	image: null,
	frame: 0,
	resize() {
		const rect = this.canvas.getBoundingClientRect();
		const ratio = Math.min(2, window.devicePixelRatio || 1);
		const width = Math.max(1, Math.round(rect.width * ratio));
		const height = Math.max(1, Math.round(rect.height * ratio));
		if (this.canvas.width === width && this.canvas.height === height) return;
		this.canvas.width = width;
		this.canvas.height = height;
		this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
	},
	setup(canvas) {
		this.canvas = canvas;
		this.ctx = canvas.getContext('2d');
		this.terrainCanvas = document.createElement('canvas');
		this.terrainCanvas.width = map.width;
		this.terrainCanvas.height = map.height;
		this.terrainCtx = this.terrainCanvas.getContext('2d');
		this.image = this.terrainCtx.createImageData(map.width, map.height);
		this.resize();
		window.addEventListener('resize', () => this.resize());
	},
	drawTerrain() {
		const data = this.image.data;
		for (let y = 0; y < map.height; y++) {
			for (let x = 0; x < map.width; x++) {
				const i = y * map.width + x;
				const h = map.heights[i];
				const t = Math.max(0, Math.min(1, h * 0.78 + 0.12));
				const contour = Math.abs((h * 11) % 1 - 0.5) < 0.035;
				const shade = (map.heights[i - map.width] || h) - (map.heights[i + map.width] || h);
				const light = Math.max(0.78, Math.min(1.15, 0.95 + shade * 1.8));
				const r = (18 + t * 64) * light - (contour ? 9 : 0);
				const g = (36 + t * 78) * light - (contour ? 10 : 0);
				const b = (37 + t * 43) * light - (contour ? 8 : 0);
				const o = i * 4;
				data[o] = r;
				data[o + 1] = g;
				data[o + 2] = b;
				data[o + 3] = 255;
			}
		}
		this.terrainCtx.putImageData(this.image, 0, 0);
	},
	drawChannel(width, height) {
		const pts = curve.points;
		const ctx = this.ctx;
		ctx.beginPath();
		for (let i = 0; i < curve.count; i++) {
			const p = pts[i], before = pts[Math.max(0, i - 1)], after = pts[Math.min(curve.count - 1, i + 1)];
			const dx = after.x - before.x, dy = after.y - before.y;
			const length = Math.hypot(dx, dy) || 1;
			const nx = -dy / length, ny = dx / length;
			const radius = p.width * width * (0.54 + p.speed * 0.12);
			const x = p.x * width + nx * radius, y = p.y * height + ny * radius;
			if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
		}
		for (let i = curve.count - 1; i >= 0; i--) {
			const p = pts[i], before = pts[Math.max(0, i - 1)], after = pts[Math.min(curve.count - 1, i + 1)];
			const dx = after.x - before.x, dy = after.y - before.y;
			const length = Math.hypot(dx, dy) || 1;
			const radius = p.width * width * (0.54 + p.speed * 0.12);
			ctx.lineTo(p.x * width + dy / length * radius, p.y * height - dx / length * radius);
		}
		ctx.closePath();
		ctx.fillStyle = 'rgba(22, 111, 128, .84)';
		ctx.fill();
		ctx.beginPath();
		for (let i = 0; i < curve.count; i++) {
			const p = pts[i];
			if (!i) ctx.moveTo(p.x * width, p.y * height); else ctx.lineTo(p.x * width, p.y * height);
		}
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.strokeStyle = 'rgba(101, 208, 211, .42)';
		ctx.lineWidth = 1.15;
		ctx.stroke();
		const marker = pts[Math.floor((this.frame * 18) % (curve.count - 16)) + 8];
		ctx.beginPath();
		ctx.arc(marker.x * width, marker.y * height, 2.2, 0, Math.PI * 2);
		ctx.fillStyle = 'rgba(201, 244, 229, .9)';
		ctx.fill();
	},
	draw(now) {
		this.resize();
		this.frame = now / 1000;
		this.drawTerrain();
		const rect = this.canvas.getBoundingClientRect();
		const width = rect.width, height = rect.height;
		this.ctx.clearRect(0, 0, width, height);
		this.ctx.drawImage(this.terrainCanvas, 0, 0, width, height);
		this.drawChannel(width, height);
		this.ctx.beginPath();
		this.ctx.arc(curve.points[0].x * width, 16, 5, 0, Math.PI * 2);
		this.ctx.fillStyle = '#d8efbb';
		this.ctx.fill();
		this.ctx.beginPath();
		this.ctx.arc(curve.points[curve.count - 1].x * width, height - 15, 5, 0, Math.PI * 2);
		this.ctx.fillStyle = '#d8efbb';
		this.ctx.fill();
	}
};
if (typeof module !== 'undefined') module.exports = render;
