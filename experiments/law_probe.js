// owns: headless law scenarios -> fixed-key machine log on stdout
// edit for: scenario list, run length, which metrics print
//
// usage: node experiments/law_probe.js [scenario...]
// log: one line per scenario at each checkpoint, key=value, fixed keys, fixed units
//   scenario  name
//   step      step index
//   t         simulated time
//   n         centerline points (grid follows arc length)
//   amp       RMS offset from the inlet-outlet chord, cells
//   sin       sinuosity L / L0
//   w         mean width, cells
//   wStd      width standard deviation, cells
//   v         mean speed / equilibrium speed at this Q
//   speed     mean speed / reference speed at qRef and wRef
//   lamW      meander wavelength / mean width
//   cuts      neck cutoffs taken
//   residual  absolute density-sum ledger residual, cells^2 units
//   drift     |residual| / (eroded + source input)

global.LAW = require('../prototypes/law.js');
var CURVE = require('../prototypes/curve.js');

var SCEN = {
	straight: { q: 20, waves: 0, seed: 0, steps: 8000, supply: 1 },
	mild: { q: 20, waves: 2, seed: 1.5, steps: 30000, supply: 1 },
	strong: { q: 20, waves: 3, seed: 4.0, steps: 30000, supply: 1 },
	lowq: { q: 4, waves: 2, seed: 1.0, steps: 30000, supply: 1 },
	flood: { q: 120, waves: 2, seed: 3.0, steps: 30000, supply: 1 },
	clear: { q: 20, waves: 2, seed: 1.5, steps: 30000, supply: 0 }
};

function run(name, sc) {
	LAW.p.supply = sc.supply;
	var ch = CURVE.channel(40000, sc.q);
	CURVE.initLine(ch, 64, 8, 64, 248, sc.seed, sc.waves);
	var every = Math.max(1, Math.round(sc.steps / 5));
	var t0 = Date.now();
	var rows = [];
	for (var i = 1; i <= sc.steps; i++) {
		CURVE.step(ch);
		if (i % every) continue;
		var s = ch.stat;
		rows.push(line(name, i, ch, s));
	}
	var ms = Date.now() - t0;
	rows.push('scenario=' + name + ' done=1 steps=' + sc.steps + ' ms=' + ms + ' cuts=' + ch.cuts + ' oxbows=' + ch.oxbows.length);
	return rows;
}

function line(name, step, ch, s) {
	return 'scenario=' + name +
		' step=' + step +
		' t=' + s.t.toFixed(0) +
		' n=' + ch.n +
		' amp=' + s.amp.toFixed(2) +
		' sin=' + s.sin.toFixed(2) +
		' w=' + s.wMean.toFixed(2) +
		' wStd=' + s.wStd.toFixed(2) +
		' v=' + s.vMean.toFixed(3) +
		' speed=' + s.speedMean.toFixed(3) +
		' lamW=' + (s.lam && s.wMean > 0 ? (s.lam / s.wMean).toFixed(1) : 'na') +
		' cuts=' + s.cuts +
		' residual=' + s.residual.toExponential(1) +
		' drift=' + s.drift.toExponential(1);
}

var names = process.argv.slice(2);
if (!names.length) names = Object.keys(SCEN);
for (var k = 0; k < names.length; k++) {
	var rows = run(names[k], SCEN[names[k]]);
	for (var r = 0; r < rows.length; r++) console.log(rows[r]);
}
