// owns: fixed-step flow progression, source input and terrain response
// edit for: discharge, migration cadence and erosion rates
const water = {
	running: true,
	accumulator: 0,
	lastTime: 0,
	sourceFlow: 1,
	erosion: 0.000035,
	ticks: 0,
	reset() {
		map.reset();
		curve.reset();
		this.accumulator = 0;
		this.lastTime = 0;
		this.ticks = 0;
	},
	advance(now) {
		if (!this.lastTime) this.lastTime = now;
		const elapsed = Math.min(0.08, (now - this.lastTime) / 1000);
		this.lastTime = now;
		if (!this.running) return;
		this.accumulator += elapsed;
		let count = 0;
		while (this.accumulator >= 1 / 30 && count < 3) {
			this.tick();
			this.accumulator -= 1 / 30;
			count++;
		}
	},
	tick() {
		curve.update(map, this.sourceFlow);
		map.erode(curve.points, curve.count, this.erosion * this.sourceFlow);
		this.ticks++;
	}
};
if (typeof module !== 'undefined') module.exports = water;
