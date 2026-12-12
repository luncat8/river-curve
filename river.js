// owns: rivers, sources, Q, growth, load advection, sourceFeed, oxbows, the reach network
// edit for: source handling, growth steering, advection, cutoffs, confluence links

var sources = []; // {x, y, Q} — where water enters the map
var rivers = [];
var rivPick = { on: false, src: -1, x: 0, y: 0 };

var PICK_SRC_R2 = 36; // 6 px: a click this close to a source removes it
var PICK_CURVE_R2 = 16;

var rivGrad = { x: 0, y: 0 };
var rivNeck = { i: -1, j: -1 };
var advArc = new Float32Array(CURVE_CAP);
var advCn = new Float32Array(CURVE_CAP);
var cutoffTmp = curveMake(); // loop buffer, allocated once (0.2)
var neckTick = 0;
var topoTick = 0;

function riverSpawn(x, y, q) {
	var src = { x: x, y: y, Q: q };
	sources.push(src);
	rivers.push({
		src: src,
		cv: curveMake(),
		L: curveMake(),
		R: curveMake(),
		oxbows: [],
		down: null, // the reach whose head this tail feeds; a junction is this link, not an object
		headIsSource: true,
		tipX: x,
		tipY: y,
		growing: true,
		Q: q,
		srcC: 0
	});
	// the click only registers the source; the next step's network seeds the reach (gui.1)
}

function riverSeed(riv) {
	var src = riv.src;
	curveGrow(riv.cv, src.x, src.y, waterSpawnW(src.x, src.y, src.Q), riverSourceC());
	if (settings.mode === 'shores') shoresFromMedial(riv);
}

function riverInit(x, y) {
	sources.length = 0;
	rivers.length = 0;
	riverPickOff();
	riverSpawn(x, y, settings.Q);
}

function riverRemove(i) {
	var src = sources[i];
	sources.splice(i, 1);
	for (var k = rivers.length - 1; k >= 0; k--) {
		var r = rivers[k];
		if (!(r.headIsSource && r.src === src)) continue;
		// tributaries reconnect to the child so the network does not dangle (0.2)
		for (var m = 0; m < rivers.length; m++)
			if (rivers[m].down === r) rivers[m].down = r.down;
		rivers.splice(k, 1);
	}
	riverPickOff();
	riverCascade();
}

// the Q slider drives every source live; spawn snapshots it for provenance
function riverSetQ(q) {
	for (var i = 0; i < sources.length; i++) sources[i].Q = q;
}

function riverClick(x, y, q) {
	riverPickAt(x, y);
	if (rivPick.src >= 0) riverRemove(rivPick.src);
	else riverSpawn(x, y, q);
}

function riverPickAt(x, y) {
	riverPickOff();
	var best = PICK_SRC_R2;
	for (var i = 0; i < sources.length; i++) {
		var dx = sources[i].x - x, dy = sources[i].y - y;
		var d2 = dx * dx + dy * dy;
		if (d2 < best) {
			best = d2;
			rivPick.src = i;
		}
	}
	if (rivPick.src >= 0) {
		rivPick.x = sources[rivPick.src].x;
		rivPick.y = sources[rivPick.src].y;
		rivPick.on = true;
		return true;
	}
	best = PICK_CURVE_R2;
	var bx = 0, by = 0, hit = false;
	for (var r = 0; r < rivers.length; r++) {
		var cv = rivers[r].cv;
		for (var j = 0; j < cv.n; j++) {
			var ex = cv.xy[2 * j] - x, ey = cv.xy[2 * j + 1] - y;
			var e2 = ex * ex + ey * ey;
			if (e2 < best) {
				best = e2;
				bx = cv.xy[2 * j];
				by = cv.xy[2 * j + 1];
				hit = true;
			}
		}
	}
	if (hit) {
		rivPick.x = bx;
		rivPick.y = by;
		rivPick.on = true;
	}
	return rivPick.on;
}

function riverPickOff() {
	rivPick.on = false;
	rivPick.src = -1;
}

