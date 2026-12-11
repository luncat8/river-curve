// owns: headless loading of the classic scripts in one shared scope, like index.html.
// edit for: load order only; everything else lives in the scripts themselves.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const ORDER = ['terrain.js', 'spline.js', 'hydro.js', 'channel.js', 'contacts.js', 'graph.js'];

// One script body: a browser shares these globals, and one Function scope is the
// only headless shape V8 can optimize the way it optimizes the page.
const BODY = ORDER
	.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')
		.replace(/\nif \(typeof module !== 'undefined'\)[^\n]*/g, ''))
	.join('\n');

function load(params) {
	const api = new Function(BODY + '\nreturn { terrain, spline, hydro, createChannel, graph: globalThis.graph };')();
	if (params) Object.assign(api.hydro.params, params);
	return api;
}

function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
	const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
	const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
	const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
	const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
	return abC * abD < 0 && cdA * cdB < 0;
}

// Opposing shores of live water may never cross; collapsed (dry) curves carry no
// water and are not audited.
function auditShores(graph, minWidth) {
	let live = 0;
	let folds = 0;
	for (const reach of graph.reaches) {
		const view = reach.channel.view;
		const n = reach.channel.n;
		for (let i = 0; i < n - 1; i++) {
			for (let j = i + 2; j < n - 1; j++) {
				if (view.w[i] < minWidth || view.w[j] < minWidth) continue;
				if (segmentsCross(view.lx[i], view.ly[i], view.lx[i + 1], view.ly[i + 1],
					view.rx[j], view.ry[j], view.rx[j + 1], view.ry[j + 1])) live++;
				if (segmentsCross(view.lx[i], view.ly[i], view.lx[i + 1], view.ly[i + 1],
					view.lx[j], view.ly[j], view.lx[j + 1], view.ly[j + 1])) folds++;
			}
		}
	}
	return { live, folds };
}

function reachMetrics(graph) {
	let length = 0;
	let width = 0;
	let stations = 0;
	let jump = 0;
	let finite = true;
	for (const reach of graph.reaches) {
		const view = reach.channel.view;
		const n = reach.channel.n;
		stations += n;
		for (let i = 1; i < n; i++) {
			const dx = view.x[i] - view.x[i - 1];
			const dy = view.y[i] - view.y[i - 1];
			const step = Math.sqrt(dx * dx + dy * dy);
			length += step;
			jump = Math.max(jump, step);
		}
		for (let i = 0; i < n; i++) {
			width += view.w[i];
			finite = finite && Number.isFinite(view.x[i]) && Number.isFinite(view.y[i]) &&
				Number.isFinite(view.w[i]);
		}
	}
	return { length, width: width / Math.max(1, stations), stations, jump, finite };
}

module.exports = { ROOT, ORDER, load, segmentsCross, auditShores, reachMetrics };
