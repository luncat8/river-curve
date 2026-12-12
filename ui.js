// owns: the settings panel DOM: rows, sliders, bindings
// edit for: controls layout, row specs

var PANEL_ROWS = [
	{ key: 'simSpeed', label: 'sim speed', min: 0.25, max: 32, step: 0.25, group: 'motion' },
	{ kind: 'actions', group: 'motion' },
	{ key: 'Q', label: 'source Q', min: 0.5, max: 64, step: 0.5, group: 'source' },
	{ key: 'tilt', label: 'tilt', min: 0, max: 4, step: 0.05, group: 'terrain' },
	{ key: 'noiseAmp', label: 'noise', min: 0, max: 0.1, step: 0.005, group: 'terrain' },
	{ key: 'thr_e', label: 'erosion thr', min: 0, max: 2, step: 0.05, group: 'law' },
	{ key: 'thr_d', label: 'deposition thr', min: 0, max: 2, step: 0.05, group: 'law' },
	{ key: 'c_ref', label: 'load scale', min: 0.2, max: 5, step: 0.1, group: 'law' },
	{ key: 'k_m', label: 'migration gain', min: 0, max: 2, step: 0.05, group: 'law' },
	{ key: 'thetaMaxDeg', label: 'turn limit', min: 60, max: 150, step: 5, group: 'law' },
	{ key: 'brake', label: 'tight-angle rule', kind: 'enum', options: ['damp+cut', 'elastic banks', 'sin law'], group: 'law' },
	{ key: 'k_e', label: 'erosion k_e', min: 0, max: 0.2, step: 0.005, group: 'law' },
	{ key: 'k_d', label: 'deposition k_d', min: 0, max: 0.2, step: 0.005, group: 'law' },
	{ key: 'd0', label: 'depth factor', min: 0.2, max: 1, step: 0.05, group: 'physics' },
	{ key: 'sourceFeed', label: 'source feed', kind: 'enum', options: ['loop', 'graded', 'clear'], group: 'mass' },
	{ key: 'mode', label: 'water solver', kind: 'enum', options: ['central line', '2 shores'], group: 'mode' },
	{ key: 'view', label: 'debug view', kind: 'enum', options: ['none', 'v', 'c', 'w'], group: 'view' }
];

function panelBuild(root, actions, onChange) {
	var lastGroup = '';
	function rowFor(row) {
		if (row.group !== lastGroup) {
			lastGroup = row.group;
			var h = document.createElement('h2');
			h.textContent = row.group;
			root.appendChild(h);
		}
		var div = document.createElement('div');
		div.className = 'row';
		root.appendChild(div);
		return div;
	}
	function bindRange(div, row) {
		var lab = document.createElement('label');
		lab.textContent = row.label;
		var input = document.createElement('input');
		input.type = 'range';
		input.min = row.min;
		input.max = row.max;
		input.step = row.step;
		input.value = settings[row.key];
		var valEl = document.createElement('span');
		valEl.className = 'val';
		valEl.textContent = settings[row.key];
		input.oninput = function () {
			settings[row.key] = parseFloat(input.value);
			valEl.textContent = input.value;
			onChange(row.key);
		};
		div.appendChild(lab);
		div.appendChild(input);
		div.appendChild(valEl);
	}
	function bindEnum(div, row) {
		var lab = document.createElement('label');
		lab.textContent = row.label;
		var sel = document.createElement('select');
		for (var i = 0; i < row.options.length; i++) {
			var opt = document.createElement('option');
			opt.value = row.options[i];
			opt.textContent = row.options[i];
			sel.appendChild(opt);
		}
		sel.value = settings[row.key];
		sel.onchange = function () {
			settings[row.key] = sel.value;
			onChange(row.key);
		};
		div.appendChild(lab);
		div.appendChild(sel);
	}
	function bindActions(div) {
		var labels = ['pause', 'step', 'reset'];
		for (var i = 0; i < labels.length; i++) {
			var b = document.createElement('button');
			b.textContent = labels[i];
			b.onclick = actions[labels[i]];
			div.appendChild(b);
		}
	}
	for (var i = 0; i < PANEL_ROWS.length; i++) {
		var row = PANEL_ROWS[i];
		var div = rowFor(row);
		if (row.kind === 'actions') bindActions(div);
		else if (row.kind === 'enum') bindEnum(div, row);
		else bindRange(div, row);
	}
}

if (typeof module !== 'undefined') module.exports = { PANEL_ROWS, panelBuild };
