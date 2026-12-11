// owns: parameter checkpoint/diff, URL settings hash, clipboard exports, river serialization.
// edit for: export line formats, URL keys, button feedback text.

(function () {
	const share = {
		checkpoint: null,
		init,
		syncUrl,
	};

	function init() {
		for (const param of gui.params) $(param.el).addEventListener('change', syncUrl);
		bindFlash('ui-copy-params', 'Copied', copyParams);
		bindFlash('ui-copy-url', 'Copied', copyUrl);
		bindFlash('ui-checkpoint', 'Set', setCheckpoint);
		bindFlash('ui-copy-changed', 'Copied', copyChanged);
		bindFlash('ui-copy-curves', 'Copied', () => copyCurves(false));
		bindFlash('ui-copy-flow', 'Copied', () => copyCurves(true));
		loadUrl();
	}

	function bindFlash(id, text, action) {
		const button = $(id);
		const original = button.textContent;
		let timer = 0;
		button.addEventListener('click', () => {
			if (action() === false) return;
			button.textContent = text;
			clearTimeout(timer);
			timer = setTimeout(() => { button.textContent = original; }, 900);
		});
	}

	function copy(text, message) {
		const done = () => gui.setStatus(message);
		try {
			navigator.clipboard.writeText(text).then(done, error => gui.setStatus('Clipboard failed: ' + error.message));
		} catch (error) {
			gui.setStatus('Clipboard unavailable: ' + error.message);
		}
	}

	function paramLines(onlyChanged) {
		const lines = [];
		for (const param of gui.params) {
			const value = param.fmt(param.get());
			if (onlyChanged && share.checkpoint[param.id] === value) continue;
			lines.push(param.id + '=' + value);
		}
		return lines;
	}

	function copyParams() {
		const lines = paramLines(false);
		copy(lines.join('\n'), 'Copied ' + lines.length + ' parameters.');
	}

	function setCheckpoint() {
		share.checkpoint = {};
		for (const param of gui.params) share.checkpoint[param.id] = param.fmt(param.get());
		gui.setStatus('Checkpoint set. Move controls, then copy changed.');
	}

	function copyChanged() {
		if (!share.checkpoint) {
			gui.setStatus('Set a checkpoint first.');
			return false;
		}
		const lines = paramLines(true);
		if (!lines.length) {
			gui.setStatus('No parameter changes since checkpoint.');
			return false;
		}
		copy(lines.join('\n'), 'Copied ' + lines.length + ' changed parameters.');
	}

	function syncUrl() {
		const parts = [];
		for (const param of gui.params) {
			const value = param.fmt(param.get());
			if (value !== param.def) parts.push(param.id + '=' + value);
		}
		const hash = parts.join('&');
		const url = location.pathname + location.search + (hash ? '#' + hash : '');
		try {
			history.replaceState(null, '', url);
		} catch (error) {
			location.hash = hash;
		}
	}

	function copyUrl() {
		syncUrl();
		copy(location.href, 'Copied URL.');
	}

	function loadUrl() {
		const hash = location.hash.slice(1);
		let applied = 0;
		let rebuild = false;
		for (const pair of hash.split('&')) {
			const eq = pair.indexOf('=');
			const id = eq < 0 ? '' : pair.slice(0, eq);
			const param = gui.params.find(item => item.id === id);
			if (!param) continue;
			param.set(pair.slice(eq + 1));
			applied++;
			// Noise is live now: its setter regenerates the heightmap under the
			// river, so only a seed change still needs the full map rebuild.
			if (id === 'seed') rebuild = true;
		}
		syncUrl();
		if (rebuild) gui.resetMap();
		if (applied) {
			gui.setStatus('Loaded ' + applied + ' setting' + (applied === 1 ? '' : 's') + ' from URL' +
				(rebuild ? '; map rebuilt.' : '.'));
		}
	}

	function paramText(id) {
		const param = gui.params.find(item => item.id === id);
		return param.fmt(param.get());
	}

	// The water curve is the river; each station is x,y and the water width, so a
	// paste reproduces the shores exactly.
	function serialize(withFlow) {
		const lines = ['rc1 seed=' + paramText('seed') + ' noise=' + paramText('noise') +
			' slope=' + paramText('slope') + ' nodes=' + graph.nodes.length + ' reaches=' + graph.reaches.length];
		let points = 0;
		for (const node of graph.nodes) {
			let line = 'n ' + node.index + ' ' + node.kind + ' ' + node.x.toFixed(1) + ',' + node.y.toFixed(1);
			if (withFlow) {
				const q = node.kind === 'source' ? node.qSrc : node.qTotal;
				line += ' q=' + q.toFixed(2) + ' ld=' + node.loadIn.toFixed(3);
			}
			lines.push(line);
		}
		for (const reach of graph.reaches) {
			const view = reach.channel.view;
			let head = 'r ' + reach.nodeIn + '>' + reach.nodeOut;
			if (withFlow) head += ' q=' + reach.Q.toFixed(2) + ' ld=' + reach.loadOut.toFixed(3);
			const station = [];
			for (let i = 0; i < reach.channel.n; i++) {
				station.push(view.x[i].toFixed(1) + ',' + view.y[i].toFixed(1) + ',' + view.w[i].toFixed(1));
			}
			lines.push(head + ' ' + station.join(' '));
			points += reach.channel.n;
		}
		return { text: lines.join('\n'), reaches: graph.reaches.length, points };
	}

	function copyCurves(withFlow) {
		const out = serialize(withFlow);
		copy(out.text, 'Copied ' + (withFlow ? 'curves + flow' : 'curves') + ': ' +
			out.reaches + ' reaches, ' + out.points + ' points.');
	}

	globalThis.share = share;

	if (typeof module !== 'undefined') module.exports = share;
})();
