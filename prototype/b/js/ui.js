// owns: GUI bindings, value labels, pointer spawn/move/remove of the source, hud stats
// edit for: controls, pointer behaviour, labels
var uiEls = {};
var uiCfg = null;
var uiResetCb = null;
var uiLoad0 = 0;
function uiFmt1(v) { return v.toFixed(1); }
function uiFmt2(v) { return v.toFixed(2); }
function uiFmt3(v) { return v.toFixed(3); }
function uiFmt0(v) { return String(Math.round(v)); }
function uiSlider(inId, outId, fmt, onVal) {
	var el = $(inId);
	var out = $(outId);
	uiEls[inId] = el;
	uiEls[outId] = out;
	el.addEventListener('input', function () {
		var v = parseFloat(el.value);
		onVal(v);
		out.textContent = fmt(v);
	});
}
function uiSyncLabels() {
	if (!uiCfg) return;
	uiEls.qVal.textContent = uiFmt1(uiCfg.srcQ);
	uiEls.sVal.textContent = uiFmt3(uiCfg.S);
	uiEls.nVal.textContent = uiFmt2(uiCfg.n);
	uiEls.capVal.textContent = uiFmt1(uiCfg.capExp);
	uiEls.eroVal.textContent = uiFmt2(uiCfg.eroTh);
	uiEls.depVal.textContent = uiFmt2(uiCfg.depTh);
	uiEls.migVal.textContent = uiFmt1(uiCfg.migRate);
	uiEls.thVal.textContent = uiFmt0(uiCfg.thetaMax * 180 / Math.PI) + '°';
	uiEls.spdVal.textContent = uiFmt0(uiCfg.speed);
}
function uiSyncCfgFromRiver() {
	var p = riverParams();
	uiCfg.srcX = p.srcX;
	uiCfg.srcY = p.srcY;
	uiCfg.srcQ = p.srcQ;
}
function uiMarkBaseline() {
	uiLoad0 = riverLoadSum();
}
function uiHud() {
	var el = uiEls.hudEl;
	if (!el) return;
	if (!rvHasSrc) {
		el.textContent = 'no source — click map to spawn';
		return;
	}
	var drift = (hmLedger.eroded - hmLedger.deposited - hmLedger.exported - (riverLoadSum() - uiLoad0)) / Math.max(1, hmLedger.eroded) * 100;
	el.textContent = 'steps ' + rvSteps + ' · cutoffs ' + rvCutoffs + ' · width err ' + rvWidthErrPct.toFixed(1) + '% · drift ' + drift.toFixed(2) + '%';
}
function uiInit(cfg, onReset) {
	uiCfg = cfg;
	uiResetCb = onReset;
	uiSlider('inQ', 'qVal', uiFmt1, function (v) {
		cfg.srcQ = v;
		riverSetQ(v);
	});
	uiSlider('inS', 'sVal', uiFmt3, function (v) {
		cfg.S = v;
		riverSetParams(cfg);
	});
	uiSlider('inN', 'nVal', uiFmt2, function (v) {
		cfg.n = v;
		riverSetParams(cfg);
	});
	uiSlider('inCap', 'capVal', uiFmt1, function (v) {
		cfg.capExp = v;
		riverSetParams(cfg);
	});
	uiSlider('inEro', 'eroVal', uiFmt2, function (v) {
		cfg.eroTh = v;
		riverSetParams(cfg);
	});
	uiSlider('inDep', 'depVal', uiFmt2, function (v) {
		cfg.depTh = v;
		riverSetParams(cfg);
	});
	uiSlider('inMig', 'migVal', uiFmt1, function (v) {
		cfg.migRate = v;
		riverSetParams(cfg);
	});
	uiSlider('inTh', 'thVal', function (v) { return uiFmt0(v) + '°'; }, function (v) {
		cfg.thetaMax = v * Math.PI / 180;
		riverSetParams(cfg);
	});
	uiSlider('inSpd', 'spdVal', uiFmt0, function (v) {
		cfg.speed = v;
	});
	uiEls.viewEl = $('inView');
	uiEls.viewEl.addEventListener('change', function () {
		cfg.view = uiEls.viewEl.value;
	});
	uiEls.tightEl = $('inTight');
	uiEls.tightEl.addEventListener('change', function () {
		cfg.tight = uiEls.tightEl.value;
		riverSetParams(cfg);
	});
	uiEls.resetEl = $('btnReset');
	uiEls.resetEl.addEventListener('click', function () {
		uiResetCb();
		uiSyncCfgFromRiver();
		uiSyncLabels();
	});
	uiEls.hudEl = $('hud');
	uiEls.canvEl = $('canv');
	uiEls.canvEl.addEventListener('pointerdown', function (e) {
		var rect = uiEls.canvEl.getBoundingClientRect();
		var mx = (e.clientX - rect.left) / rect.width * hmW;
		var my = (e.clientY - rect.top) / rect.height * hmH;
		var p = riverParams();
		if (rvHasSrc) {
			var dx = mx - p.srcX;
			var dy = my - p.srcY;
			if (dx * dx + dy * dy < 36) {
				riverClear();
				return;
			}
		}
		riverSetSource(mx, my);
		uiSyncCfgFromRiver();
		uiMarkBaseline();
	});
	uiSyncLabels();
}
if (typeof module !== 'undefined' && module.exports) {
	module.exports = { uiInit: uiInit, uiHud: uiHud };
}
