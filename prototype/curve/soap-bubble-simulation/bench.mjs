// owns: headless TS vs JS-port benchmark for the soap-bubble sims
// edit for: scene list, interaction script, frame counts
// run: node bench.mjs
import { Sim as TsSim, defaultParams as tsParams } from "./claude-fable-5.2-xhigh/src/sim/Sim.ts";
import { Sim as JsSim, defaultParams as jsParams } from "./c52/src/sim/Sim.js";

const W = 1240;
const H = 780;
const SEED = 1337;
const WARMUP = 150;
const FRAMES = 450;
const DT = 1 / 60;

const SHARED = ["strata", "drift", "foam", "void"];

/** deterministic pointer / gas script — identical for every impl and scene */
function script(sim, f) {
	const t = f * DT;
	const x = sim.cx + sim.hx * 0.55 * Math.sin(t * 1.1);
	const y = sim.cy + sim.hy * 0.5 * Math.sin(t * 1.7 + 0.6);
	sim.pointerAt(x, y, true);
	const phase = t % 12;
	sim.gasMode = phase >= 2 && phase < 5 ? 1 : phase >= 8 && phase < 9.5 ? -1 : 0;
	if (f % 150 === 75) sim.addBubble(x, y);
}

function hash(parts) {
	let h = 0x811c9dc5;
	const feed = (u8) => {
		for (let i = 0; i < u8.length; i++) {
			h ^= u8[i];
			h = Math.imul(h, 0x01000193);
		}
	};
	for (const p of parts) feed(new Uint8Array(p.buffer, p.byteOffset, p.byteLength));
	return (h >>> 0).toString(16).padStart(8, "0");
}

function digest(sim) {
	const f64 = (a) => Float64Array.from(a);
	const i32 = (a) => Int32Array.from(a);
	const adj = [];
	for (const list of sim.adj) {
		adj.push(-1, list.length, ...list);
	}
	return hash([
		f64(sim.nx), f64(sim.ny), i32(sim.nwall), i32(sim.nalive),
		i32(adj),
		i32(sim.ea), i32(sim.eb), i32(sim.eL), i32(sim.eR),
		i32(sim.ewall), i32(sim.ealive), f64(sim.erest),
		f64(sim.fgas), f64(sim.farea), f64(sim.fP), i32(sim.falive), f64(sim.fhue),
		f64([sim.time, sim.stats.points, sim.stats.cells, sim.stats.junctions]),
	]);
}

function nanCheck(sim) {
	for (const a of [sim.nx, sim.ny, sim.erest, sim.fgas, sim.farea, sim.fP, sim.fhue]) {
		for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
	}
	return true;
}

function run(SimCtor, params, scene) {
	const sim = new SimCtor(W, H, params, SEED);
	const t0 = performance.now();
	sim.reset(scene);
	const resetMs = performance.now() - t0;
	for (let f = 0; f < WARMUP; f++) {
		script(sim, f);
		sim.frame(DT);
	}
	const times = new Float64Array(FRAMES);
	for (let f = 0; f < FRAMES; f++) {
		script(sim, WARMUP + f);
		const s = performance.now();
		sim.frame(DT);
		times[f] = performance.now() - s;
	}
	const sorted = Float64Array.from(times).sort();
	const avg = times.reduce((a, b) => a + b, 0) / FRAMES;
	return {
		sim,
		resetMs,
		avg,
		p50: sorted[FRAMES >> 1],
		p95: sorted[Math.floor(FRAMES * 0.95)],
		digest: digest(sim),
		ok: nanCheck(sim),
	};
}

function line(r, scene, impl) {
	console.log(
		`scene=${scene} impl=${impl} frames=${FRAMES} reset_ms=${r.resetMs.toFixed(1)} ` +
		`ms_avg=${r.avg.toFixed(3)} ms_p50=${r.p50.toFixed(3)} ms_p95=${r.p95.toFixed(3)} ` +
		`points=${r.sim.stats.points} cells=${r.sim.stats.cells} junctions=${r.sim.stats.junctions} ` +
		`finite=${r.ok ? 1 : 0} digest=${r.digest}`
	);
}

const results = [];
for (const scene of SHARED) {
	// alternate order so JIT warm-up drift cancels out
	const order = SHARED.indexOf(scene) % 2 === 0 ? ["ts", "js"] : ["js", "ts"];
	const got = {};
	for (const impl of order) {
		got[impl] = impl === "ts"
			? run(TsSim, tsParams(), scene)
			: run(JsSim, jsParams(), scene);
		line(got[impl], scene, impl);
	}
	const match = got.ts.digest === got.js.digest ? 1 : 0;
	console.log(`scene=${scene} check=equivalence match=${match} ratio=${(got.js.avg / got.ts.avg).toFixed(3)}`);
	results.push({ scene, match, ratio: got.js.avg / got.ts.avg });
}

const p = run(JsSim, jsParams(), "particles");
line(p, "particles", "js");
console.log(`scene=particles check=invariants finite=${p.ok ? 1 : 0}`);

const ratios = results.map((r) => r.ratio);
console.log(
	`summary shared=${results.length} all_match=${results.every((r) => r.match === 1) ? 1 : 0} ` +
	`js_vs_ts_avg=${(ratios.reduce((a, b) => a + b, 0) / ratios.length).toFixed(3)}`
);
