// owns: settings panel DOM and the row table
// edit for: control layout, row specs, labels

const MAP_VIEWS = [
	{ value: 'height', label: 'Height' },
	{ value: 'gradient', label: 'Gradient' },
];

// river data views join their own group when flow fields exist
const RIVER_VIEWS = [];

const VIEW_GROUPS = [
	{ label: 'Map', views: MAP_VIEWS },
	{ label: 'River', views: RIVER_VIEWS },
];

const UI = {
	panel: null,
	rows: {},

	// native range: keyboard, touch and screen-reader behavior without custom drag code
	slider(key, spec) {
		const control = document.createElement('div');
		control.className = 'control';
		const row = document.createElement('div');
		row.className = 'row';
		const label = document.createElement('label');
		label.htmlFor = `ctl-${key}`;
		label.textContent = spec.label;
		const output = document.createElement('output');
		output.setAttribute('for', `ctl-${key}`);
		output.className = 'value';
		row.append(label, output);
		const input = document.createElement('input');
		input.type = 'range';
		input.id = `ctl-${key}`;
		input.name = key;
		input.dataset.setting = key;
		input.min = spec.min;
		input.max = spec.max;
		input.step = spec.step;
		input.value = spec.value;
		control.append(row, input);
		if (spec.hint) {
			const hint = document.createElement('p');
			hint.className = 'hint';
			hint.textContent = spec.hint;
			control.append(hint);
		}
		this.rows[key] = { input, output, format: spec.format };
		return control;
	},

	build() {
		const panel = document.createElement('aside');
		panel.id = 'panel';
		panel.className = 'panel';
		panel.setAttribute('aria-label', 'Simulation controls');

		const header = document.createElement('header');
		const title = document.createElement('h1');
		title.textContent = 'River curve';
		const sub = document.createElement('p');
		sub.className = 'sub';
		sub.textContent = 'terrain · shared flow';
		header.append(title, sub);
		panel.append(header);

		const view = document.createElement('section');
		view.className = 'section';
		const viewTitle = document.createElement('h2');
		viewTitle.textContent = 'View';
		view.append(viewTitle);
		const viewRow = document.createElement('div');
		viewRow.className = 'view-row';
		const viewLabel = document.createElement('label');
		viewLabel.htmlFor = 'ctl-view';
		viewLabel.textContent = 'Mode';
		const select = document.createElement('select');
		select.id = 'ctl-view';
		select.name = 'view';
		select.dataset.setting = 'view';
		for (const group of VIEW_GROUPS) {
			if (!group.views.length) continue;
			const optgroup = document.createElement('optgroup');
			optgroup.label = group.label;
			for (const option of group.views) {
				const item = document.createElement('option');
				item.value = option.value;
				item.textContent = option.label;
				optgroup.append(item);
			}
			select.append(optgroup);
		}
		select.value = 'height';
		viewRow.append(viewLabel, select);
		view.append(viewRow);
		const viewHint = document.createElement('p');
		viewHint.className = 'hint';
		viewHint.textContent = 'height shows terrain; gradient shows slope including global tilt';
		view.append(viewHint);
		panel.append(view);
		this.rows.view = { control: select };

		const terrain = document.createElement('section');
		terrain.className = 'section';
		const terrainTitle = document.createElement('h2');
		terrainTitle.textContent = 'Terrain';
		terrain.append(terrainTitle);
		terrain.append(this.slider('noise', {
			label: 'Noise amplitude',
			min: 0,
			max: 0.2,
			step: 0.005,
			value: 0.1,
			format: value => value.toFixed(3),
			hint: 'height range above zero; regenerate to apply',
		}));
		const regenerate = document.createElement('button');
		regenerate.type = 'button';
		regenerate.id = 'regenerate';
		regenerate.textContent = 'Regenerate terrain';
		terrain.append(regenerate);
		panel.append(terrain);

		const slope = document.createElement('section');
		slope.className = 'section';
		const slopeTitle = document.createElement('h2');
		slopeTitle.textContent = 'Slope';
		slope.append(slopeTitle);
		slope.append(this.slider('tilt', {
			label: 'Global tilt',
			min: -0.2,
			max: 0.2,
			step: 0.005,
			value: 0,
			format: value => `${value > 0 ? '+' : ''}${value.toFixed(3)}`,
			hint: 'changes the slope only; terrain heights stay unchanged',
		}));
		panel.append(slope);

		const status = document.createElement('section');
		status.className = 'section status';
		const readout = document.createElement('p');
		readout.textContent = 'fixed seed 7 · 128 × 256 grid';
		status.append(readout);
		panel.append(status);

		this.panel = panel;
		this.rows.regenerate = regenerate;
		document.body.append(panel);
	},

	set(key, value) {
		const row = this.rows[key];
		if (!row) return;
		const control = row.control || row.input;
		control.value = value;
		if (row.output) row.output.textContent = row.format(value);
	},
};

if (typeof module !== 'undefined') module.exports = UI;
