// owns: rivers, sources, Q, growth, load advection, sourceFeed, oxbows
// edit for: source handling, growth steering, advection, cutoffs

var river = {
	cv: null,
	oxbows: [],
	tipX: 0,
	tipY: 0,
	growing: false
};

var rivGrad = { x: 0, y: 0 };
var rivNeck = { i: -1, j: -1 };
var advArc = new Float32Array(CURVE_CAP);
var advCn = new Float32Array(CURVE_CAP);

function riverInit(x, y) {
	river.cv = curveMake();
	river.oxbows.length = 0;
	river.tipX = x;
	river.tipY = y;
	river.growing = true;
	curveGrow(river.cv, x, y, waterSpawnW(x, y, settings.Q), riverSourceC());
}

function riverSourceC() {
	if (settings.sourceFeed === 'graded') return settings.c_ref;
	return 0;
}

function riverGrow(dt) {
	if (!river.growing) return;
	var cv = river.cv;
	mapGrad(river.tipX, river.tipY, rivGrad);
	var sx = rivGrad.x, sy = rivGrad.y - S_REF * settings.tilt;
	var sl = Math.sqrt(sx * sx + sy * sy) || 1;
	river.tipX += -sx / sl * 30 * dt;
	river.tipY += -sy / sl * 30 * dt;
	if (river.tipX < 1 || river.tipX > MAPW - 2 || river.tipY < 1 || river.tipY > MAPH - 2) {
		river.growing = false;
		return;
	}
	var last = cv.n - 1;
	var dx = river.tipX - cv.xy[2 * last], dy = river.tipY - cv.xy[2 * last + 1];
	if (dx * dx + dy * dy >= 0.25) {
		curveGrow(cv, river.tipX, river.tipY, waterSpawnW(river.tipX, river.tipY, settings.Q), cv.c[last]);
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

var neckTick = 0;

function riverCutoff(cv) {
	// necks close at migration speed; a scan every 16 steps cannot miss one
	if ((neckTick++ & 15) !== 0) return;
	if (curveFindNeck(cv, rivNeck) < 0) return;
	var ob = curveMake();
	river.oxbows.push(ob);
	curveCutRange(cv, rivNeck.i, rivNeck.j, ob);
}

if (typeof module !== 'undefined') module.exports = { river, riverInit, riverGrow, riverAdvect, riverCutoff };
