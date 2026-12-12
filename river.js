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
	advCn[0] = riverSourceC();
	if (settings.sourceFeed === 'loop') {
		// flux out = c_end*Q and flux in = c0*Q (d uniform), so the loop returns c unchanged;
		// the old v-ratio conserved flux only while w0 == w_end (0.2)
		advCn[0] = Math.max(cv.c[n - 1], 0);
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
	}
	for (i = 0; i < rivers.length; i++) rivers[i].Q = rivers[i].headIsSource ? rivers[i].src.Q : 0;
	for (i = 0; i < rivers.length; i++) {
		r = rivers[i];
		if (r.down) r.down.Q += r.Q;
	}
	for (i = 0; i < rivers.length; i++) mixHead(rivers[i]);
	if ((topoTick++ & 15) !== 0) return;
	riverCascade();
	riverContacts();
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

// flow-weighted by Q: that is mass, not a plain sum of concentrations (0.2)
function mixHead(riv) {
	var acc = 0, wsum = 0;
	for (var i = 0; i < rivers.length; i++) {
		var p = rivers[i];
		if (p.down !== riv) continue;
		acc += p.Q * p.cv.c[p.cv.n - 1];
		wsum += p.Q;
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
	for (var i = 0; i < rivers.length; i++) if (rivers[i].down === riv) count++;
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
			if (j === 0) {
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

// a contact with an own ancestor would close a cycle in the down-links; skip it (0.2)
function riverReaches(from, target) {
	var cur = from.down, guard = 0;
	while (cur && guard++ < 64) {
		if (cur === target) return true;
		cur = cur.down;
	}
	return false;
}

if (typeof module !== 'undefined') module.exports = {
	sources, rivers, rivPick,
	riverInit, riverSpawn, riverSeed, riverRemove, riverSetQ, riverClick,
	riverPickAt, riverPickOff, riverGrow, riverAdvect, riverSourceC, riverCutoff,
	riverNetwork, riverCascade, riverContacts
};
