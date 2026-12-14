// owns: the single source-to-sink centerline and its migration rules
// edit for: curve sampling, meander growth and tight-angle behavior
const curve = {
	points: [],
	count: 164,
	step: 0,
	rule: 'elastic',
	reset() {
		this.points.length = 0;
		for (let i = 0; i < this.count; i++) {
			const y = i / (this.count - 1);
			const p = { x: 0.5, y, vx: 0, nextVx: 0, smoothVx: 0, width: 0.0105, speed: 0.5, turn: 0 };
			p.x += Math.sin(y * 14.8 + 0.3) * 0.05 + Math.sin(y * 29.2) * 0.009;
			this.points.push(p);
		}
		this.points[0].x = 0.5;
		this.points[this.count - 1].x = 0.5;
		this.step = 0;
	},
	gain(turn) {
		const degrees = Math.min(180, Math.abs(turn) * 57.29578);
		if (this.rule === 'sin') {
			if (degrees <= 60) return Math.sin(degrees / 60 * Math.PI * 0.5);
			if (degrees >= 100) return 0;
			return Math.cos((degrees - 60) / 40 * Math.PI * 0.5);
		}
		if (this.rule === 'damp') return Math.exp(-3.5 * (degrees / 100) * (degrees / 100));
		return Math.pow(Math.max(0, 1 - degrees / 100), 2);
	},
	turnAt(index) {
		const radius = 11;
		const a = this.points[Math.max(0, index - radius)];
		const b = this.points[Math.min(this.count - 1, index + radius)];
		const p = this.points[index];
		const dx0 = p.x - a.x, dy0 = p.y - a.y;
		const dx1 = b.x - p.x, dy1 = b.y - p.y;
		const angle0 = Math.atan2(dy0, dx0), angle1 = Math.atan2(dy1, dx1);
		let delta = angle1 - angle0;
		if (delta > Math.PI) delta -= Math.PI * 2;
		if (delta < -Math.PI) delta += Math.PI * 2;
		return Math.abs(delta);
	},
	update(terrain, discharge) {
		const pts = this.points;
		const count = this.count;
		for (let i = 1; i < count - 1; i++) pts[i].turn = this.turnAt(i);
		const phase = this.step * 0.0025;
		const amplitude = 0.05 + 0.025 * Math.min(1, this.step / 300);
		for (let i = 1; i < count - 1; i++) {
			const p = pts[i];
			const g = terrain.gradient(p.x, p.y);
			const target = 0.5 + Math.sin(p.y * 14.8 + 0.3 + phase) * amplitude + Math.sin(p.y * 29.2 - phase * 0.65) * 0.009;
			const drive = (target - p.x) * 0.02 - g[0] * 0.000025;
			const gain = this.gain(p.turn);
			p.nextVx = Math.max(-0.001, Math.min(0.001, p.vx * 0.84 + drive * gain));
			const slope = Math.max(0.08, -g[1]);
			p.speed = Math.max(0.15, Math.min(1.35, Math.sqrt(slope * 1.8)));
			const bendLoad = Math.min(1, p.turn / 1.75);
			p.width = 0.007 + 0.004 * discharge + 0.004 * Math.min(1, p.speed) + bendLoad * 0.002;
		}
		for (let i = 1; i < count - 1; i++) {
			pts[i].smoothVx = pts[i - 1].nextVx * 0.2 + pts[i].nextVx * 0.6 + pts[i + 1].nextVx * 0.2;
		}
		for (let i = 1; i < count - 1; i++) {
			const p = pts[i];
			p.vx = p.smoothVx;
			p.x = Math.max(0.045, Math.min(0.955, p.x + p.vx));
		}
		pts[0].x = 0.5;
		pts[count - 1].x = 0.5;
		pts[0].vx = pts[count - 1].vx = 0;
		pts[0].nextVx = pts[count - 1].nextVx = 0;
		this.step++;
		if (this.rule === 'damp' && this.step % 20 === 0) this.cutTightBend();
	},
	cutTightBend() {
		let peak = -1, maxTurn = 2.55;
		for (let i = 18; i < this.count - 18; i++) {
			if (this.points[i].turn > maxTurn) {
				maxTurn = this.points[i].turn;
				peak = i;
			}
		}
		if (peak < 0) return;
		const a = this.points[peak - 14], b = this.points[peak + 14];
		if (Math.abs(a.x - b.x) > 0.11) return;
		for (let i = peak - 10; i <= peak + 10; i++) {
			const t = (i - (peak - 10)) / 20;
			const p = this.points[i];
			p.x = a.x * (1 - t) + b.x * t;
			p.vx = 0;
		}
	}
};
if (typeof module !== 'undefined') module.exports = curve;
