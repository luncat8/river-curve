// owns: reach geometry queries, the contact sweep, junction splitting, curve buffers.
// edit for: contact thresholds, segment grid, lake-node junction rules.
(function () {
	const CONTACT_FACTOR = 0.45;      // distinct reaches: d < f * (wA + wB)
	const SELF_CONTACT_FACTOR = 0.85; // self pinch: d < f * w
	const SELF_MIN_SEPS = 4;          // self pinch needs |i - j| * ds > f * w
	const CONTACT_INTERVAL = 4;       // steps between intersection sweeps
	const MERGES_PER_SWEEP = 4;

	// Segment grid: 8-cell buckets over the 128 x 256 map.
	const CELL = 8;
	const GRID_W = 16;
	const GRID_H = 32;
	const MAX_GRID_ENTRIES = 4096 * 8;

	const gridHead = new Int32Array(GRID_W * GRID_H);
	const gridNext = new Int32Array(MAX_GRID_ENTRIES);
	const gridReach = new Int32Array(MAX_GRID_ENTRIES);
	const gridSeg = new Int32Array(MAX_GRID_ENTRIES);
	let gridCount = 0;
	let gridRadius = 2;

	const curveX = new Float32Array(spline.MAX_PTS);
	const curveY = new Float32Array(spline.MAX_PTS);
	const curveW = new Float32Array(spline.MAX_PTS);
	const curveLoad = new Float32Array(spline.MAX_PTS);

	const contacts = {
		interval: CONTACT_INTERVAL,
		scratch: new Float64Array(6),
		buffers: { x: curveX, y: curveY, w: curveW, load: curveLoad },
		sweep,
		splitReach,
		segmentParameter,
		closestSegments,
		reachLength,
		reachWidth,
	};

	function reachWidth(reach) {
		const view = reach.channel.view;
		let sum = 0;
		for (let i = 0; i < reach.channel.n; i++) sum += view.w[i];
		return sum / Math.max(1, reach.channel.n);
	}

	function reachLength(reach) {
		const view = reach.channel.view;
		const n = reach.channel.n;
		let length = 0;
		for (let i = 1; i < n; i++) {
			const dx = view.x[i] - view.x[i - 1];
			const dy = view.y[i] - view.y[i - 1];
			length += Math.sqrt(dx * dx + dy * dy);
		}
		return Math.max(1e-6, length);
	}

	// ------------------------------------------------------------ sweep

	// A sweep is the physics of merging water: two reaches closer than the water
	// they carry meet through a lake node. Nothing about it deletes a curve.
	function sweep(graph) {
		if (graph.reaches.length < 1) return 0;
		buildGrid(graph);
		let merges = 0;
		for (let pass = 0; pass < MERGES_PER_SWEEP; pass++) {
			if (!findAndApplyContact(graph)) break;
			merges++;
			buildGrid(graph);
		}
		if (merges) graph.onContact(merges);
		return merges;
	}

	function buildGrid(graph) {
		gridHead.fill(-1);
		gridCount = 0;
		let widest = 0;
		for (let i = 0; i < graph.reaches.length; i++) {
			const reach = graph.reaches[i];
			if (!reach.active || reach.nodeIn === reach.nodeOut) continue;
			const view = reach.channel.view;
			const n = reach.channel.n;
			for (let k = 0; k < n; k++) widest = Math.max(widest, view.w[k]);
			for (let seg = 0; seg < n - 1; seg++) {
				const gx0 = cellOf(Math.min(view.x[seg], view.x[seg + 1]), GRID_W);
				const gx1 = cellOf(Math.max(view.x[seg], view.x[seg + 1]), GRID_W);
				const gy0 = cellOf(Math.min(view.y[seg], view.y[seg + 1]), GRID_H);
				const gy1 = cellOf(Math.max(view.y[seg], view.y[seg + 1]), GRID_H);
				for (let gy = gy0; gy <= gy1; gy++) {
					for (let gx = gx0; gx <= gx1; gx++) {
						if (gridCount >= MAX_GRID_ENTRIES) return;
						const entry = gridCount++;
						const cell = gy * GRID_W + gx;
						gridReach[entry] = reach.id;
						gridSeg[entry] = seg;
						gridNext[entry] = gridHead[cell];
						gridHead[cell] = entry;
					}
				}
			}
		}
		gridRadius = Math.max(2, Math.ceil(0.9 * widest / CELL) + 1);
	}

	function cellOf(value, limit) {
		return Math.max(0, Math.min(limit - 1, Math.floor(value / CELL)));
	}

	function findAndApplyContact(graph) {
		for (let cell = 0; cell < gridHead.length; cell++) {
			for (let a = gridHead[cell]; a !== -1; a = gridNext[a]) {
				const reachA = graph.reachById(gridReach[a]);
				if (!reachA || !reachA.active) continue;
				for (let gx = -gridRadius; gx <= gridRadius; gx++) {
					for (let gy = -gridRadius; gy <= gridRadius; gy++) {
						const c = neighborCell(cell, gx, gy);
						if (c < 0) continue;
						for (let b = gridHead[c]; b !== -1; b = gridNext[b]) {
							if (b === a) continue;
							const reachB = graph.reachById(gridReach[b]);
							if (!reachB || !reachB.active) continue;
							if (tryContact(graph, reachA, reachB, gridReach[a], gridSeg[a], gridReach[b], gridSeg[b])) return true;
						}
					}
				}
			}
		}
		return false;
	}

	function neighborCell(cell, dx, dy) {
		const cx = cell % GRID_W;
		const cy = (cell - cx) / GRID_W;
		const nx = cx + dx;
		const ny = cy + dy;
		if (nx < 0 || ny < 0 || nx >= GRID_W || ny >= GRID_H) return -1;
		return ny * GRID_W + nx;
	}

	const merge = { reachA: null, reachB: null, segA: 0, segB: 0, tA: 0, tB: 0, x: 0, y: 0, self: false, width: 0 };

	function tryContact(graph, reachA, reachB, idA, segA, idB, segB) {
		const self = reachA === reachB;
		if (self ? segA >= segB : idA > idB) return false;
		if (!self && reachA.sibling === reachB.id) return false;
		if (!self && reachA.nodeOut === reachB.nodeIn) return false;
		if (!self && reachB.nodeOut === reachA.nodeIn) return false;
		const viewA = reachA.channel.view;
		const viewB = reachB.channel.view;
		const dist = closestSegments(viewA.x[segA], viewA.y[segA], viewA.x[segA + 1], viewA.y[segA + 1],
			viewB.x[segB], viewB.y[segB], viewB.x[segB + 1], viewB.y[segB + 1]);
		const wA = reachWidth(reachA);
		const wB = self ? wA : reachWidth(reachB);
		if (self) {
			if (segB - segA < 2) return false;
			const sepCells = (segB - segA) * spline.DS;
			if (dist > SELF_CONTACT_FACTOR * wA) return false;
			if (sepCells < SELF_MIN_SEPS * wA) return false;
		} else if (dist > CONTACT_FACTOR * (wA + wB)) {
			return false;
		}
		const px = 0.5 * (contacts.scratch[0] + contacts.scratch[2]);
		const py = 0.5 * (contacts.scratch[1] + contacts.scratch[3]);
		const width = Math.max(wA, wB);
		if (graph.nearNode(reachA, px, py, width)) return false;
		if (!self && graph.nearNode(reachB, px, py, width)) return false;
		merge.reachA = reachA;
		merge.reachB = reachB;
		merge.segA = segA;
		merge.segB = segB;
		merge.tA = contacts.scratch[4];
		merge.tB = contacts.scratch[5];
		merge.x = px;
		merge.y = py;
		merge.self = self;
		merge.width = width;
		return applyContact(graph, merge);
	}

	function applyContact(graph, hit) {
		if (graph.reachCount + 3 > graph.MAX_REACHES) return false;
		// The two-shore model never cuts a curve to build a junction: shores are the
		// only geometry, and two curves that touch already share the water between
		// them. Flow still merges through the existing ends (solveFlow), so the
		// measurement of discharge is unaffected; only the node is not invented.
		if (graph.channelMode !== 'centerline') return false;
		const node = graph.junctionAt(hit.x, hit.y, hit.width);
		if (!node) return false;
		let tA = hit.tA;
		let tB = hit.tB;
		if (graph.wasReused) {
			tA = segmentParameter(node.x, node.y, hit.reachA.channel.view, hit.segA);
			if (!hit.self) tB = segmentParameter(node.x, node.y, hit.reachB.channel.view, hit.segB);
		}
		if (!hit.self) {
			if (!splitReach(graph, hit.reachA, hit.segA, tA, node)) return false;
			if (hit.reachB.active && !splitReach(graph, hit.reachB, hit.segB, tB, node)) return false;
			return true;
		}
		const upstream = splitReach(graph, hit.reachA, hit.segA, tA, node);
		if (!upstream) return false;
		const rest = upstream.downstream;
		if (!rest || !rest.active) return false;
		const restSeg = hit.segB - hit.segA - (tA >= 1 - 1e-6 ? 1 : 0);
		const loop = splitReach(graph, rest, restSeg, tB, node);
		if (!loop) return false;
		const oxbow = loop.upstream;
		if (oxbow && oxbow.active && oxbow.nodeIn === oxbow.nodeOut) graph.oxbowCount++;
		return true;
	}

	// ------------------------------------------------------------ split

	// Splits one reach through a junction node. Both halves inherit the water curve;
	// a failed split rolls back, so the caller never sees a half-cut reach.
	function splitReach(graph, reach, seg, t, node) {
		const n = reach.channel.n;
		if (seg < 0 || seg >= n - 1) return null;
		t = Math.max(0, Math.min(1, t));
		const view = reach.channel.view;
		const insertAfter = t > 1e-6;
		const upCount = seg + 1 + (insertAfter ? 1 : 0);
		const downFrom = seg + 1 + (t >= 1 - 1e-6 ? 1 : 0);
		const downCount = n - downFrom + 1;
		if (upCount < 2 || downCount < 2) return null;
		const upstream = graph.addReach(graph.nodeAt(reach.nodeIn), node);
		const downstream = graph.addReach(node, graph.nodeAt(reach.nodeOut));
		if (!upstream || !downstream) {
			if (upstream) graph.dropReach(upstream);
			if (downstream) graph.dropReach(downstream);
			return null;
		}
		upstream.Q = reach.Q;
		downstream.Q = reach.Q;
		const nodeW = view.w[seg] + (view.w[seg + 1] - view.w[seg]) * t;
		const nodeLoad = view.load[seg] + (view.load[seg + 1] - view.load[seg]) * t;
		for (let i = 0; i < upCount - 1; i++) {
			curveX[i] = view.x[i];
			curveY[i] = view.y[i];
			curveW[i] = view.w[i];
			curveLoad[i] = view.load[i];
		}
		curveX[upCount - 1] = node.x;
		curveY[upCount - 1] = node.y;
		curveW[upCount - 1] = nodeW;
		curveLoad[upCount - 1] = nodeLoad;
		setPiece(graph, upstream, upCount, graph.nodeAt(reach.nodeIn), node);
		curveX[0] = node.x;
		curveY[0] = node.y;
		curveW[0] = nodeW;
		curveLoad[0] = nodeLoad;
		for (let i = 1; i < downCount; i++) {
			const from = downFrom + i - 1;
			curveX[i] = view.x[from];
			curveY[i] = view.y[from];
			curveW[i] = view.w[from];
			curveLoad[i] = view.load[from];
		}
		setPiece(graph, downstream, downCount, node, graph.nodeAt(reach.nodeOut));
		upstream.sibling = downstream.id;
		downstream.sibling = upstream.id;
		upstream.generation = reach.generation + 1;
		downstream.generation = reach.generation + 1;
		// The staged boundary outflow still travels to the old out node; it
		// moves to the downstream piece or systemMass drops at every split.
		downstream.loadOut = reach.loadOut;
		reach.loadOut = 0;
		graph.dropReach(reach);
		return { upstream, downstream };
	}

	function setPiece(graph, reach, count, source, sink) {
		const state = graph.pieceState;
		state.n = count;
		state.Q = reach.Q;
		state.sourceX = source.x;
		state.sourceY = source.y;
		state.sinkX = sink.x;
		state.sinkY = sink.y;
		reach.channel.fromState(state);
	}

	// ------------------------------------------------------- segment math

	function segmentParameter(px, py, view, seg) {
		return pointSegmentParameter(px, py,
			view.x[seg], view.y[seg], view.x[seg + 1], view.y[seg + 1]);
	}

	function pointSegmentParameter(px, py, ax, ay, bx, by) {
		const dx = bx - ax;
		const dy = by - ay;
		const lengthSq = dx * dx + dy * dy;
		if (lengthSq < 1e-12) return 0;
		return Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
	}

	function closestSegments(ax, ay, bx, by, cx, cy, dx, dy) {
		const scratch = contacts.scratch;
		const abX = bx - ax;
		const abY = by - ay;
		const cdX = dx - cx;
		const cdY = dy - cy;
		const denom = abX * cdY - abY * cdX;
		if (segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) && Math.abs(denom) > 1e-12) {
			const acX = cx - ax;
			const acY = cy - ay;
			const tA = (acX * cdY - acY * cdX) / denom;
			const tB = (acX * abY - acY * abX) / denom;
			const x = ax + abX * tA;
			const y = ay + abY * tA;
			scratch[0] = x;
			scratch[1] = y;
			scratch[2] = x;
			scratch[3] = y;
			scratch[4] = tA;
			scratch[5] = tB;
			return 0;
		}
		let bestSq = Infinity;
		let t = pointSegmentParameter(ax, ay, cx, cy, dx, dy);
		let qx = cx + cdX * t;
		let qy = cy + cdY * t;
		let ex = ax - qx;
		let ey = ay - qy;
		bestSq = ex * ex + ey * ey;
		scratch[0] = ax;
		scratch[1] = ay;
		scratch[2] = qx;
		scratch[3] = qy;
		scratch[4] = 0;
		scratch[5] = t;
		t = pointSegmentParameter(bx, by, cx, cy, dx, dy);
		qx = cx + cdX * t;
		qy = cy + cdY * t;
		ex = bx - qx;
		ey = by - qy;
		let d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			bestSq = d2;
			scratch[0] = bx;
			scratch[1] = by;
			scratch[2] = qx;
			scratch[3] = qy;
			scratch[4] = 1;
			scratch[5] = t;
		}
		t = pointSegmentParameter(cx, cy, ax, ay, bx, by);
		qx = ax + abX * t;
		qy = ay + abY * t;
		ex = cx - qx;
		ey = cy - qy;
		d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			bestSq = d2;
			scratch[0] = qx;
			scratch[1] = qy;
			scratch[2] = cx;
			scratch[3] = cy;
			scratch[4] = t;
			scratch[5] = 0;
		}
		t = pointSegmentParameter(dx, dy, ax, ay, bx, by);
		qx = ax + abX * t;
		qy = ay + abY * t;
		ex = dx - qx;
		ey = dy - qy;
		d2 = ex * ex + ey * ey;
		if (d2 < bestSq) {
			scratch[0] = qx;
			scratch[1] = qy;
			scratch[2] = dx;
			scratch[3] = dy;
			scratch[4] = t;
			scratch[5] = 1;
		}
		return Math.sqrt(bestSq);
	}

	function segmentsCross(ax, ay, bx, by, cx, cy, dx, dy) {
		const abC = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
		const abD = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
		const cdA = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
		const cdB = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
		return abC * abD < 0 && cdA * cdB < 0;
	}

	globalThis.contacts = contacts;
	if (typeof module !== 'undefined') module.exports = contacts;
})();
