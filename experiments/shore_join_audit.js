// owns: junction shoreline audit — visible-edge continuity, crossings and probe misses
// edit for: scene, step budget, tolerance
const MAP = require('../map.js');
const LAW = require('../law.js');
const CURVE = require('../curve.js');
global.MAP = MAP;
global.LAW = LAW;
global.CURVE = CURVE;
const BED = require('../bed.js');
global.BED = BED;
const RIVER = require('../river.js');
global.RIVER = RIVER;
const WATER = require('../water.js');
global.WATER = WATER;
const SHOREFACES = require('../shore_faces.js');
global.SHOREFACES = SHOREFACES;
const SHORE = require('../shores.js');

function buildScene(scene) {
	const map = MAP.create(0.05, 64, 128);
	map.tilt = 0.2;
	MAP.generate(map, 7, scene === 'curved' || scene === 'default' ? 0.1 : 0);
	const paths = scene === 'rings' ? BED.ringPaths(map)
		: scene === 'cross' ? BED.crossPaths(map)
		: [BED.curvePath(map, 16, 120, 0.2)];
	for (const path of paths) BED.dig(map, path, RIVER.BAND);
	const reaches = [];
	for (const path of paths) {
		const one = RIVER.create(map, path);
		for (const reach of one.reaches) {
			for (let i = 0; i < reach.samples.length; i++) {
				const sample = reach.samples[i];
				sample.w = 2;
				sample.wRef = 2;
				sample.wExcess = 0;
			}
			const last = reach.samples.length - 1;
			if (reach.samples[0].wl <= reach.samples[last].wl) {
				for (let i = 0; i < reach.samples.length; i++) {
					const sample = reach.samples[i];
					sample.q = reach.discharge;
					sample.qBase = reach.discharge;
					sample.qRef = reach.discharge;
				}
			}
			RIVER.buildFootprints(map, reach);
			reaches.push(reach);
		}
	}
	return { map, river: { reaches } };
}

const scene = process.argv[2] || 'cross';
const STEPS = process.argv[3] === undefined ? 500 : Number(process.argv[3]);
const { map, river } = buildScene(scene);
SHORE.seed(river, LAW.SOURCE_SEDIMENT);
for (let i = 0; i < STEPS; i++) SHORE.step(map, 0.25, {});

const reaches = SHORE.current.reaches;
const TOL = 0.12;

const inside = (bank, px, py) => {
	const n = bank.n;
	let hit = false;
	const cross = (ax, ay, bx, by) => (ay > py) !== (by > py) && px < (bx - ax) * (py - ay) / (by - ay) + ax;
	for (let i = 0; i < n - 1; i++) if (cross(bank.leftX[i], bank.leftY[i], bank.leftX[i + 1], bank.leftY[i + 1])) hit = !hit;
	if (cross(bank.leftX[n - 1], bank.leftY[n - 1], bank.rightX[n - 1], bank.rightY[n - 1])) hit = !hit;
	for (let i = n - 1; i > 0; i--) if (cross(bank.rightX[i], bank.rightY[i], bank.rightX[i - 1], bank.rightY[i - 1])) hit = !hit;
	if (cross(bank.rightX[0], bank.rightY[0], bank.leftX[0], bank.leftY[0])) hit = !hit;
	return hit;
};
const open = (px, py) => {
	for (const bank of reaches) {
		if (bank.n < 2) continue;
		if (inside(bank, px, py)) return false;
	}
	return true;
};

// every boundary edge: reach, side (0 left, 1 right, 2/3 mouths), endpoints, visible flag
const edges = [];
for (let r = 0; r < reaches.length; r++) {
	const b = reaches[r];
	const n = b.n;
	if (n < 2) continue;
	// dry side on the edge's own normal — mirror of render.shoreEdge: the
	// cross-section secant points across a curling bank's own water
	const push = (side, i, ax, ay, bx, by, ux, uy) => {
		let visible = true;
		const dx = bx - ax;
		const dy = by - ay;
		const elen = Math.hypot(dx, dy);
		if (elen > 1e-12) {
			const mx = (ax + bx) * 0.5;
			const my = (ay + by) * 0.5;
			const nx = -dy / elen * 0.2;
			const ny = dx / elen * 0.2;
			const inA = inside(reaches[r], mx + nx, my + ny);
			const inB = inside(reaches[r], mx - nx, my - ny);
			if (inA && inB) visible = false;
			else if (inA !== inB) visible = open(mx + (inA ? -nx : nx), my + (inA ? -ny : ny));
			else {
				const len = Math.hypot(ux, uy);
				if (len > 1e-12) visible = open(mx + (ux / len) * 0.2, my + (uy / len) * 0.2);
			}
		}
		edges.push({ r, side, i, ax, ay, bx, by, visible });
	};
	for (let i = 0; i < n - 1; i++) {
		push(0, i, b.leftX[i], b.leftY[i], b.leftX[i + 1], b.leftY[i + 1],
			(b.leftX[i] + b.leftX[i + 1]) * 0.5 - (b.rightX[i] + b.rightX[i + 1]) * 0.5,
			(b.leftY[i] + b.leftY[i + 1]) * 0.5 - (b.rightY[i] + b.rightY[i + 1]) * 0.5);
		push(1, i, b.rightX[i], b.rightY[i], b.rightX[i + 1], b.rightY[i + 1],
			(b.rightX[i] + b.rightX[i + 1]) * 0.5 - (b.leftX[i] + b.leftX[i + 1]) * 0.5,
			(b.rightY[i] + b.rightY[i + 1]) * 0.5 - (b.leftY[i] + b.leftY[i + 1]) * 0.5);
	}
	if (!b.seam) {
		// probe along the channel axis like render.shoreEdges: a fixed direction
		// points into a vertical mouth and hides a chord the renderer draws
		const s = b.samples;
		const ex = s ? s[n - 1].x - s[n - 2].x : 0;
		const ey = s ? s[n - 1].y - s[n - 2].y : 0;
		push(2, n - 1, b.leftX[n - 1], b.leftY[n - 1], b.rightX[n - 1], b.rightY[n - 1], ex, ey);
		const sx = s ? s[0].x - s[1].x : 0;
		const sy = s ? s[0].y - s[1].y : 0;
		push(3, 0, b.rightX[0], b.rightY[0], b.leftX[0], b.leftY[0], sx, sy);
	}
}

