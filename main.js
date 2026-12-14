// owns: boot and wiring only — root refs, river/render/ui objects, frame loop
// edit for: load order, boot, hook wiring
const $ = id => document.getElementById(id);

const MAIN = {
	fixedDt: 1 / 60,
	maxSubsteps: 8,
	boot() {
		const river = RIVER.create(LAW.defaults().seed);
		river.P = LAW.defaults();
		RIVER.reset(river);
		const render = RENDER.create($('canv'), $('stage'), river);
		const ctx = {
			river: river,
			render: render,
			ui: null,
			lastTime: 0,
			accum: 0,
			fpsFrames: 0,
			fpsTime: 0,
			statusTime: 0,
		};
		const hooks = {
			change: (key, v) => MAIN.change(ctx, key, v),
			step: () => RIVER.step(river, MAIN.fixedDt * river.P.speed),
			reset: () => MAIN.reset(ctx),
			mode: v => { river.P.mode = v; },
			selectSource: id => { render.selectedId = id; },
			removeSource: id => MAIN.removeSource(ctx, id),
		};
		ctx.ui = UI.create($('panel'), river, render, hooks);
		MAIN.wirePointer(ctx);
		requestAnimationFrame(now => MAIN.frame(ctx, now));
	},
	change(ctx, key, v) {
		const river = ctx.river;
		const P = river.P;
		if (key === 'paused') UI.syncButtons(ctx.ui);
		if (key === 'seed') { MAP.setSeed(river.map, v); MAP.setTilt(river.map, P.tilt); }
		if (key === 'noiseAmp') { MAP.setNoiseAmp(river.map, v); MAP.setTilt(river.map, P.tilt); }
		if (key === 'tilt') MAP.setTilt(river.map, v);
	},
	reset(ctx) {
		const river = ctx.river;
		MAP.setSeed(river.map, river.P.seed);
		RIVER.reset(river);
		ctx.render.selectedId = 0;
		ctx.render.dragId = 0;
		ctx.accum = 0;
		UI.refreshSources(ctx.ui);
	},
	removeSource(ctx, id) {
		RIVER.removeSource(ctx.river, id);
		if (ctx.render.selectedId === id) ctx.render.selectedId = 0;
		if (ctx.render.dragId === id) ctx.render.dragId = 0;
		UI.refreshSources(ctx.ui);
	},
	nearestSource(river, wx, wy, radius) {
		let best = 0, bestD = radius * radius;
		for (let i = 0; i < river.sources.length; i++) {
			const s = river.sources[i];
			const d = (s.x - wx) ** 2 + (s.y - wy) ** 2;
			if (d < bestD) { bestD = d; best = s.id; }
		}
		return best;
	},
	wirePointer(ctx) {
		const river = ctx.river;
		const render = ctx.render;
		const ui = ctx.ui;
		render.hooks.select = (wx, wy) => {
			if (wx < 0 || wy < 0 || wx > MAP.NX || wy > MAP.NY) return;
			let id = MAIN.nearestSource(river, wx, wy, 6);
			if (!id) {
				const src = RIVER.addSource(river, wx, wy, river.P.Q);
				id = src.id;
			}
			render.selectedId = id;
			render.dragId = id;
			UI.refreshSources(ui);
		};
		render.hooks.move = (wx, wy) => {
			if (!render.dragId) return;
			const src = RIVER.findSource(river, render.dragId);
			if (!src) return;
			src.x = Math.min(Math.max(wx, 4), MAP.NX - 4);
			src.y = Math.min(Math.max(wy, 4), MAP.NY - 4);
			const reach = RIVER.findReach(river, src.reachId);
			if (!reach) return;
			reach.sourceX = src.x;
			reach.sourceY = src.y;
			reach.curve.x[0] = src.x;
			reach.curve.y[0] = src.y;
			reach.spare.x[0] = src.x;
			reach.spare.y[0] = src.y;
		};
		render.hooks.remove = (wx, wy) => {
			const id = MAIN.nearestSource(river, wx, wy, 6);
			if (id) MAIN.removeSource(ctx, id);
		};
		render.canvas.addEventListener('pointerup', () => { render.dragId = 0; });
	},
	frame(ctx, now) {
		const river = ctx.river;
		const render = ctx.render;
		const P = river.P;
		const el = ctx.lastTime === 0 ? 0 : Math.min(0.1, (now - ctx.lastTime) / 1000 || 0);
		ctx.lastTime = now;
		ctx.fpsFrames++;
		ctx.fpsTime += el;
		if (!P.paused) {
			ctx.accum += el * P.speed;
			let steps = 0;
			const stepStart = performance.now();
			while (ctx.accum >= MAIN.fixedDt && steps < MAIN.maxSubsteps) {
				RIVER.step(river, MAIN.fixedDt);
				ctx.accum -= MAIN.fixedDt;
				steps++;
			}
			if (ctx.accum > MAIN.fixedDt * MAIN.maxSubsteps) ctx.accum = 0;
			const ms = performance.now() - stepStart;
			render.metrics.msStep = render.metrics.msStep * 0.9 + ms * 0.1;
		}
		RENDER.draw(render, river);
		ctx.statusTime += el;
		if (ctx.fpsTime >= 0.5) {
			render.metrics.fps = ctx.fpsFrames / ctx.fpsTime;
			ctx.fpsFrames = 0;
			ctx.fpsTime = 0;
		}
		if (ctx.statusTime >= 0.25) {
			ctx.statusTime = 0;
			UI.updateStatus(ctx.ui, river, render);
		}
		requestAnimationFrame(n => MAIN.frame(ctx, n));
	},
};

if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.getElementById('canv')) {
	MAIN.boot();
}

if (typeof module !== 'undefined' && module.exports) module.exports = MAIN;
