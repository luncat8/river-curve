// owns: settings panel DOM, row table, source list and wiring of control handlers through uiHooks
// edit for: controls layout, row specs, source list, button actions
const UI = {
	rows: [],
	create(panel, river, render, hooks) {
		const ui = {
			panel: panel,
			river: river,
			render: render,
			hooks: hooks,
			refs: {},
			rows: [],
			sourceRows: null,
			status: null,
		};
		UI.build(ui);
		return ui;
	},
	row(ui, parent, spec) {
		const row = document.createElement('div');
		row.className = 'row' + (spec.wide ? ' wide' : '');
		const label = document.createElement('label');
		label.textContent = spec.label;
		label.htmlFor = 'ctl-' + spec.key;
		row.appendChild(label);
		if (spec.kind === 'range') {
			const out = document.createElement('output');
			const input = document.createElement('input');
			input.type = 'range';
			input.id = 'ctl-' + spec.key;
			input.min = spec.min;
			input.max = spec.max;
			input.step = spec.step;
			input.value = spec.get();
			out.textContent = spec.fmt ? spec.fmt(Number(input.value)) : input.value;
			input.addEventListener('input', () => {
				const v = Number(input.value);
				spec.set(v);
				out.textContent = spec.fmt ? spec.fmt(v) : String(v);
				if (spec.apply) spec.apply(v);
				if (ui.hooks.change) ui.hooks.change(spec.key, v);
			});
			row.appendChild(out);
			row.appendChild(input);
			ui.refs[spec.key] = { input: input, out: out, spec: spec };
		} else if (spec.kind === 'select') {
			const sel = document.createElement('select');
			sel.id = 'ctl-' + spec.key;
			for (let i = 0; i < spec.options.length; i++) {
				const o = spec.options[i];
				const opt = document.createElement('option');
				opt.value = o.value;
				opt.textContent = o.label;
				sel.appendChild(opt);
			}
			sel.value = spec.get();
			sel.addEventListener('change', () => {
				spec.set(sel.value);
				if (spec.apply) spec.apply(sel.value);
				if (ui.hooks.change) ui.hooks.change(spec.key, sel.value);
			});
			row.appendChild(sel);
			ui.refs[spec.key] = { input: sel, spec: spec };
		} else if (spec.kind === 'check') {
			const cb = document.createElement('input');
			cb.type = 'checkbox';
			cb.id = 'ctl-' + spec.key;
			cb.checked = !!spec.get();
			cb.addEventListener('change', () => {
				spec.set(cb.checked);
				if (spec.apply) spec.apply(cb.checked);
				if (ui.hooks.change) ui.hooks.change(spec.key, cb.checked);
			});
			row.className = 'check';
			label.htmlFor = 'ctl-' + spec.key;
			row.appendChild(label);
			row.appendChild(cb);
			ui.refs[spec.key] = { input: cb, spec: spec };
		}
		parent.appendChild(row);
		ui.rows.push({ row: row, spec: spec });
		return row;
	},
	section(ui, title) {
		const h = document.createElement('h2');
		h.textContent = title;
		ui.panel.appendChild(h);
	},
	build(ui) {
		const panel = ui.panel;
		const river = ui.river;
		const P = river.P;
		panel.innerHTML = '';
		const h1 = document.createElement('h1');
		h1.textContent = 'river curve';
		panel.appendChild(h1);

		const buttons = document.createElement('div');
		buttons.className = 'buttons';
		const pauseBtn = document.createElement('button');
		pauseBtn.className = 'primary';
		pauseBtn.textContent = 'Pause';
		pauseBtn.addEventListener('click', () => {
			P.paused = !P.paused;
			UI.syncButtons(ui);
			if (ui.hooks.change) ui.hooks.change('paused', P.paused);
		});
		const stepBtn = document.createElement('button');
		stepBtn.textContent = 'Step';
		stepBtn.addEventListener('click', () => { if (ui.hooks.step) ui.hooks.step(); });
		const resetBtn = document.createElement('button');
		resetBtn.textContent = 'Reset';
		resetBtn.addEventListener('click', () => { if (ui.hooks.reset) ui.hooks.reset(); UI.refreshSources(ui); UI.syncInputs(ui); });
		buttons.appendChild(pauseBtn);
		buttons.appendChild(stepBtn);
		buttons.appendChild(resetBtn);
		panel.appendChild(buttons);
		ui.refs.paused = { input: pauseBtn, spec: { kind: 'button' } };
		ui.refs.step = { input: stepBtn, spec: { kind: 'button' } };
		ui.refs.reset = { input: resetBtn, spec: { kind: 'button' } };

		UI.section(ui, 'Mode and view');
		UI.row(ui, panel, {
			key: 'mode', label: 'Water solver mode', kind: 'select',
			options: [
				{ value: 'centerline', label: 'central-line' },
				{ value: 'shores', label: 'two shores' },
				{ value: 'gas', label: 'gas pressure P1' },
				{ value: 'body', label: 'water body + extracted shores' },
				{ value: 'spline', label: 'spline flow path + contour-derived shores' },
			],
			get: () => P.mode, set: v => { P.mode = v; },
			apply: v => { if (ui.hooks.mode) ui.hooks.mode(v); },
		});
		UI.row(ui, panel, {
			key: 'view', label: 'Debug view', kind: 'select',
			options: [
				{ value: 'speed', label: 'water speed' },
				{ value: 'sediment', label: 'suspended sediment' },
				{ value: 'width', label: 'width' },
				{ value: 'Q', label: 'Q' },
				{ value: 'slope', label: 'slope S' },
				{ value: 'pressure', label: 'pressure' },
			],
			get: () => P.view, set: v => { P.view = v; },
		});

		UI.section(ui, 'Sources');
		const srcBox = document.createElement('div');
		srcBox.id = 'sources';
		panel.appendChild(srcBox);
		ui.sourceRows = srcBox;
		UI.refreshSources(ui);
		const hint = document.createElement('p');
		hint.className = 'hint';
		hint.textContent = 'Click the map to add a source; right-click a source to remove. Drag moves it.';
		panel.appendChild(hint);

		UI.section(ui, 'Simulation');
		UI.row(ui, panel, {
			key: 'speed', label: 'Simulation speed', kind: 'range', min: 0.1, max: 4, step: 0.1,
			get: () => P.speed, set: v => { P.speed = v; }, fmt: v => v.toFixed(1) + '×',
		});
		UI.row(ui, panel, {
			key: 'migration', label: 'Migration rate', kind: 'range', min: 0, max: 1, step: 0.01,
			get: () => P.migration, set: v => { P.migration = v; }, fmt: v => v.toFixed(2),
		});
		UI.row(ui, panel, {
			key: 'tightenRule', label: 'Tight-angle rule', kind: 'select',
			options: [
				{ value: 'elastic', label: 'Elastic banks' },
				{ value: 'sin', label: 'Sin law' },
				{ value: 'dampcut', label: 'Damp+cut' },
			],
			get: () => P.tightenRule, set: v => { P.tightenRule = v; },
		});
		UI.row(ui, panel, {
			key: 'elasticLimit', label: 'Elastic limit', kind: 'range', min: 30, max: 180, step: 5,
			get: () => P.elasticLimit, set: v => { P.elasticLimit = v; }, fmt: v => v.toFixed(0) + '°',
		});
		UI.row(ui, panel, {
			key: 'sedimentFeed', label: 'Source sediment', kind: 'select',
			options: [
				{ value: 'clear', label: 'clear' },
				{ value: 'recycle', label: 'Recycle sink sediment to sources' },
			],
			get: () => P.sedimentFeed, set: v => { P.sedimentFeed = v; },
		});

		UI.section(ui, 'Hydraulics');
		UI.row(ui, panel, {
			key: 'roughness', label: 'Roughness n', kind: 'range', min: 0.01, max: 0.12, step: 0.005,
			get: () => P.roughness, set: v => { P.roughness = v; }, fmt: v => v.toFixed(3),
		});
		UI.row(ui, panel, {
			key: 'thrErode', label: 'Erosion threshold', kind: 'range', min: 0, max: 12, step: 0.25,
			get: () => P.thrErode, set: v => { P.thrErode = v; }, fmt: v => v.toFixed(2),
		});
		UI.row(ui, panel, {
			key: 'thrDeposit', label: 'Deposition threshold', kind: 'range', min: 0, max: 2, step: 0.05,
			get: () => P.thrDeposit, set: v => { P.thrDeposit = v; }, fmt: v => v.toFixed(2),
		});
		UI.row(ui, panel, {
			key: 'capacityA', label: 'Capacity a', kind: 'range', min: 0, max: 2, step: 0.05,
			get: () => P.capacityA, set: v => { P.capacityA = v; }, fmt: v => v.toFixed(2),
		});
		UI.row(ui, panel, {
			key: 'capacityK', label: 'Capacity exponent k', kind: 'range', min: 0.5, max: 3, step: 0.05,
			get: () => P.capacityK, set: v => { P.capacityK = v; }, fmt: v => v.toFixed(2),
		});

		UI.section(ui, 'Terrain');
		UI.row(ui, panel, {
			key: 'tilt', label: 'Global tilt', kind: 'range', min: 0, max: 6, step: 0.1,
			get: () => P.tilt, set: v => { P.tilt = v; }, fmt: v => v.toFixed(1),
		});
		UI.row(ui, panel, {
			key: 'noiseAmp', label: 'Noise amplitude', kind: 'range', min: 0, max: 0.3, step: 0.01,
			get: () => P.noiseAmp, set: v => { P.noiseAmp = v; }, fmt: v => v.toFixed(2),
		});
		UI.row(ui, panel, {
			key: 'seed', label: 'Seed', kind: 'range', min: 1, max: 999, step: 1,
			get: () => P.seed, set: v => { P.seed = Math.round(v); }, fmt: v => v.toFixed(0),
		});

		UI.section(ui, 'Erosion');
		UI.row(ui, panel, {
			key: 'erosionShore', label: 'Shore erosion', kind: 'check',
			get: () => P.erosionShore, set: v => { P.erosionShore = v; },
		});
		UI.row(ui, panel, {
			key: 'erosionBed', label: 'Bed erosion (dynamic E1)', kind: 'check',
			get: () => P.erosionBed, set: v => { P.erosionBed = v; },
		});
		const note = document.createElement('p');
		note.className = 'hint';
		note.textContent = 'Dynamic bed E1 is deferred; bed incision is disabled in fixed-bed mode.';
		panel.appendChild(note);

		UI.section(ui, 'Status');
		const status = document.createElement('div');
		status.className = 'hint';
		status.id = 'status';
		panel.appendChild(status);
		ui.status = status;
		UI.syncButtons(ui);
	},
	syncButtons(ui) {
		const P = ui.river.P;
		if (ui.refs.paused) ui.refs.paused.input.textContent = P.paused ? 'Resume' : 'Pause';
	},
	syncInputs(ui) {
		const P = ui.river.P;
		for (let i = 0; i < ui.rows.length; i++) {
			const item = ui.rows[i];
			const spec = item.spec;
			const ref = ui.refs[spec.key];
			if (!ref) continue;
			const input = ref.input;
			if (spec.kind === 'range') {
				input.value = spec.get();
				if (ref.out) ref.out.textContent = spec.fmt ? spec.fmt(Number(input.value)) : input.value;
			} else if (spec.kind === 'select') {
				input.value = spec.get();
			} else if (spec.kind === 'check') {
				input.checked = !!spec.get();
			}
		}
		if (ui.refs.seed) {
			ui.refs.seed.input.value = P.seed;
			if (ui.refs.seed.out) ui.refs.seed.out.textContent = String(P.seed);
		}
		UI.syncButtons(ui);
	},
	// source list rows: selected source gets a nearby Q slider updating it live
	refreshSources(ui) {
		const box = ui.sourceRows;
		if (!box) return;
		const river = ui.river;
		const sources = river.sources;
		box.innerHTML = '';
		if (sources.length === 0) {
			const p = document.createElement('p');
			p.className = 'hint';
			p.textContent = 'No sources. Click the map to add one.';
			box.appendChild(p);
			return;
		}
		for (let i = 0; i < sources.length; i++) {
			const s = sources[i];
			const wrap = document.createElement('div');
			wrap.className = 'row wide';
			const head = document.createElement('div');
			head.className = 'check';
			const sel = document.createElement('button');
			sel.textContent = (s.id === ui.render.selectedId ? '● ' : '○ ') + 'Source #' + s.id;
			sel.addEventListener('click', () => {
				ui.render.selectedId = s.id;
				if (ui.hooks.selectSource) ui.hooks.selectSource(s.id);
				UI.refreshSources(ui);
			});
			const del = document.createElement('button');
			del.textContent = 'Remove';
			del.addEventListener('click', () => {
				if (ui.hooks.removeSource) ui.hooks.removeSource(s.id);
				UI.refreshSources(ui);
			});
			head.appendChild(sel);
			head.appendChild(del);
			wrap.appendChild(head);
			const row = document.createElement('div');
			row.className = 'row';
			const lab = document.createElement('label');
			lab.textContent = 'Q';
			const out = document.createElement('output');
			out.textContent = s.Q.toFixed(1);
			const range = document.createElement('input');
			range.type = 'range';
			range.min = 0;
			range.max = 60;
			range.step = 0.5;
			range.value = s.Q;
			range.addEventListener('input', () => {
				const v = Number(range.value);
				s.Q = v;
				out.textContent = v.toFixed(1);
				if (v > 0) RIVER.releasePending(river);
			});
			row.appendChild(lab);
			row.appendChild(out);
			row.appendChild(range);
			wrap.appendChild(row);
			box.appendChild(wrap);
		}
	},
	updateStatus(ui, river, render) {
		const L = river.ledger;
		const st = ui.status;
		if (!st) return;
		st.textContent =
			'steps ' + river.steps +
			' · fps ' + render.metrics.fps.toFixed(0) +
			' · step ' + render.metrics.msStep.toFixed(2) + ' ms' +
			' · Q in/out ' + L.qIn.toFixed(2) + '/' + L.qOut.toFixed(2) +
			' · w ' + L.wMean.toFixed(2) +
			' · excess ' + L.wExcess.toFixed(2) +
			' · drift ' + (L.drift < 0 ? 'n/a' : (L.drift * 100).toFixed(3) + '%');
	},
};

if (typeof module !== 'undefined' && module.exports) module.exports = UI;
