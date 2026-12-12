// owns: cross-mode reference diff: same seed/Q/S/t/w0, central vs shores, |delta| <= 5%
// compares state quantities only (w_eq, w_end, cutoff, shift): pattern realization
// (lambda, amp, mig) is chaotic across mode orderings, w_err/overshoot are error
// magnitudes, step_ms is cost - those are judged by the plan's envelopes instead.
// edit for: metric set, threshold

const fs = require('fs');

const THRESH = 0.05;
const SCENARIO = new Set(['seed', 'Q', 'S', 't', 'w0']);
const STATE = new Set(['w_eq', 'w_end', 'cutoff', 'shift']);

function parse(paths) {
	const runs = new Map();
	for (const p of paths) {
		for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
			if (!line.trim()) continue;
			const kv = {};
			for (const tok of line.trim().split(/\s+/)) {
				const i = tok.indexOf('=');
				if (i > 0) kv[tok.slice(0, i)] = tok.slice(i + 1);
			}
			const id = Object.keys(kv).filter(k => SCENARIO.has(k)).sort()
				.map(k => k + '=' + kv[k]).join(' ');
			const run = runs.get(id) || {};
			run[kv.mode] = kv;
			runs.set(id, run);
		}
	}
	return runs;
}

const files = process.argv.slice(2);
if (!files.length) {
	console.error('usage: node experiments/diff.js a.log [b.log ...]');
	process.exit(2);
}
const runs = parse(files);
let flags = 0, pairs = 0, skipped = 0;
for (const [id, run] of runs) {
	if (!run.central || !run.shores) { skipped++; continue; }
	for (const k of STATE) {
		const va = parseFloat(run.central[k]), vb = parseFloat(run.shores[k]);
		if (!isFinite(va) || !isFinite(vb)) continue;
		pairs++;
		const d = (vb - va) / Math.max(Math.abs(va), 1e-9);
		if (Math.abs(d) > THRESH) {
			flags++;
			console.log('id=' + id + ' metric=' + k + ' central=' + run.central[k] + ' shores=' + run.shores[k] + ' delta=' + (d * 100).toFixed(1) + '%');
		}
	}
}
console.log('pairs=' + pairs + ' flags=' + flags + ' skipped=' + skipped);
process.exit(flags ? 1 : 0);