// only a leaf grows: a reach whose tail feeds a child carries its water on, it does not extend
function riverGrow(riv, dt) {
	if (!riv.growing || riv.down) return;
	var cv = riv.cv;
	mapGrad(riv.tipX, riv.tipY, rivGrad);
	var sx = rivGrad.x, sy = rivGrad.y - S_REF * settings.tilt;
	var sl = Math.sqrt(sx * sx + sy * sy) || 1;
	riv.tipX += -sx / sl * 30 * dt;
	riv.tipY += -sy / sl * 30 * dt;
	if (riv.tipX < 1 || riv.tipX > MAPW - 2 || riv.tipY < 1 || riv.tipY > MAPH - 2) {
		riv.growing = false;
		return;
	}
	var last = cv.n - 1;
	var dx = riv.tipX - cv.xy[2 * last], dy = riv.tipY - cv.xy[2 * last + 1];
	if (dx * dx + dy * dy < 0.25) return;
	var w0 = waterSpawnW(riv.tipX, riv.tipY, riv.src.Q);
	if (settings.mode === 'shores') appendShore(riv, riv.tipX, riv.tipY, w0, cv.c[last]);
	else curveGrow(cv, riv.tipX, riv.tipY, w0, cv.c[last]);
}

// the new section is offset from the tip along the tip's own normal, so L stays on +n (0.2)
function appendShore(riv, x, y, w0, c0) {
	var cv = riv.cv, L = riv.L, R = riv.R;
	var n = cv.n, nx, ny;
	if (n >= 2) {
		var tx = x - cv.xy[2 * (n - 1)], ty = y - cv.xy[2 * (n - 1) + 1];
		var tl = Math.sqrt(tx * tx + ty * ty) || 1;
		nx = -ty / tl;
		ny = tx / tl;
	} else {
		mapGrad(x, y, rivGrad);
		var sx = rivGrad.x, sy = rivGrad.y - S_REF * settings.tilt;
		var sl = Math.sqrt(sx * sx + sy * sy) || 1;
		nx = sy / sl;
		ny = -sx / sl;
	}
	L.xy[2 * n] = x + nx * w0 * 0.5;
	L.xy[2 * n + 1] = y + ny * w0 * 0.5;
	R.xy[2 * n] = x - nx * w0 * 0.5;
	R.xy[2 * n + 1] = y - ny * w0 * 0.5;
	L.n = n + 1;
	R.n = n + 1;
	cv.c[n] = c0;
	shoresSync(riv);
}

function riverAdvect(riv, bal, v, dt) {
	var cv = riv.cv;
	var n = cv.n;
	if (n < 2) return;
	advArc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		advArc[i] = advArc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	for (i = 1; i < n; i++) {
		var s = advArc[i] - v[i] * dt;
		// find the segment containing s: advance while arc[j] is still past it (0.2 fix:
		// the old advArc[j-1] test left j at i whenever v*dt < ds, so t clamped to 0 and
		// the load never moved — it only spread by resample diffusion)
		var j = i;
		while (j > 0 && advArc[j] > s) j--;
		var s0 = advArc[j], s1 = j + 1 < n ? advArc[j + 1] : s0;
		var t = s1 > s0 ? Math.min(Math.max((s - s0) / (s1 - s0), 0), 1) : 0;
		var cUp = cv.c[j] + (cv.c[Math.min(j + 1, n - 1)] - cv.c[j]) * t;
		advCn[i] = Math.max(cUp + bal[i] * dt / Math.max(cv.w[i], 1), 0);
	}
	// only an unparented source owns c[0]: loop water returns to it, clear/graded injects.
	// a reach with parents keeps the mix mixHead blended into c[0] (0.5 junction)
	if (riv.headIsSource && riverParentCount(riv) === 0) {
		advCn[0] = riverSourceC();
		if (settings.sourceFeed === 'loop') advCn[0] = Math.max(cv.c[n - 1], 0);
	} else {
		advCn[0] = cv.c[0];
	}
	riv.srcC = advCn[0];
	for (i = 0; i < n; i++) cv.c[i] = advCn[i];
}

function riverSourceC() {
	if (settings.sourceFeed === 'graded') return settings.c_ref;
	return 0;
}

function riverCutoff(riv) {
	// necks close at migration speed; a scan every 16 steps cannot miss one
	if ((neckTick++ & 15) !== 0) return;
	var cv = riv.cv;
	if (curveFindNeck(cv, rivNeck) < 0) return;
	var i = rivNeck.i, j = rivNeck.j;
	var Lob = curveMake(), Rob = curveMake();
	if (settings.mode === 'shores') {
		curveCutRange(riv.L, i, j, Lob);
		curveCutRange(riv.R, i, j, Rob);
		curveCutRange(cv, i, j, cutoffTmp);
	} else {
		curveCutRange(cv, i, j, cutoffTmp);
		loopToPair(cutoffTmp, Lob, Rob);
	}
	riv.oxbows.push({ L: Lob, R: Rob });
}

