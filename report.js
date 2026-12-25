// owns: compact plain-text reports, clipboard copy/paste and report parsing into river snapshots
// edit for: report fields, formatting, clipboard copy/paste, report parser

const REPORT = {
	// fixed-precision number without trailing zeros on integers
	num(value, digits) {
		if (!Number.isFinite(value)) return String(value);
		return Number(value).toFixed(digits);
	},

	// settings snapshot: one key=value line per section, no JSON punctuation
	settings(state) {
		const lines = [];
		lines.push(`sim speed=${state.speed} paused=${state.paused} steps=${state.steps} dt=${state.dt}`);
		const sizeStr = state.nx > 0 && state.ny > 0 ? ` size=${state.nx}x${state.ny}` : '';
		lines.push(`world scene=${state.scene}${sizeStr} seed=${state.seed} noise=${state.noise.toFixed(2)} noiseScale=${state.noiseScale > 0 ? state.noiseScale : 16} wrapX=${state.wrapX ? 1 : 0} wrapY=${state.wrapY ? 1 : 0} tilt=${state.tilt.toFixed(2)} depth=${state.depth.toFixed(3)} sourceDrop=${state.sourceDrop}`);
		lines.push(`river q=${state.q.toFixed(3)} n=${state.roughness.toFixed(2)} erode=${state.erodeRate.toFixed(3)} bendX=${state.bendScale} depositTurn=${state.depositTurn.toFixed(3)} curvKnee=${state.curvKnee.toFixed(3)} curvScale=${state.curvScale.toFixed(3)} source=${state.sourceSediment.toFixed(2)} loop=${state.recycle ? 1 : 0} cap=${state.capacity.toFixed(2)} deposit=${state.depositRate.toExponential(1)}`);
		if (state.collapseLen !== undefined) {
			lines.push(`loops len=${state.collapseLen} merge=${state.collapseMerge} rad=${state.collapseRadius} dryOnly=${state.shrinkDryOnly ? 1 : 0} shrink=${state.shrinkRate} byDt=${state.shrinkByDt ? 1 : 0} shrinkMax=${state.shrinkMax} linger=${state.collapseLinger} kinkGuard=${state.closedKinkGuard ? 1 : 0} kinkScale=${state.closedKinkScale} widthEase=${state.widthSeedBlend}`);
		}
		lines.push(`views map=${state.mapView} river=${state.riverView}`);
		return lines.join('\n');
	},

	appendPath(lines, index, samples) {
		const xs = [];
		const ys = [];
		const ws = [];
		const vs = [];
		for (let i = 0; i < samples.length; i++) {
			const s = samples[i];
			xs.push(s.x.toFixed(2));
			ys.push(s.y.toFixed(2));
			ws.push(s.w.toFixed(1));
			vs.push(s.speed.toFixed(3));
		}
		lines.push(`series#${index} x=${xs.join(' ')}`);
		lines.push(`series#${index} y=${ys.join(' ')}`);
		lines.push(`series#${index} w=${ws.join(' ')}`);
		lines.push(`series#${index} v=${vs.join(' ')}`);
	},

	// river snapshot: summary line, then fixed keys and compact per-section series.
	// The viewer also draws retired remnants, so the copied geometry includes those paths.
	river(map, river) {
		const all = river && river.reaches ? river.reaches : [];
		const reaches = [];
		for (let r = 0; r < all.length; r++) reaches.push(all[r]);
		const remnants = river && river.remnants ? river.remnants : [];
		const reach = reaches[0];
		if (!reach) {
			if (!remnants.length) return 'river: none';
			const lines = [`river reaches=0 open=0 closed=0 remnants=${remnants.length} paths=${remnants.length}`];
			for (let r = 0; r < remnants.length; r++) {
				lines.push(`reach r=${r} remnant samples=${remnants[r].samples.length}`);
				REPORT.appendPath(lines, r, remnants[r].samples);
			}
			return lines.join('\n');
		}
		const samples = reach.samples;
		const n = samples.length;
		const lines = [];
		let closedCount = 0;
		for (let r = 0; r < reaches.length; r++) if (reaches[r].closed) closedCount++;
		let wSum = 0;
		let wMax = 0;
		let vSum = 0;
		let loadSum = 0;
		let kMax = 0;
		let slopeSum = 0;
		let q0 = 0;
		const w = [];
		const v = [];
		const load = [];
		const kappa = [];
		const slope = [];
		const saturation = [];
		const lag = [];
		const migration = [];
		const xs = [];
		const ys = [];
		let bankExcess = -Infinity;
		let bothMaxAdvance = 0;
		let bankCostSum = 0;
		for (let i = 0; i < n; i++) {
			const s = samples[i];
			xs.push(s.x.toFixed(2));
			ys.push(s.y.toFixed(2));
			wSum += s.w;
			if (s.w > wMax) wMax = s.w;
			vSum += s.speed;
			loadSum += s.load;
			if (Math.abs(s.kappa) > kMax) kMax = Math.abs(s.kappa);
			slopeSum += s.slope;
			if (i === 0) q0 = s.q;
			w.push(s.w.toFixed(1));
			v.push(s.speed.toFixed(3));
			load.push(s.load.toFixed(2));
			kappa.push(s.kappa.toFixed(3));
			slope.push(s.slope.toExponential(1));
			const span = typeof WATER !== 'undefined' ? WATER.sectionLength(samples, i) : 0;
			saturation.push((typeof LAW !== 'undefined' ? LAW.saturation(s.load, span, s.q) : 0).toFixed(2));
			lag.push((s.kappaLag || 0).toFixed(3));
			migration.push(((s.dnL - s.dnR) * 0.5 || 0).toExponential(1));
			if (typeof WATER !== 'undefined' && s.dnL >= WATER.DN_MAX * 0.99 && s.dnR >= WATER.DN_MAX * 0.99) bothMaxAdvance++;
			if (typeof MAP === 'undefined') continue;
			const wl = MAP.storedWl(s);
			for (const outer of [s.fpOutL, s.fpOutR]) {
				if (!outer) continue;
				for (let k = 0; k < outer.n; k++) bankCostSum += MAP.advanceCost(map, outer.cells[k], wl, outer.cov[k]);
			}
			if (typeof WATER === 'undefined') continue;
			for (const fp of [s.fpInL, s.fpInR]) {
				if (!fp) continue;
				for (let k = 0; k < fp.n; k++) {
					const cell = fp.cells[k];
					bankExcess = Math.max(bankExcess, map.heights[cell] - WATER.depositTarget(map, s, fp, cell));
				}
			}
		}
		const count = Math.max(1, n);
		lines.push(`river samples=${n} q0=${q0.toFixed(3)} wMean=${(wSum / count).toFixed(2)} wMax=${wMax.toFixed(1)} vMean=${(vSum / count).toFixed(3)} loadSum=${loadSum.toFixed(3)} kappaMax=${kMax.toFixed(3)} slopeMean=${(slopeSum / count).toExponential(1)}`);
		lines.push(`river reaches=${reaches.length} open=${reaches.length - closedCount} closed=${closedCount} remnants=${remnants.length} paths=${reaches.length + remnants.length}`);
		lines.push(`reach r=0 ${reach.closed ? 'closed' : 'open'} samples=${n} dock=${reach.dock && reach.dock.to >= 0 ? reach.dock.to : 'none'}`);
		if (typeof WATER !== 'undefined' && WATER.ledgerReconcile) {
			const led = WATER.ledgerReconcile(map, river);
			lines.push(`ledger eroded=${led.eroded.toFixed(1)} deposited=${led.deposited.toFixed(1)} exported=${led.exported.toFixed(1)} drifted=${led.terrainDelta.toFixed(1)} drift=${led.drift.toExponential(1)}`);
		}
		lines.push(`series x=${xs.join(' ')}`);
		lines.push(`series y=${ys.join(' ')}`);
		lines.push(`series w=${w.join(' ')}`);
		lines.push(`series v=${v.join(' ')}`);
		lines.push(`series load=${load.join(' ')}`);
		lines.push(`series kappa=${kappa.join(' ')}`);
		lines.push(`series slope=${slope.join(' ')}`);
		lines.push(`series saturation=${saturation.join(' ')}`);
		lines.push(`series kappaLag=${lag.join(' ')}`);
		lines.push(`series migration=${migration.join(' ')}`);
		lines.push(`terrain innerAboveOutwardNeighborMax=${Number.isFinite(bankExcess) ? bankExcess.toExponential(2) : 'none'} (current terrain, not deposit history)`);
		lines.push(`exchange bothBanksNearAdvanceCap=${bothMaxAdvance}/${n} meanBankCost=${(bankCostSum / (2 * count)).toExponential(2)} (last-step displacement; current footprints)`);
		for (let r = 1; r < reaches.length; r++) {
			const path = reaches[r];
			const dock = path.dock;
			const kind = path.closed ? 'closed' : 'open';
			let q0 = 0;
			if (path.samples.length) q0 = path.samples[0].q;
			lines.push(`reach r=${r} ${kind} samples=${path.samples.length} dock=${dock && dock.to >= 0 ? dock.to : 'none'} q0=${q0.toFixed(3)}`);
			REPORT.appendPath(lines, r, path.samples);
		}
		for (let r = 0; r < remnants.length; r++) {
			const index = reaches.length + r;
			lines.push(`reach r=${index} remnant samples=${remnants[r].samples.length}`);
			REPORT.appendPath(lines, index, remnants[r].samples);
		}
		return lines.join('\n');
	},

	// synchronous textarea fallback for file:// windows without the async clipboard API
	copyFallback(text) {
		if (typeof document === 'undefined' || !document.body || typeof document.execCommand !== 'function') return false;
		const area = document.createElement('textarea');
		area.value = text;
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		if (typeof area.select === 'function') area.select();
		const ok = document.execCommand('copy');
		if (typeof area.remove === 'function') area.remove();
		else if (typeof document.body.removeChild === 'function') document.body.removeChild(area);
		return !!ok;
	},

	// clipboard write: async API when allowed (secure context), textarea fallback otherwise; always try once
	copy(text) {
		const nav = typeof navigator !== 'undefined' ? navigator : null;
		if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
			const pending = nav.clipboard.writeText(text);
			if (pending && typeof pending.catch === 'function') {
				pending.catch(() => REPORT.copyFallback(text));
			}
			return true;
		}
		return REPORT.copyFallback(text);
	},

	parseNums(str) {
		const clean = str.replace(/[\[\]]/g, '').trim();
		if (!clean) return [];
		const parts = clean.split(/[\s,]+/);
		const out = [];
		for (let i = 0; i < parts.length; i++) {
			const v = Number(parts[i]);
			if (!Number.isFinite(v)) break;
			out.push(v);
		}
		return out;
	},

	parseKey(line, key) {
		const m = line.match(new RegExp(`\\b${key}=([^\\s]+)`));
		return m ? m[1] : null;
	},

	parseKeyNum(line, key) {
		const raw = REPORT.parseKey(line, key);
		if (raw === null) return null;
		const v = Number(raw);
		return Number.isFinite(v) ? v : null;
	},

	parseHeader(text) {
		const h = {
			speed: null, paused: null, steps: null, dt: null,
			scene: null, size: null, nx: null, ny: null, seed: null, noise: null, noiseScale: null, wrapX: null, wrapY: null, tilt: null, depth: null, sourceDrop: null,
			q: null, n: null, wMean: null, erodeRate: null, bendDriveScale: null,
			bendDepositScale: null, curvKnee: null, curvScale: null, sourceSediment: null,
			recycle: null, capacity: null, depositRate: null,
			collapseLen: null, collapseMerge: null, collapseRadius: null,
			shrinkDryOnly: null, shrinkByDt: null, shrinkRate: null, shrinkMax: null,
			collapseLinger: null, closedKinkGuard: null, closedKinkScale: null, widthSeedBlend: null,
			mapView: null, riverView: null, hasAny: false,
		};
		let q0 = null;
		const set = (k, v) => { if (v !== null) { h[k] = v; h.hasAny = true; } };
		for (const raw of String(text || '').split('\n')) {
			const line = raw.trim();
			if (line.startsWith('sim ')) {
				set('speed', REPORT.parseKeyNum(line, 'speed'));
				set('steps', REPORT.parseKeyNum(line, 'steps'));
				set('dt', REPORT.parseKeyNum(line, 'dt'));
				const p = REPORT.parseKey(line, 'paused');
				if (p === 'true' || p === 'false') set('paused', p === 'true');
			} else if (line.startsWith('world ')) {
				set('scene', REPORT.parseKey(line, 'scene'));
				const sz = REPORT.parseKey(line, 'size');
				const sm = sz && sz.match(/^(\d+)x(\d+)$/);
				if (sm) {
					const nx = Number(sm[1]), ny = Number(sm[2]);
					if (nx > 0 && ny > 0) { set('size', `${nx}x${ny}`); set('nx', nx); set('ny', ny); }
				}
				set('seed', REPORT.parseKeyNum(line, 'seed'));
				set('noise', REPORT.parseKeyNum(line, 'noise'));
				set('noiseScale', REPORT.parseKeyNum(line, 'noiseScale'));
				const wx = REPORT.parseKeyNum(line, 'wrapX');
				if (wx !== null) set('wrapX', wx !== 0);
				const wy = REPORT.parseKeyNum(line, 'wrapY');
				if (wy !== null) set('wrapY', wy !== 0);
				set('tilt', REPORT.parseKeyNum(line, 'tilt'));
				set('depth', REPORT.parseKeyNum(line, 'depth'));
				set('sourceDrop', REPORT.parseKeyNum(line, 'sourceDrop'));
			} else if (line.startsWith('river ')) {
				const pairs = [
					['q', 'q'], ['n', 'n'], ['wMean', 'wMean'],
					['erode', 'erodeRate'], ['bendX', 'bendDriveScale'], ['depositTurn', 'bendDepositScale'],
					['curvKnee', 'curvKnee'], ['curvScale', 'curvScale'], ['source', 'sourceSediment'],
					['cap', 'capacity'], ['deposit', 'depositRate'],
				];
				for (const [k, field] of pairs) set(field, REPORT.parseKeyNum(line, k));
				const loop = REPORT.parseKeyNum(line, 'loop');
				if (loop !== null) set('recycle', loop !== 0);
				const vq0 = REPORT.parseKeyNum(line, 'q0');
				if (vq0 !== null) q0 = vq0;
			} else if (line.startsWith('loops ')) {
				const numPairs = [
					['len', 'collapseLen'], ['merge', 'collapseMerge'], ['rad', 'collapseRadius'],
					['shrink', 'shrinkRate'], ['shrinkMax', 'shrinkMax'], ['linger', 'collapseLinger'],
					['kinkScale', 'closedKinkScale'], ['widthEase', 'widthSeedBlend'],
				];
				for (const [k, field] of numPairs) set(field, REPORT.parseKeyNum(line, k));
				const boolPairs = [
					['dryOnly', 'shrinkDryOnly'], ['byDt', 'shrinkByDt'], ['kinkGuard', 'closedKinkGuard'],
				];
				for (const [k, field] of boolPairs) {
					const v = REPORT.parseKeyNum(line, k);
					if (v !== null) set(field, v !== 0);
				}
			} else if (line.startsWith('views ')) {
				set('mapView', REPORT.parseKey(line, 'map'));
				set('riverView', REPORT.parseKey(line, 'river'));
			}
		}
		if (h.q === null && q0 !== null) set('q', q0);
		return h;
	},

	// One block per `reach r=N`; unindexed `series name=` belongs to the last announced reach.
	parseReaches(text) {
		const reaches = new Map();
		const get = i => {
			if (!reaches.has(i)) reaches.set(i, { closed: false, remnant: false, dock: -1, q0: null, series: {} });
			return reaches.get(i);
		};
		let current = null;
		for (const raw of String(text || '').split('\n')) {
			const line = raw.trim();
			let m = line.match(/^reach r=(\d+)\s+(\w+)(.*)$/);
			if (m) {
				const reach = get(+m[1]);
				reach.closed = m[2] === 'closed';
				reach.remnant = m[2] === 'remnant';
				const md = m[3].match(/\bdock=(\d+)/);
				if (md) reach.dock = +md[1];
				const mq = m[3].match(/\bq0=([^\s]+)/);
				if (mq && Number.isFinite(Number(mq[1]))) reach.q0 = Number(mq[1]);
				current = +m[1];
				continue;
			}
			m = line.match(/^series#(\d+)\s+([A-Za-z]+)=(.*)$/);
			if (m) { get(+m[1]).series[m[2]] = REPORT.parseNums(m[3]); continue; }
			m = line.match(/^series\s+([A-Za-z]+)=(.*)$/);
			if (m) get(current === null ? 0 : current).series[m[1]] = REPORT.parseNums(m[2]);
		}
		return [...reaches.entries()].sort((a, b) => a[0] - b[0]).map(([index, r]) => Object.assign({ index }, r));
	},

	centerline(series, ds) {
		if (series.x && series.y && series.x.length >= 2 && series.y.length >= 2) {
			const n = Math.min(series.x.length, series.y.length);
			const pts = new Array(n);
			for (let i = 0; i < n; i++) pts[i] = { x: series.x[i], y: series.y[i] };
			return pts;
		}
		if (!series.kappa || series.kappa.length < 2) return null;
		const step = ds > 0 ? ds : 1;
		const k = series.kappa;
		const pts = new Array(k.length);
		let x = 64;
		let y = 20;
		let ang = Math.PI * 0.5;
		pts[0] = { x, y };
		for (let i = 1; i < k.length; i++) {
			ang += 0.5 * (k[i - 1] + k[i]) * step;
			x += Math.cos(ang) * step;
			y += Math.sin(ang) * step;
			pts[i] = { x, y };
		}
		return pts;
	},

	// Builds a river object matching live APP.scene.river so render, balance and network share one shape.
	toRiver(parsed, header, fallbackDepth, fallbackN, fallbackQ) {
		const depth = header && header.depth !== null ? header.depth : fallbackDepth;
		const roughness = header && header.n !== null ? header.n : fallbackN;
		const qDefault = header && header.q !== null ? header.q : fallbackQ;
		const reaches = [];
		const remnants = [];
		for (const r of parsed) {
			const pts = REPORT.centerline(r.series, 1);
			if (!pts || pts.length < 2) continue;
			const n = pts.length;
			const has = name => !!(r.series[name] && r.series[name].length >= n);
			const hasSeries = {
				w: has('w'), v: has('v'), load: has('load'), kappa: has('kappa'),
				kappaLag: has('kappaLag'), slope: has('slope'), saturation: has('saturation'),
			};
			const qReach = r.q0 !== null ? r.q0 : qDefault;
			const samples = new Array(n);
			for (let i = 0; i < n; i++) {
				const w = hasSeries.w ? r.series.w[i] : 2;
				const speed = hasSeries.v ? r.series.v[i] : 0;
				samples[i] = {
					x: pts[i].x,
					y: pts[i].y,
					w,
					d: depth,
					q: hasSeries.v && hasSeries.w ? speed * w * depth : qReach,
					speed,
					load: hasSeries.load ? r.series.load[i] : NaN,
					saturation: hasSeries.saturation ? r.series.saturation[i] : NaN,
					kappa: hasSeries.kappa ? r.series.kappa[i] : NaN,
					kappaLag: hasSeries.kappaLag ? r.series.kappaLag[i] : NaN,
					slope: hasSeries.slope ? r.series.slope[i] : 0,
					wl: 0,
					s: 0,
					ds: 0,
				};
			}
			if (typeof CURVE !== 'undefined') CURVE.measureSpacing(samples);
			if (!hasSeries.kappa && typeof CURVE !== 'undefined') CURVE.updateCurvature(samples);
			if (r.remnant) {
				remnants.push({ samples, index: r.index });
			} else {
				reaches.push({
					index: r.index,
					samples,
					closed: r.closed,
					dock: r.dock >= 0 ? { to: r.dock } : null,
					roughness,
					discharge: qReach,
					hasSeries,
				});
			}
		}
		if (!reaches.length && !remnants.length) return null;
		return { reaches, remnants, pasted: true };
	},

	readClipboard(onText, onFail) {
		const fallback = () => {
			if (typeof window !== 'undefined' && typeof window.prompt === 'function') {
				const text = window.prompt('Paste report text (settings and/or river data):');
				if (text !== null && text.trim()) { onText(text); return; }
			}
			if (onFail) onFail();
		};
		const nav = typeof navigator !== 'undefined' ? navigator : null;
		if (nav && nav.clipboard && typeof nav.clipboard.readText === 'function') {
			try {
				const pending = nav.clipboard.readText();
				if (pending && typeof pending.then === 'function') {
					pending.then(text => {
						if (text && text.trim()) onText(text);
						else fallback();
					}, fallback);
					return;
				}
			} catch {
				fallback();
				return;
			}
		}
		fallback();
	},
};

if (typeof module !== 'undefined') module.exports = REPORT;