// visible-edge continuity: endpoints should pair up (closed union outline)
const vis = edges.filter(e => e.visible);
const pts = [];
for (const e of vis) {
	pts.push([e.ax, e.ay, e]);
	pts.push([e.bx, e.by, e]);
}
const unmatched = [];
for (let i = 0; i < pts.length; i++) {
	let best = Infinity;
	for (let j = 0; j < pts.length; j++) {
		if (i === j) continue;
		const e1 = pts[i][2];
		const e2 = pts[j][2];
		if (e1 === e2) continue;
		const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
		if (d < best) best = d;
	}
	if (best > TOL) unmatched.push({ x: pts[i][0], y: pts[i][1], side: pts[i][2].side, r: pts[i][2].r, i: pts[i][2].i, d: best });
}

// visible edges crossing each other
const orient = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
const strictCross = (a, b) => {
	const d1 = orient(a.ax, a.ay, a.bx, a.by, b.ax, b.ay);
	const d2 = orient(a.ax, a.ay, a.bx, a.by, b.bx, b.by);
	const d3 = orient(b.ax, b.ay, b.bx, b.by, a.ax, a.ay);
	const d4 = orient(b.ax, b.ay, b.bx, b.by, a.bx, a.by);
	return d1 * d2 < -1e-12 && d3 * d4 < -1e-12;
};
const crossings = [];
for (let i = 0; i < vis.length; i++) {
	for (let j = i + 1; j < vis.length; j++) {
		if (strictCross(vis[i], vis[j])) crossings.push([vis[i], vis[j]]);
	}
}

// hidden edges whose removal leaves a gap: probe too small / wrong side
const hidden = edges.filter(e => !e.visible);

// raw crossings of ALL boundary edges (geometry level, what weld/sweep should remove)
const allCross = [];
for (let i = 0; i < edges.length; i++) {
	for (let j = i + 1; j < edges.length; j++) {
		const a = edges[i];
		const b = edges[j];
		if (a.r === b.r && a.side === b.side && Math.abs(a.i - b.i) <= 1) continue;
		if (strictCross(a, b)) allCross.push([a, b]);
	}
}

console.log('scene=' + scene, 'steps=' + STEPS, 'reaches=' + reaches.length,
	'edges=' + edges.length, 'visible=' + vis.length, 'hidden=' + hidden.length);
console.log('unmatched_endpoints=' + unmatched.length);
for (const u of unmatched.slice(0, 20)) {
	console.log('  gap r=' + u.r + ' side=' + u.side + ' i=' + u.i +
		' at (' + u.x.toFixed(2) + ',' + u.y.toFixed(2) + ') nearest=' + u.d.toFixed(3));
	if (process.env.DETAIL) {
		for (const e of edges) {
			const d1 = Math.hypot(e.ax - u.x, e.ay - u.y);
			const d2 = Math.hypot(e.bx - u.x, e.by - u.y);
			if (Math.min(d1, d2) > 2) continue;
			console.log('    ' + (e.visible ? 'V' : 'h') + ' r' + e.r + '.s' + e.side + '.' + e.i +
				' (' + e.ax.toFixed(2) + ',' + e.ay.toFixed(2) + ')-(' + e.bx.toFixed(2) + ',' + e.by.toFixed(2) + ')');
		}
	}
}
console.log('visible_crossings=' + crossings.length);
for (const [a, b] of crossings.slice(0, 10)) {
	console.log('  x r' + a.r + '.s' + a.side + '.' + a.i + ' (' + a.ax.toFixed(2) + ',' + a.ay.toFixed(2) + ')-(' + a.bx.toFixed(2) + ',' + a.by.toFixed(2) +
		') X r' + b.r + '.s' + b.side + '.' + b.i + ' (' + b.ax.toFixed(2) + ',' + b.ay.toFixed(2) + ')-(' + b.bx.toFixed(2) + ',' + b.by.toFixed(2) + ')');
}
console.log('raw_boundary_crossings=' + allCross.length);
for (const [a, b] of allCross.slice(0, 10)) {
	console.log('  r' + a.r + '.s' + a.side + '.' + a.i + ' (' + a.ax.toFixed(2) + ',' + a.ay.toFixed(2) + ')-(' + a.bx.toFixed(2) + ',' + a.by.toFixed(2) +
		') X r' + b.r + '.s' + b.side + '.' + b.i + ' (' + b.ax.toFixed(2) + ',' + b.ay.toFixed(2) + ')-(' + b.bx.toFixed(2) + ',' + b.by.toFixed(2) + ')');
}