// a central-line loop becomes the same closed pair shape a shores loop is cut as (0.2)
function loopToPair(cvIn, L, R) {
	curveGeometry(cvIn);
	var n = cvIn.n;
	for (var i = 0; i < n; i++) {
		var h = cvIn.w[i] * 0.5;
		L.xy[2 * i] = cvIn.xy[2 * i] + geo.nx[i] * h;
		L.xy[2 * i + 1] = cvIn.xy[2 * i + 1] + geo.ny[i] * h;
		R.xy[2 * i] = cvIn.xy[2 * i] - geo.nx[i] * h;
		R.xy[2 * i + 1] = cvIn.xy[2 * i + 1] - geo.ny[i] * h;
	}
	L.n = n;
	R.n = n;
}

// ---- the reach network: junctions are down-links, never objects (0.2) ----

function riverNetwork() {
	var i, r;
	for (i = 0; i < rivers.length; i++) {
		r = rivers[i];
		if (r.down) pinTail(r);
		if (r.outs) pinOuts(r);
	}
	for (i = 0; i < rivers.length; i++) rivers[i].Q = rivers[i].headIsSource ? rivers[i].src.Q : 0;
	// fixed point, not one array-order pass: a chain source -> pool -> arm -> pool (0.5)
	// must carry Q to the end of it, and a pass in push order sees the arm at Q = 0
	var qChanged = true, qPass = 0;
	while (qChanged && qPass++ <= rivers.length) {
		qChanged = false;
		for (i = 0; i < rivers.length; i++) {
			r = rivers[i];
			var inc = 0, m, p, k;
			for (m = 0; m < rivers.length; m++) {
				p = rivers[m];
				if (p.outs) {
					for (k = 0; k < p.outs.length; k++)
						if (p.outs[k].reach === r) { inc += p.Q * p.outs[k].share; break; }
				} else if (p.down === r) inc += p.Q;
			}
			var want = (r.headIsSource ? r.src.Q : 0) + inc;
			if (r.Q !== want) { r.Q = want; qChanged = true; }
		}
	}
	for (i = 0; i < rivers.length; i++) mixHead(rivers[i]);
	if ((topoTick++ & 15) !== 0) return;
	riverCascade();
	riverContacts();
	riverJunctions();
	riverSplitShares();
}

// geometry only: the junction point survives resampling and migration with no index to track
function pinTail(riv) {
	var head = riv.down, n = riv.cv.n;
	if (n < 1 || head.cv.n < 1) return;
	riv.L.xy[2 * (n - 1)] = head.L.xy[0];
	riv.L.xy[2 * (n - 1) + 1] = head.L.xy[1];
	riv.R.xy[2 * (n - 1)] = head.R.xy[0];
	riv.R.xy[2 * (n - 1) + 1] = head.R.xy[1];
}

// an out's head sits on the pool's tail, so every arm leaves the junction at the same point (0.5)
function pinOuts(riv) {
	var n = riv.cv.n;
	if (n < 1) return;
	for (var k = 0; k < riv.outs.length; k++) {
		var o = riv.outs[k].reach;
		if (o.cv.n < 1) continue;
		o.L.xy[0] = riv.L.xy[2 * (n - 1)];
		o.L.xy[1] = riv.L.xy[2 * (n - 1) + 1];
		o.R.xy[0] = riv.R.xy[2 * (n - 1)];
		o.R.xy[1] = riv.R.xy[2 * (n - 1) + 1];
	}
}

// flow-weighted by Q: that is mass, not a plain sum of concentrations (0.2)
function mixHead(riv) {
	var acc = 0, wsum = 0;
	for (var i = 0; i < rivers.length; i++) {
		var p = rivers[i], wt = 0;
		if (p.outs) {
			for (var k = 0; k < p.outs.length; k++)
				if (p.outs[k].reach === riv) { wt = p.Q * p.outs[k].share; break; }
		} else if (p.down === riv) wt = p.Q;
		if (wt <= 0) continue;
		acc += wt * p.cv.c[p.cv.n - 1];
		wsum += wt;
	}
	if (wsum <= 0) return;
	if (riv.headIsSource) {
		acc += riv.src.Q * riv.srcC;
		wsum += riv.src.Q;
	}
	riv.cv.c[0] = acc / wsum;
}

