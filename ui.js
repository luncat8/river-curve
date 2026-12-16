// owns: settings panel DOM and the row table
// edit for: controls layout, row specs

const UI = {
	panel: null,
	current: null,
	rows: new Map(),

	mount() {
		if (this.panel) return;
		const panel = document.createElement('aside');
		panel.id = 'panel';
		const title = document.createElement('div');
		title.className = 'panel-title';
		title.textContent = 'River';
		panel.appendChild(title);
		this.panel = panel;
		this.current = panel;
		document.body.appendChild(panel);
	},

	section(title) {
		const section = document.createElement('section');
		const heading = document.createElement('h2');
		heading.textContent = title;
		section.appendChild(heading);
		this.current.appendChild(section);
		this.current = section;
	},

	addRow(id, element) {
		this.rows.set(id, element);
		this.current.appendChild(element);
	},

	slider(spec) {
		const row = document.createElement('label');
		row.className = 'row';
		const head = document.createElement('span');
		head.className = 'row-head';
		const name = document.createElement('span');
		name.textContent = spec.label;
		const value = document.createElement('span');
		value.className = 'value';
		head.append(name, value);
		const input = document.createElement('input');
		input.type = 'range';
		input.min = spec.min;
		input.max = spec.max;
		input.step = spec.step;
		input.value = spec.value;
		const format = spec.format || String;
		value.textContent = format(spec.value);
		input.addEventListener('input', () => {
			const next = Number(input.value);
			value.textContent = format(next);
			if (spec.onInput) spec.onInput(next);
		});
		row.append(head, input);
		this.addRow(spec.id, row);
		this.rows.set(`${spec.id}-input`, input);
		this.rows.set(`${spec.id}-value`, value);
		this.rows.set(`${spec.id}-format`, format);
		return input;
	},

	checkbox(spec) {
		const row = document.createElement('label');
		row.className = 'row check';
		const input = document.createElement('input');
		input.type = 'checkbox';
		input.checked = !!spec.value;
		const name = document.createElement('span');
		name.textContent = spec.label;
		input.addEventListener('change', () => {
			if (spec.onInput) spec.onInput(!!input.checked);
		});
		row.append(input, name);
		this.addRow(spec.id, row);
		this.rows.set(`${spec.id}-input`, input);
		return input;
	},

	// dim and lock a slider row so a disabled control reads as inactive next to its active sibling
	setDisabled(id, on) {
		const input = this.rows.get(`${id}-input`);
		if (input) input.disabled = !!on;
		const row = this.rows.get(id);
		if (row) row.className = on ? 'row disabled' : 'row';
	},

	// write a slider from code: input position and formatted label follow
	setSliderValue(id, value) {
		const input = this.rows.get(`${id}-input`);
		if (input) input.value = value;
		const label = this.rows.get(`${id}-value`);
		const format = this.rows.get(`${id}-format`);
		if (label) label.textContent = format ? format(value) : String(value);
	},

	// a row of push buttons (playback, one-shot actions); each button appends to buttons[] stored under id
	buttons(spec) {
		const row = document.createElement('div');
		row.className = 'segment-row';
		if (spec.label) {
			const label = document.createElement('span');
			label.className = 'segment-label';
			label.textContent = spec.label;
			row.appendChild(label);
		}
		const group = document.createElement('div');
		group.className = 'segment';
		const list = [];
		for (const option of spec.options) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = option.label;
			button.addEventListener('click', () => {
				if (option.onClick) option.onClick(button, list);
			});
			list.push(button);
			group.appendChild(button);
		}
		row.appendChild(group);
		this.addRow(spec.id, row);
		this.rows.set(spec.id, list);
		return list;
	},

	segment(spec) {
		const row = document.createElement('div');
		row.className = 'segment-row';
		const label = document.createElement('span');
		label.className = 'segment-label';
		label.textContent = spec.label;
		const group = document.createElement('div');
		group.className = 'segment';
		const buttons = [];
		for (const option of spec.options) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = option.label;
			button.className = option.id === spec.value ? 'active' : '';
			button.addEventListener('click', () => {
				for (const other of buttons) other.className = other === button ? 'active' : '';
				if (spec.onInput) spec.onInput(option.id);
			});
			buttons.push(button);
			group.appendChild(button);
		}
		row.append(label, group);
		this.addRow(spec.id, row);
		this.rows.set(spec.id, buttons);
		return buttons;
	},
};

if (typeof module !== 'undefined') module.exports = UI;
