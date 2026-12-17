// owns: lazy 3D glass sidebar controls populated inside the host container only while the glass view is mounted
// edit for: mode selector, sun/material/mercury slider specs, layer toggles, timing readout formatting

const GLASS_PANEL = {
	MODES: [
		{ id: 'live', label: 'live' },
		{ id: 'gallery1', label: '1' },
		{ id: 'gallery4', label: '4' },
		{ id: 'gallery32', label: '32' },
	],

	SLIDERS: [
		{ key: 'sunAzimuth', label: 'Sun azimuth', min: -Math.PI, max: Math.PI, step: 0.05, format: v => `${Math.round((v * 180) / Math.PI)}°` },
		{ key: 'sunElevation', label: 'Sun elevation', min: 0.12, max: 1.48, step: 0.03, format: v => `${Math.round((v * 180) / Math.PI)}°` },
		{ key: 'sunIntensity', label: 'Sun intensity', min: 0, max: 2.0, step: 0.05, format: v => v.toFixed(2) },
		{ key: 'ior', label: 'Glass IOR', min: 1.0, max: 2.0, step: 0.01, format: v => v.toFixed(2) },
		{ key: 'wall', label: 'Wall thickness', min: 0, max: 0.25, step: 0.005, format: v => v.toFixed(3) },
		{ key: 'density', label: 'Absorption', min: 0, max: 4.0, step: 0.05, format: v => v.toFixed(2) },
		{ key: 'iridescence', label: 'Iridescence', min: 0, max: 1.2, step: 0.05, format: v => v.toFixed(2) },
		{ key: 'dispersion', label: 'Dispersion', min: 0, max: 1.0, step: 0.05, format: v => v.toFixed(2) },
		{ key: 'layers', label: 'Crossings', min: 0, max: 8, step: 1, format: v => String(Math.round(v)) },
		{ key: 'mercuryF0', label: 'Mercury F0', min: 0.55, max: 0.85, step: 0.01, format: v => v.toFixed(2) },
		{ key: 'waterAbsorption', label: 'Water absorb', min: 0, max: 8.0, step: 0.1, format: v => v.toFixed(1) },
	],

	el(tag, cls, text) {
		const node = document.createElement(tag);
		if (cls) node.className = cls;
		if (text !== undefined) node.textContent = text;
		return node;
	},

	mount(host, params, callbacks) {
		if (!host || typeof document === 'undefined') return null;
		host.textContent = '';
		host.hidden = false;

		const modeHead = GLASS_PANEL.el('div', 'seg-head');
		modeHead.append(GLASS_PANEL.el('span', 'seg-label', 'Stage'), GLASS_PANEL.el('span', 'seg-sub', 'live · gallery'));
		const seg = GLASS_PANEL.el('div', 'seg');
		seg.setAttribute('role', 'group');
		seg.setAttribute('aria-label', 'Glass stage');
		seg.style.gridTemplateColumns = 'repeat(4, minmax(0, 1fr))';
		const modeBtns = new Map();
		for (let i = 0; i < GLASS_PANEL.MODES.length; i++) {
			const m = GLASS_PANEL.MODES[i];
			const btn = GLASS_PANEL.el('button', 'seg-btn', m.label);
			btn.type = 'button';
			btn.addEventListener('click', () => {
				callbacks.onMode(m.id);
				sync();
			});
			seg.appendChild(btn);
			modeBtns.set(m.id, btn);
		}
		const modeWrap = document.createElement('div');
		modeWrap.append(modeHead, seg);
		host.appendChild(modeWrap);

		const actRow = GLASS_PANEL.el('div', 'grid-2');
		const resetBtn = GLASS_PANEL.el('button', 'btn', 'reset camera');
		resetBtn.type = 'button';
		resetBtn.addEventListener('click', callbacks.onResetCamera);
		const iridBtn = GLASS_PANEL.el('button', 'toggle');
		iridBtn.type = 'button';
		iridBtn.append(GLASS_PANEL.el('span', 'toggle-dot'), document.createTextNode('thin film'));
		let savedIrid = params.iridescence > 0 ? params.iridescence : 0.55;
		iridBtn.addEventListener('click', () => {
			if (params.iridescence > 0) {
				savedIrid = params.iridescence;
				callbacks.onParam('iridescence', 0);
			} else {
				callbacks.onParam('iridescence', savedIrid);
			}
			sync();
		});
		actRow.append(resetBtn, iridBtn);
		host.appendChild(actRow);

		const sliders = [];
		for (let i = 0; i < GLASS_PANEL.SLIDERS.length; i++) {
			const spec = GLASS_PANEL.SLIDERS[i];
			const row = GLASS_PANEL.el('label', 'slider-row');
			const head = GLASS_PANEL.el('span', 'slider-head');
			const lbl = GLASS_PANEL.el('span', 'slider-label', spec.label);
			const val = GLASS_PANEL.el('span', 'slider-val');
			head.append(lbl, val);
			const input = document.createElement('input');
			input.type = 'range';
			input.className = 'slider';
			input.min = String(spec.min);
			input.max = String(spec.max);
			input.step = String(spec.step);
			input.addEventListener('input', () => {
				callbacks.onParam(spec.key, Number(input.value));
				sync();
			});
			row.append(head, input);
			host.appendChild(row);
			sliders.push({ spec, input, val });
		}

		const note = GLASS_PANEL.el('p', 'note', 'Drag to orbit · wheel to dolly · simulation stays read-only.');
		const timing = GLASS_PANEL.el('p', 'note', '');
		host.append(note, timing);
		let lastTimingAt = 0;

		function sync() {
			for (const [id, btn] of modeBtns) {
				const on = params.mode === id;
				btn.classList.toggle('is-on', on);
				btn.setAttribute('aria-pressed', on ? 'true' : 'false');
			}
			const irOn = params.iridescence > 0;
			iridBtn.classList.toggle('is-on', irOn);
			iridBtn.setAttribute('aria-pressed', irOn ? 'true' : 'false');
			for (let i = 0; i < sliders.length; i++) {
				const { spec, input, val } = sliders[i];
				const v = params[spec.key];
				const pct = Math.max(0, Math.min(100, ((v - spec.min) / (spec.max - spec.min)) * 100));
				input.value = String(v);
				input.style.setProperty('--p', `${pct}%`);
				val.textContent = spec.format(v);
			}
		}

		function setTiming(now, buildMs, submitMs, shells, wet) {
			if (now - lastTimingAt < 350) return;
			lastTimingAt = now;
			timing.textContent = `CPU build ${buildMs.toFixed(2)} ms · submit ${submitMs.toFixed(2)} ms · shells ${shells} · wet ${wet}`;
		}

		function unmount() {
			host.textContent = '';
			host.hidden = true;
		}

		sync();
		return { sync, setTiming, unmount };
	},
};

if (typeof window !== 'undefined') window.GLASS_PANEL = GLASS_PANEL;
if (typeof module !== 'undefined') module.exports = GLASS_PANEL;