// draft: "collapse if no water" — a reach with no source and no parents carries nothing
function riverCascade() {
	var changed = true;
	while (changed) {
		changed = false;
		for (var i = rivers.length - 1; i >= 0; i--) {
			var r = rivers[i];
			if (r.headIsSource || riverParentCount(r) > 0) continue;
			rivers.splice(i, 1);
			changed = true;
		}
	}
}

function riverParentCount(riv) {
	var count = 0;
	for (var i = 0; i < rivers.length; i++) {
		var r = rivers[i];
		if (r.down === riv) count++;
		else if (r.outs) {
			for (var k = 0; k < r.outs.length; k++) if (r.outs[k].reach === riv) count++;
		}
	}
	return count;
}

// only free tips are inflows; a pinned tip sits on its child's head and is not scanned (0.2)
function riverContacts() {
	for (var a = 0; a < rivers.length; a++) {
		var P = rivers[a];
		if (P.down) continue;
		var last = P.cv.n - 1;
		var tipX = P.cv.xy[2 * last], tipY = P.cv.xy[2 * last + 1];
		for (var b = 0; b < rivers.length; b++) {
			var X = rivers[b];
			if (X === P || riverReaches(X, P)) continue;
			var j = riverNearest(X, tipX, tipY);
			if (j < 0) continue;
			var lim = 0.5 * (P.cv.w[last] + X.cv.w[j]);
			var dx = X.cv.xy[2 * j] - tipX, dy = X.cv.xy[2 * j + 1] - tipY;
			if (dx * dx + dy * dy >= lim * lim) continue;
			// a pool splits nowhere: a contact on its body is a join at its head (0.5)
			if (j === 0 || X.outs) {
				P.down = X;
				P.growing = false;
			} else {
				splitReach(X, j, P);
			}
			break;
		}
	}
}

function riverNearest(riv, x, y) {
	var cv = riv.cv, best = -1, bestD = 1e18;
	for (var i = 0; i < cv.n; i++) {
		var dx = cv.xy[2 * i] - x, dy = cv.xy[2 * i + 1] - y;
		var d2 = dx * dx + dy * dy;
		if (d2 < bestD) {
			bestD = d2;
			best = i;
		}
	}
	return best;
}

// X keeps 0..j, Y takes j..end; X and the tip reach both feed Y's head (0.2)
function splitReach(X, j, P) {
	var Y = {
		cv: curveMake(),
		L: curveMake(),
		R: curveMake(),
		oxbows: [],
		src: X.src,
		down: X.down,
		headIsSource: false,
		tipX: X.tipX,
		tipY: X.tipY,
		growing: X.growing,
		Q: X.Q + P.Q,
		srcC: 0
	};
	curveSplit(X.cv, j, Y.cv);
	curveSplit(X.L, j, Y.L);
	curveSplit(X.R, j, Y.R);
	X.down = Y;
	X.growing = false;
	P.down = Y;
	P.growing = false;
	rivers.push(Y);
}

// a contact with an own ancestor would close a cycle in the down-links; skip it (0.2).
// outs branch the walk too: an arm of a pool is downstream of everything upstream of it (0.5)
function riverReaches(from, target) {
	var stack = [from.down], guard = 0;
	while (stack.length && guard++ < 128) {
		var cur = stack.pop();
		while (cur && guard++ < 128) {
			if (cur === target) return true;
			if (cur.outs) for (var k = 0; k < cur.outs.length; k++) stack.push(cur.outs[k].reach);
			cur = cur.down;
		}
	}
	return false;
}

// ---- 0.5 junctions: a mid-body band contact becomes a mixing pool ----

function riverBandsTouch(a, i, b, j) {
	var dx = a.xy[2 * i] - b.xy[2 * j], dy = a.xy[2 * i + 1] - b.xy[2 * j + 1];
	var r = 0.5 * (a.w[i] + b.w[j]);
	return dx * dx + dy * dy < r * r;
}

