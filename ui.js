// owns: 3-column studio DOM, left view sidebar, right IO bar, tabs and control row builders
// edit for: layout panels, tab bar, view list, control row specs

const UI = {
	views: null,
	panel: null,
	ioBar: null,
	tabBar: null,
	tabBody: null,
	tabRoot: null,
	current: null,
	activeTab: '',
	tabs: new Map(),
	tabButtons: new Map(),
	rows: new Map(),
	cmodeButtons: [],
	dials: new Map(),

	mount() {
		if (this.panel) return;
		const canvas = document.getElementById('canv');

		const views = document.createElement('aside');
		views.id = 'views';
		if (canvas && typeof document.body.insertBefore === 'function') {
			document.body.insertBefore(views, canvas);
		} else {
			document.body.appendChild(views);
		}
		this.views = views;

		const panel = document.createElement('aside');
		panel.id = 'panel';

		const ioBar = document.createElement('div');
		ioBar.id = 'ioBar';
		ioBar.className = 'io-bar';
		panel.appendChild(ioBar);

		const tabBar = document.createElement('div');
		tabBar.id = 'tabBar';
		tabBar.className = 'tab-bar';
		panel.appendChild(tabBar);

		const tabBody = document.createElement('div');
		tabBody.id = 'tabBody';
		tabBody.className = 'tab-body';
		panel.appendChild(tabBody);

		document.body.appendChild(panel);
		this.panel = panel;
		this.ioBar = ioBar;
		this.tabBar = tabBar;
		this.tabBody = tabBody;
		this.tabRoot = tabBody;
		this.current = tabBody;
	},

	mountIO(options) {
		const bar = this.ioBar;
		const head = document.createElement('div');
		head.className = 'io-head';
		head.textContent = 'River curve';
		bar.appendChild(head);
		const grid = document.createElement('div');
		grid.className = 'io-grid';
		for (const opt of options) {
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.textContent = opt.label;
			if (opt.title) btn.title = opt.title;
			if (opt.hidden) btn.style.display = 'none';
			if (opt.full) btn.className = 'io-full';
			btn.addEventListener('click', () => {
				if (opt.onClick) opt.onClick(btn);
			});
			grid.appendChild(btn);
			this.rows.set(`io-${opt.id}`, btn);
		}
		bar.appendChild(grid);
	},

	mountViews(spec) {
		const host = this.views;
		const prevRoot = this.tabRoot;
		const prevCur = this.current;
		this.tabRoot = host;
		this.current = host;

		this.segment({
			id: 'map-view',
			label: 'Map',
			value: spec.mapView,
			grid: true,
			options: spec.mapOptions,
			onInput: spec.onMapView,
		});

		const listWrap = document.createElement('div');
		listWrap.className = 'cmode-wrap';
		const head = document.createElement('span');
		head.className = 'segment-label';
		head.textContent = 'River color';
		listWrap.appendChild(head);

		const list = document.createElement('div');
		list.id = 'cmodeList';
		let lastGroup = '';
		const buttons = [];
		for (const item of spec.colorItems) {
			if (item.group !== lastGroup) {
				lastGroup = item.group;
				const g = document.createElement('div');
				g.className = 'cmode-group';
				g.textContent = item.group === 'balance' ? 'Balance (0 R · 1 G · 2 B)' : 'Flow & geometry';
				list.appendChild(g);
			}
			const btn = document.createElement('button');
			btn.type = 'button';
			btn.className = item.id === spec.riverView ? 'cmodeBtn active' : 'cmodeBtn';
			btn.title = spec.desc[item.id] || '';
			if (!btn.dataset) btn.dataset = {};
			btn.dataset.cmode = item.id;
			const sw = document.createElement('span');
			sw.className = `swatch ${item.swatch}`;
			const txt = document.createElement('span');
			txt.textContent = item.label;
			btn.append(sw, txt);
			btn.addEventListener('click', () => {
				this.setColorView(item.id);
				if (spec.onRiverView) spec.onRiverView(item.id);
			});
			const idx = buttons.length;
			btn.addEventListener('keydown', e => {
				const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
				if (!step) return;
				const shown = buttons.filter(b => b.style.display !== 'none');
				const next = shown[(shown.indexOf(btn) + step + shown.length) % shown.length];
				if (!next) return;
				if (typeof e.preventDefault === 'function') e.preventDefault();
				if (typeof next.focus === 'function') next.focus();
				const id = next.dataset.cmode;
				this.setColorView(id);
				if (spec.onRiverView) spec.onRiverView(id);
			});
			buttons.push(btn);
			list.appendChild(btn);
		}
		this.cmodeButtons = buttons;
		this.rows.set('river-view', buttons);
		listWrap.appendChild(list);
		host.appendChild(listWrap);

		const layHead = document.createElement('span');
		layHead.className = 'segment-label layer-head';
		layHead.textContent = 'Layers';
		host.appendChild(layHead);
		const layGrid = document.createElement('div');
		layGrid.className = 'layer-grid';
		for (const l of spec.layers) {
			const row = document.createElement('label');
			row.className = 'layer-check';
			const input = document.createElement('input');
			input.type = 'checkbox';
			input.checked = !!l.value;
			input.addEventListener('change', () => {
				if (spec.onLayer) spec.onLayer(l.id, !!input.checked);
			});
			const span = document.createElement('span');
			span.textContent = l.label;
			row.append(input, span);
			layGrid.appendChild(row);
			this.rows.set(`layer-${l.id}-input`, input);
		}
		host.appendChild(layGrid);

		this.tabRoot = prevRoot;
		this.current = prevCur;
	},

	// shows: which views the active mode offers; describe: its captions
	setColorItems(shows, describe) {
		for (const btn of this.cmodeButtons) {
			const id = btn.dataset.cmode;
			btn.style.display = shows(id) ? '' : 'none';
			btn.title = describe(id);
		}
	},

	setColorView(id) {
		for (const btn of this.cmodeButtons) {
			btn.className = btn.dataset && btn.dataset.cmode === id ? 'cmodeBtn active' : 'cmodeBtn';
		}
	},

	tab(id, label, onSelect) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'tab-btn';
		btn.textContent = label;
		btn.addEventListener('click', () => {
			this.setTab(id);
			if (onSelect) onSelect(id);
		});
		this.tabBar.appendChild(btn);

		const pane = document.createElement('div');
		pane.className = 'tab-pane';
		pane.style.display = 'none';
		this.tabBody.appendChild(pane);

		this.tabs.set(id, pane);
		this.tabButtons.set(id, btn);
		this.tabRoot = pane;
		this.current = pane;
		if (!this.activeTab) this.setTab(id);
		return pane;
	},

	setTab(id) {
		if (!this.tabs.has(id)) return;
		this.activeTab = id;
		for (const [k, pane] of this.tabs.entries()) {
			pane.style.display = k === id ? 'block' : 'none';
		}
		for (const [k, btn] of this.tabButtons.entries()) {
			btn.className = k === id ? 'tab-btn active' : 'tab-btn';
		}
	},

	section(title) {
		const section = document.createElement('section');
		section.className = 'group';
		const heading = document.createElement('h2');
		heading.textContent = title;
		section.appendChild(heading);
		this.tabRoot.appendChild(section);
		this.current = section;
		return section;
	},

	addRow(id, element) {
		this.rows.set(id, element);
		this.current.appendChild(element);
	},

	box(id, className) {
		const el = document.createElement('div');
		el.id = id;
		if (className) el.className = className;
		this.addRow(id, el);
		return el;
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

	setDisabled(id, on) {
		const input = this.rows.get(`${id}-input`);
		if (input) input.disabled = !!on;
		const row = this.rows.get(id);
		if (row && row.tagName === 'LABEL') row.className = on ? 'row disabled' : 'row';
	},

	setSliderValue(id, value) {
		const input = this.rows.get(`${id}-input`);
		if (input) input.value = value;
		const label = this.rows.get(`${id}-value`);
		const format = this.rows.get(`${id}-format`);
		if (label) label.textContent = format ? format(value) : String(value);
	},

	setCheckboxValue(id, checked) {
		const input = this.rows.get(`${id}-input`);
		if (input) input.checked = !!checked;
	},

	setSegmentValue(id, value) {
		const list = this.rows.get(id);
		if (!Array.isArray(list)) return;
		for (const btn of list) {
			btn.className = btn.dataset && btn.dataset.opt === value ? 'active' : '';
		}
	},

	// circular direction/strength control; emits raw dial coordinates so the owning
	// physics module decides the angle and dead-zone mapping
	dial(spec) {
		const row = document.createElement('div');
		row.className = 'dial-row';
		const head = document.createElement('div');
		head.className = 'row-head';
		const name = document.createElement('span');
		name.textContent = spec.label;
		const value = document.createElement('span');
		value.className = 'value';
		head.append(name, value);
		const canvas = document.createElement('canvas');
		canvas.width = 140;
		canvas.height = 140;
		canvas.className = 'dial';
		const state = { thetaDeg: 180, s: 1, dx: 0, dy: 1 };
		const draw = () => {
			const g = canvas.getContext && canvas.getContext('2d');
			if (!g) return;
			const R = 62;
			const dead = (spec.dead || 0) * R / (spec.max || 60);
			g.clearRect(0, 0, 140, 140);
			g.strokeStyle = '#5b7ca8';
			g.lineWidth = 1.5;
			g.beginPath(); g.arc(70, 70, R, 0, 6.2832); g.stroke();
			g.strokeStyle = 'rgba(255,255,255,0.18)';
			g.beginPath(); g.arc(70, 70, dead, 0, 6.2832); g.stroke();
			g.beginPath();
			g.moveTo(70, 8); g.lineTo(70, 132);
			g.moveTo(8, 70); g.lineTo(132, 70);
			g.stroke();
			g.fillStyle = '#9fb6d9';
			g.font = '10px system-ui, sans-serif';
			g.textAlign = 'center';
			g.fillText('0°', 70, 18);
			g.fillText('180°', 70, 131);
			g.fillText('90°', 124, 73);
			g.fillText('270°', 16, 73);
			const dist = state.s > 0 ? dead + state.s * (R - dead) : 0;
			const kx = 70 + state.dx / (state.s || 1) * dist;
			const ky = 70 + state.dy / (state.s || 1) * dist;
			g.strokeStyle = '#ffd75c';
			g.lineWidth = 2;
			g.beginPath(); g.moveTo(70, 70); g.lineTo(kx, ky); g.stroke();
			g.beginPath(); g.arc(state.s > 0 ? kx : 70, state.s > 0 ? ky : 70, 6, 0, 6.2832);
			g.fillStyle = '#ffd75c';
			g.fill();
			g.strokeStyle = '#0b1220';
			g.stroke();
			value.textContent = state.s <= 0 ? 'flat' : `${Math.round(state.thetaDeg)}° · ${Math.round(state.s * 100)}%`;
		};
		let dragging = false;
		const emit = ev => {
			const r = canvas.getBoundingClientRect();
			const k = 140 / (r.width || 140);
			const px = (ev.clientX - r.left) * k - 70;
			const py = (ev.clientY - r.top) * k - 70;
			if (spec.onChange) spec.onChange(px, py);
		};
		canvas.addEventListener('pointerdown', ev => {
			dragging = true;
			if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(ev.pointerId);
			emit(ev);
		});
		canvas.addEventListener('pointermove', ev => { if (dragging) emit(ev); });
		canvas.addEventListener('pointerup', () => { dragging = false; });
		canvas.addEventListener('pointercancel', () => { dragging = false; });
		row.append(head, canvas);
		this.addRow(spec.id, row);
		this.rows.set(`${spec.id}-canvas`, canvas);
		this.rows.set(`${spec.id}-value`, value);
		this.dials.set(spec.id, { state, draw });
		draw();
		return canvas;
	},

	setDial(id, state) {
		const dial = this.dials.get(id);
		if (!dial) return;
		Object.assign(dial.state, state);
		dial.draw();
	},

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
		group.className = spec.grid ? 'segment seg-grid' : 'segment';
		const list = [];
		for (const option of spec.options) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = option.label;
			if (option.primary) button.className = 'primary';
			if (option.title) button.title = option.title;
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
		group.className = spec.grid ? 'segment seg-grid' : 'segment';
		const buttons = [];
		for (const option of spec.options) {
			const button = document.createElement('button');
			button.type = 'button';
			button.textContent = option.label;
			if (!button.dataset) button.dataset = {};
			button.dataset.opt = option.id;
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
