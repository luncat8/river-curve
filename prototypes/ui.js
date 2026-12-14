// owns: settings panel DOM, row specs, and parameter edits
// edit for: control definitions, labels, ranges, and panel presentation

var UI = {
	rows: [
		{ key: 'Q', label: 'Flow · Q', min: 1, max: 200, step: 1, kind: 'range', value: 20, unit: 'm³/s' },
		{ key: 'tilt', label: 'Terrain · global tilt', min: 0, max: 0.1, step: 0.001, kind: 'range', value: 0.025, unit: '' },
		{ key: 'noise', label: 'Terrain · noise amplitude', min: 0, max: 0.2, step: 0.001, kind: 'range', value: 0.08, unit: '' },
		{ key: 'migK', label: 'Bank erosion rate', min: 0, max: 0.3, step: 0.005, kind: 'range', value: 0.1, unit: '' },
		{ key: 'turnMax', label: 'Turn limit', min: 60, max: 200, step: 1, kind: 'range', value: 120, unit: '°' },
		{ key: 'turnMode', label: 'Damping mode', kind: 'select', value: 'elastic', options: [['elastic', 'Elastic'], ['sin', 'Sine'], ['damp+cut', 'Damped + cut']] },
		{ key: 'supply', label: 'Source sediment', kind: 'select', value: 'clear', options: [['clear', 'Clear'], ['graded', 'Graded']] },
		{ key: 'speed', label: 'Steps per frame', min: 1, max: 8, step: 1, kind: 'range', value: 2, unit: '×' },
		{ key: 'view', label: 'Render layer', kind: 'select', value: 'water', options: [['water', 'Water'], ['speed', 'Speed'], ['width', 'Width'], ['suspended', 'Suspended'], ['pressure', 'Pressure']] }
	],
	values: {},
	controls: {},
	panel: null,
	status: null,
	placement: null,
	placementInput: null,
	placementOutput: null,
	placementValue: 20,
	onChange: null,

	init(panel, status, placement) {
		UI.panel = panel;
		UI.status = status;
		UI.placement = placement;
		for (let i = 0; i < UI.rows.length; i++) {
			const row = UI.rows[i];
			UI.values[row.key] = row.value;
		}
		UI.build();
	},

	build() {
		const form = document.createElement('div');
		form.className = 'settings-grid';
		for (let i = 0; i < UI.rows.length; i++) {
			const row = UI.rows[i];
			const label = document.createElement('label');
			label.className = 'setting-row';
			const title = document.createElement('span');
			title.className = 'setting-label';
			title.textContent = row.label;
			label.appendChild(title);
			if (row.kind === 'range') UI.range(label, row);
			else UI.select(label, row);
			form.appendChild(label);
		}
		UI.panel.replaceChildren(form);
		UI.buildPlacement();
	},

	buildPlacement() {
		const label = document.createElement('label');
		label.className = 'placement-control';
		const title = document.createElement('span');
		title.textContent = 'New source · Q';
		const input = document.createElement('input');
		input.type = 'range'; input.min = 1; input.max = 200; input.step = 1; input.value = UI.placementValue;
		const output = document.createElement('output');
		output.textContent = UI.placementValue + ' m³/s';
		input.addEventListener('input', () => {
			UI.setPlacement(Number(input.value));
		});
		UI.placementInput = input;
		UI.placementOutput = output;
		label.append(title, input, output);
		UI.placement.replaceChildren(label);
	},

	range(label, row) {
		const line = document.createElement('span');
		line.className = 'range-line';
		const input = document.createElement('input');
		input.type = 'range'; input.min = row.min; input.max = row.max; input.step = row.step;
		input.value = row.value;
		const output = document.createElement('output');
		output.textContent = UI.format(row, row.value);
		input.addEventListener('input', () => {
			const value = Number(input.value);
			UI.values[row.key] = value;
			if (row.key === 'Q') UI.setPlacement(value);
			output.textContent = UI.format(row, value);
			if (UI.onChange) UI.onChange(row.key, value);
		});
		line.append(input, output);
		label.appendChild(line);
		UI.controls[row.key] = input;
	},

	select(label, row) {
		const select = document.createElement('select');
		for (let i = 0; i < row.options.length; i++) {
			const option = document.createElement('option');
			option.value = row.options[i][0]; option.textContent = row.options[i][1];
			select.appendChild(option);
		}
		select.value = row.value;
		select.addEventListener('change', () => {
			UI.values[row.key] = select.value;
			if (UI.onChange) UI.onChange(row.key, select.value);
		});
		label.appendChild(select);
		UI.controls[row.key] = select;
	},

	format(row, value) {
		const digits = row.step < 0.01 ? 3 : row.step < 1 ? 2 : 0;
		return Number(value).toFixed(digits) + (row.unit ? ' ' + row.unit : '');
	},

	setPlacement(value) {
		UI.placementValue = value;
		UI.placementInput.value = value;
		UI.placementOutput.textContent = value + ' m³/s';
	},

	restoreDefaults() {
		UI.setPlacement(20);
		for (let i = 0; i < UI.rows.length; i++) {
			const row = UI.rows[i], control = UI.controls[row.key];
			UI.values[row.key] = row.value;
			control.value = row.value;
			if (row.kind === 'range') control.dispatchEvent(new Event('input'));
			else control.dispatchEvent(new Event('change'));
		}
	},

	setStatus(text) {
		UI.status.textContent = text;
	},

	setActionState(engine) {
		const button = document.getElementById('engine-action');
		button.textContent = engine === 'shores' ? 'Geometry · shores' : 'Geometry · centerline';
	}
};

if (typeof module !== 'undefined') module.exports = UI;