// coarse every 4th section, then the full scan inside the hits' bounding box.
// hits split into runs wider than 6 sections: each run is its own junction, so a
// double crossing makes two pools, one per network pass (0.5)
function riverContactRegion(A, B) {
	var na = A.cv.n, nb = B.cv.n, i, j;
	var outA = riverIsOut(A), outB = riverIsOut(B);
	var lo0 = -1, lo1 = -1, hi0 = -1, hi1 = -1;
	for (i = 0; i < na; i += 4)
		for (j = 0; j < nb; j += 4)
			if (riverBandsTouch(A.cv, i, B.cv, j)) {
				// an arm's pinned head touches its siblings at the pool: not a contact (0.5)
				if (i < 5 && outA) continue;
				if (j < 5 && outB) continue;
				if (lo0 < 0) lo0 = i;
				lo1 = i;
				if (hi0 < 0 || j < hi0) hi0 = j;
				if (j > hi1) hi1 = j;
			}
	if (lo0 < 0) return null;
	lo0 = Math.max(0, lo0 - 4); lo1 = Math.min(na - 1, lo1 + 4);
	hi0 = Math.max(0, hi0 - 4); hi1 = Math.min(nb - 1, hi1 + 4);
	var hits = [];
	for (i = lo0; i <= lo1; i++)
		for (j = hi0; j <= hi1; j++) {
			if (!riverBandsTouch(A.cv, i, B.cv, j)) continue;
			if (i < 5 && outA) continue;
			if (j < 5 && outB) continue;
			hits.push(i * 4096 + j);
		}
	if (!hits.length) return null;
	hits.sort(function (x, y) { return x - y; });
	var r0 = 0;
	for (r0 = 0; r0 + 1 < hits.length; r0++)
		if (Math.floor(hits[r0 + 1] / 4096) - Math.floor(hits[r0] / 4096) > 6) break;
	var f0 = Math.floor(hits[0] / 4096), f1 = f0, g0 = hits[0] % 4096, g1 = g0;
	for (i = 0; i <= r0; i++) { // the first run only: a second crossing stays for the next pass
		var hi = Math.floor(hits[i] / 4096), hj = hits[i] % 4096;
		if (hi < f0) f0 = hi;
		if (hi > f1) f1 = hi;
		if (hj < g0) g0 = hj;
		if (hj > g1) g1 = hj;
	}
	// the pool keeps at least 3 of A's sections and B's tail keeps 3 (0.5)
	if (f0 > na - 3) return null;
	if (g1 > nb - 3) return null;
	if (f1 < f0 + 2) f1 = Math.min(na - 1, f0 + 2);
	return { i0: f0, i1: f1, j0: g0, j1: g1 };
}

function riverIsOut(R) {
	for (var i = 0; i < rivers.length; i++) {
		var p = rivers[i];
		if (!p.outs) continue;
		for (var k = 0; k < p.outs.length; k++) if (p.outs[k].reach === R) return true;
	}
	return false;
}

function riverJunctions() {
	for (var a = 0; a < rivers.length; a++) {
		var A = rivers[a];
		if (A.outs) continue;
		for (var b = a + 1; b < rivers.length; b++) {
			var B = rivers[b];
			if (B.outs) continue;
			if (A.down && A.down === B.down) continue;
			if (riverReaches(A, B) || riverReaches(B, A)) continue;
			var h = riverContactRegion(A, B);
			if (!h) continue;
			// an arm's pinned head sits on the pool: contact there is the junction itself,
			// while a mid-body touch between the same arms is a second crossing (0.5)
			if (h.i0 < 5 && riverIsOut(A)) continue;
			if (h.j0 < 5 && riverIsOut(B)) continue;
			riverMakeJunction(A, B, h);
			return; // the arrays moved; the next pass in 16 finds the next junction
		}
	}
}

// both curves are cut at the region: A's interior survives as the pool, B's is the
// duplicate over the same ground and goes away (0.5)
function riverMakeJunction(A, B, h) {
	var pool = {
		cv: curveMake(), L: curveMake(), R: curveMake(), oxbows: [],
		src: A.src, down: null, headIsSource: false, tipX: A.tipX, tipY: A.tipY,
		growing: false, Q: A.Q + B.Q, srcC: 0, outs: null
	};
	var aTail = {
		cv: curveMake(), L: curveMake(), R: curveMake(), oxbows: [],
		src: A.src, down: A.down, headIsSource: false, tipX: A.tipX, tipY: A.tipY,
		growing: A.growing, Q: 0, srcC: 0
	};
	curveSplit(A.cv, h.i1, aTail.cv);
	curveSplit(A.L, h.i1, aTail.L);
	curveSplit(A.R, h.i1, aTail.R);
	curveSplit(A.cv, h.i0, pool.cv);
	curveSplit(A.L, h.i0, pool.L);
	curveSplit(A.R, h.i0, pool.R);
	var bTail = {
		cv: curveMake(), L: curveMake(), R: curveMake(), oxbows: [],
		src: B.src, down: B.down, headIsSource: false, tipX: B.tipX, tipY: B.tipY,
		growing: B.growing, Q: 0, srcC: 0
	};
	curveSplit(B.cv, h.j1, bTail.cv);
	curveSplit(B.L, h.j1, bTail.L);
	curveSplit(B.R, h.j1, bTail.R);
	var drop = curveMake();
	curveSplit(B.cv, h.j0, drop);
	A.down = pool;
	A.growing = false;
	B.down = pool;
	B.growing = false;
	pool.down = aTail;
	pool.outs = [{ reach: aTail, share: 0.5 }, { reach: bTail, share: 0.5 }];
	rivers.push(aTail, bTail, pool);
	if (A.cv.n < 3) riverDropHead(A, pool);
	if (B.cv.n < 3) riverDropHead(B, pool);
	riverTrimOuts(pool);
	riverSplitShares();
}

