// owns: rivers, sources, Q, growth, load advection, sourceFeed, oxbows
// edit for: source handling, growth steering, advection, cutoffs

var sources = []; // {x, y, Q} — where water enters the map, index-parallel to rivers
var rivers = [];
var rivPick = { on: false, src: -1, x: 0, y: 0 };

var PICK_SRC_R2 = 36; // 6 px: a click this close to a source removes it
var PICK_CURVE_R2 = 16;

var rivGrad = { x: 0, y: 0 };
var rivNeck = { i: -1, j: -1 };
var advArc = new Float32Array(CURVE_CAP);
var advCn = new Float32Array(CURVE_CAP);

function riverSpawn(x, y, q) {
	var src = { x: x, y: y, Q: q };
	sources.push(src);
	rivers.push({
		src: src,
		cv: curveMake(),
		L: null,
		R: null,
		sn: 0,
		mode: MODE_CENTRAL,
		oxbows: [],
		tipX: x,
		tipY: y,
		growing: true
	});
	// the click only registers the source; the next step's network seeds the reach (gui.1)
}

function riverSeed(riv) {
	var src = riv.src;
	curveGrow(riv.cv, src.x, src.y, waterSpawnW(src.x, src.y, src.Q), riverSourceC());
}

function riverInit(x, y) {
	sources.length = 0;
	rivers.length = 0;
	riverPickOff();
	riverSpawn(x, y, settings.Q);
}

function riverRemove(i) {
	sources.splice(i, 1);
	rivers.splice(i, 1);
	riverPickOff();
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

function riverGrow(riv, dt) {
	if (!riv.growing) return;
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
	if (dx * dx + dy * dy >= 0.25) {
		curveGrow(cv, riv.tipX, riv.tipY, waterSpawnW(riv.tipX, riv.tipY, riv.src.Q), cv.c[last]);
	}
}

function riverAdvect(cv, bal, v, dt) {
	var n = cv.n;
	if (n < 2) return;
	advArc[0] = 0;
	for (var i = 1; i < n; i++) {
		var dx = cv.xy[2 * i] - cv.xy[2 * i - 2], dy = cv.xy[2 * i + 1] - cv.xy[2 * i - 1];
		advArc[i] = advArc[i - 1] + Math.sqrt(dx * dx + dy * dy);
	}
	for (i = 1; i < n; i++) {
		var s = advArc[i] - v[i] * dt;
		var j = i;
		while (j > 0 && advArc[j - 1] > s) j--;
		var s0 = advArc[j], s1 = j + 1 < n ? advArc[j + 1] : s0;
		var t = s1 > s0 ? Math.min(Math.max((s - s0) / (s1 - s0), 0), 1) : 0;
		var cUp = cv.c[j] + (cv.c[Math.min(j + 1, n - 1)] - cv.c[j]) * t;
		advCn[i] = Math.max(cUp + bal[i] * dt / Math.max(cv.w[i], 1), 0);
	}
	advCn[0] = riverSourceC();
	if (settings.sourceFeed === 'loop') {
		advCn[0] = Math.max(cv.c[n - 1] * v[n - 1] / Math.max(v[0], V_FLOOR), 0);
	}
	for (i = 0; i < n; i++) cv.c[i] = advCn[i];
}

function riverSourceC() {
	if (settings.sourceFeed === 'graded') return settings.c_ref;
	return 0;
}

var neckTick = 0;
var cutScr = null;

function riverCutoff(riv) {
	// necks close at migration speed; a scan every 16 steps cannot miss one
	if ((neckTick++ & 15) !== 0) return;
	var cv = riv.cv;
	if (curveFindNeck(cv, rivNeck) < 0) return;
	var i = rivNeck.i, j = rivNeck.j;
	if (riv.mode === MODE_SHORES) {
		riv.oxbows.push(shoresCutPair(riv, i, j, cv.n));
		// the loop lives as the pair now; this only bridges the medial (and its load)
		if (!cutScr) cutScr = curveMake();
		curveCutRange(cv, i, j, cutScr);
	} else {
		var ob = curveMake();
		riv.oxbows.push(ob);
		curveCutRange(cv, i, j, ob);
	}
}

if (typeof module !== 'undefined') module.exports = {
	sources, rivers, rivPick,
	riverInit, riverSpawn, riverSeed, riverRemove, riverSetQ, riverClick,
	riverPickAt, riverPickOff, riverGrow, riverAdvect, riverSourceC, riverCutoff
};