// a head under 3 sections is not worth a reach: its source and parents move to the
// pool, unless the pool already carries a source — then the head stays (0.5)
function riverDropHead(H, pool) {
	if (H.headIsSource && pool.headIsSource) return;
	for (var m = 0; m < rivers.length; m++)
		if (rivers[m].down === H) rivers[m].down = pool;
	if (H.headIsSource) {
		pool.headIsSource = true;
		pool.src = H.src;
	}
	var idx = rivers.indexOf(H);
	if (idx >= 0) rivers.splice(idx, 1);
}

// a tail under 3 sections is dropped; whatever it flowed into takes its outs share (0.5)
function riverTrimOuts(pool) {
	for (var k = pool.outs.length - 1; k >= 0; k--) {
		var o = pool.outs[k].reach;
		if (o.cv.n >= 3) continue;
		for (var m = 0; m < rivers.length; m++)
			if (rivers[m].down === o) rivers[m].down = o.down || pool;
		var idx = rivers.indexOf(o);
		if (idx >= 0) rivers.splice(idx, 1);
		if (o.down) pool.outs[k] = { reach: o.down, share: o.share, raw: 0 };
		else pool.outs.splice(k, 1);
	}
	if (!pool.outs.length) {
		pool.outs = null;
		pool.down = null;
	} else {
		pool.down = pool.outs[0].reach;
	}
}

// share of the junction's outflow: water-surface descent x inlet width, width alone
// on a flat map; normalized every pass so sum out = sum in (0.5)
function riverSplitShares() {
	for (var i = 0; i < rivers.length; i++) {
		var p = rivers[i];
		if (!p.outs || p.cv.n < 1) continue;
		var hx = p.cv.xy[0], hy = p.cv.xy[1];
		var sum = 0, wsum = 0, k, o, arm;
		for (k = 0; k < p.outs.length; k++) {
			o = p.outs[k];
			arm = o.reach;
			o.raw = 0;
			var n = arm.cv.n;
			if (n < 2) continue;
			var run = 0, li = 0, s;
			for (s = 1; s < n && run < 24; s++) {
				run += Math.sqrt(
					(arm.cv.xy[2 * s] - arm.cv.xy[2 * s - 2]) * (arm.cv.xy[2 * s] - arm.cv.xy[2 * s - 2]) +
					(arm.cv.xy[2 * s + 1] - arm.cv.xy[2 * s - 1]) * (arm.cv.xy[2 * s + 1] - arm.cv.xy[2 * s - 1]));
				li = s;
			}
			var tx = arm.cv.xy[2 * li] - hx, ty = arm.cv.xy[2 * li + 1] - hy;
			var tl = Math.sqrt(tx * tx + ty * ty) || 1;
			mapGrad(arm.cv.xy[2 * li], arm.cv.xy[2 * li + 1], rivGrad);
			var g = S_REF * settings.tilt - (rivGrad.x * tx / tl + rivGrad.y * ty / tl);
			if (g < 0) g = 0;
			var wk = Math.max(arm.cv.w[0], 1);
			o.raw = g * wk;
			sum += o.raw;
			wsum += wk;
		}
		for (k = 0; k < p.outs.length; k++) {
			o = p.outs[k];
			var wk = Math.max(o.reach.cv.w[0], 1);
			o.share = sum > 0 ? o.raw / sum : (wsum > 0 ? wk / wsum : 1 / p.outs.length);
		}
	}
}

if (typeof module !== 'undefined') module.exports = {
	sources, rivers, rivPick,
	riverInit, riverSpawn, riverSeed, riverRemove, riverSetQ, riverClick,
	riverPickAt, riverPickOff, riverGrow, riverAdvect, riverSourceC, riverCutoff,
	riverNetwork, riverCascade, riverContacts
};
