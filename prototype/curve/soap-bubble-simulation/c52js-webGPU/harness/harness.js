/* [adapted for river-curve Plateau from luncat8/gpu-browser-tests] harness.js - the generic browser-test page harness.
   One mount() wires a smoke/bench page: named suites with buttons, a live status line, a
   PASS/FAIL banner, a filmstrip of readback screenshots, Copy/Save/Send-log, error capture,
   and ?run= / ?autorun= query control for headless drivers. The page supplies only its
   suites and a runner; everything else (log lines, checks, thumbnails) is collected here.

   Report shape (what the headless driver reads back):
     { ok, passed, failed, total, wallMs, checks: [{tag,name,pass,detail}],
       lines, text, thumbnails: [{label, rgba, width, height, meta}] }

   Generalized from galaxy-flythrough src/webgpu-smoke.html + src/core/gpu-smoke.js (suites,
   filmstrip, evidence frames, in-flight guard), fluid experiments/browser-tests.html (timer
   quantum + isolation line, error panel, copy/save) and planet-geotectonics webgpu-smoke.html
   (console.error capture, [FAIL] lines, save/copy). Classic script; node-requireable for the
   pure helpers (pixel math, log, stamps via Env). */
'use strict';

(function () {
	var ACK_MS = 1200;
	var activeCapture = null;

	/* ---------- log ---------- */
	function createLog() {
		var lines = [];
		return {
			lines: lines,
			say: function (line) { lines.push(String(line)); },
			note: function (tag, line) { lines.push('[' + tag + '] ' + line); },
			fail: function (line) { lines.push('[FAIL] ' + line); },
			text: function () { return lines.join('\n'); },
			clear: function () { lines.length = 0; }
		};
	}

	/* ---------- error capture ----------
	   device.lost and device.onuncapturederror are silent unless wired, and Dawn reports
	   WebGPU validation errors through console.error - wire all of it on day one. */
	function captureErrors() {
		var errors = [];
		var installed = false;
		var active = true;
		function install() {
			if (installed || typeof window === 'undefined') return;
			installed = true;
			var orig = console.error;
			console.error = function () {
				var line = Array.prototype.map.call(arguments, function (a) {
					return a && a.stack ? a.stack : String(a);
				}).join(' ');
				errors.push(line);
				return orig.apply(console, arguments);
			};
			window.addEventListener('error', function (e) {
				errors.push('pageerror: ' + e.message);
			});
			window.addEventListener('unhandledrejection', function (e) {
				errors.push('unhandledrejection: ' + ((e.reason && e.reason.stack) || e.reason));
			});
		}
		function hookDevice(device) {
			if (!device) return;
			// GPUUncapturedErrorEvent carries the message on .error, not on the event itself.
			device.onuncapturederror = function (e) {
				errors.push('webgpu uncaptured: ' + ((e.error && e.error.message) || e.message || String(e)));
			};
			if (device.lost && typeof device.lost.then === 'function') {
				// teardown calls device.destroy(), which resolves lost with reason 'destroyed'; that
				// is the suite ending on purpose, not a fault to report
				// a loss that lands after the suite finished is teardown (instance teardown, page
				// closing), not a fault the run should fail on
				device.lost.then(function (info) {
					if (!active || !info || info.reason === 'destroyed') return;
					errors.push('device lost: ' + (info.reason || 'unknown')
						+ (info.message ? ' · ' + info.message : ''));
				});
			}
		}
		function setActive(value) {
			active = !!value;
		}
		return { errors: errors, install: install, hookDevice: hookDevice, setActive: setActive };
	}

	/* ---------- timer precision ----------
	   file:// (non-isolated) clamps performance.now() to a coarse quantum, so a timing number
	   without its quantum is not comparable. Serve with run_*.py (COOP/COEP) for fine timers;
	   either way the report prints what was observed. */
	function timerQuantumMs() {
		if (typeof performance === 'undefined' || !performance.now) return NaN;
		var previous = performance.now();
		var smallest = Infinity;
		for (var i = 0; i < 10000; i++) {
			var current = performance.now();
			var delta = current - previous;
			if (delta > 0 && delta < smallest) smallest = delta;
			previous = current;
		}
		return smallest;
	}
	function isolationLine() {
		var isolated = typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated === true : false;
		var q = timerQuantumMs();
		return 'timer: performance.now() · crossOriginIsolated=' + String(isolated)
			+ ' · observed quantum=' + (isFinite(q) ? q.toFixed(6) + ' ms' : 'unavailable');
	}

	/* ---------- query ---------- */
	function queryParams() {
		if (typeof location === 'undefined') return null;
		try { return new URLSearchParams(location.search); } catch (e) { return null; }
	}
	function runKindFromQuery() {
		var q = queryParams();
		if (!q) return 'all';
		var run = q.get('run');
		if (run) return run;
		return q.get('autorun') === '0' ? '' : 'all';
	}

	/* ---------- pixel math (shared by WebGPU + WebGL helpers) ---------- */
	function analyzePixels(rgba, width, height, opts) {
		var threshold = opts && opts.threshold !== undefined ? opts.threshold : 8;
		var lit = 0, totalLuma = 0, maxLuma = 0, nonFinite = 0;
		var n = width * height;
		for (var i = 0; i < n; i++) {
			var o = i * 4;
			var r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
			if (!isFinite(r) || !isFinite(g) || !isFinite(b)) { nonFinite++; continue; }
			var luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
			totalLuma += luma;
			if (luma > maxLuma) maxLuma = luma;
			if (luma > threshold) lit++;
		}
		return {
			width: width, height: height, litPixels: lit, totalLuma: totalLuma,
			meanLuma: n ? totalLuma / n : 0, maxLuma: maxLuma, nonFinite: nonFinite
		};
	}
	function diffPixels(a, b) {
		var n = Math.min(a.length, b.length);
		var diffPx = 0, maxAbs = 0, sumAbs = 0, pixels = 0;
		for (var i = 0; i + 3 < n; i += 4) {
			var d0 = Math.abs(a[i] - b[i]), d1 = Math.abs(a[i + 1] - b[i + 1]);
			var d2 = Math.abs(a[i + 2] - b[i + 2]), d3 = Math.abs(a[i + 3] - b[i + 3]);
			var m = Math.max(d0, d1, d2, d3);
			if (m > 0) diffPx++;
			if (m > maxAbs) maxAbs = m;
			sumAbs += d0 + d1 + d2 + d3;
			pixels++;
		}
		return {
			diffPx: diffPx, maxAbs: maxAbs,
			meanAbs: pixels ? sumAbs / (pixels * 4) : 0, pixels: pixels
		};
	}

	/* ---------- screenshots ---------- */
	function download(href, name) {
		var link = document.createElement('a');
		link.href = href;
		link.download = name;
		document.body.appendChild(link);
		link.click();
		link.remove();
	}
	function saveLog(text, prefix, date) {
		var stamp = (typeof Env !== 'undefined' && Env.fileStamp) ? Env.fileStamp(date) : String(Date.now());
		var blob = new Blob([text + '\n'], { type: 'text/plain;charset=utf-8' });
		var url = URL.createObjectURL(blob);
		download(url, (prefix || 'browser-test') + '-' + stamp + '.log');
		setTimeout(function () { URL.revokeObjectURL(url); }, 0);
	}
	// Canvas screenshot. WebGL canvases without preserveDrawingBuffer must be captured in
	// the same task as the draw; WebGPU readback pixels go through screenshotFromPixels.
	function saveScreenshot(canvas, name, date) {
		if (!canvas || typeof canvas.toDataURL !== 'function') return false;
		var stamp = (typeof Env !== 'undefined' && Env.fileStamp) ? Env.fileStamp(date) : String(Date.now());
		try {
			download(canvas.toDataURL('image/png'), (name || 'screenshot') + '-' + stamp + '.png');
			return true;
		} catch (e) {
			return false;
		}
	}
	function screenshotFromPixels(rgba, width, height, name, date) {
		if (typeof document === 'undefined') return false;
		var canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		var ctx = canvas.getContext('2d');
		if (!ctx || typeof ImageData === 'undefined') return false;
		var clamped = rgba instanceof Uint8ClampedArray ? rgba : new Uint8ClampedArray(rgba);
		ctx.putImageData(new ImageData(clamped, width, height), 0, 0);
		return saveScreenshot(canvas, name, date);
	}
	function saveFrameScreenshots(frames, prefix) {
		if (!frames || !frames.length) return 0;
		var count = 0;
		for (var i = 0; i < frames.length; i++) {
			var entry = frames[i];
			if (!entry || !entry.canvas) continue;
			var label = String(entry.label || ('frame-' + i)).toLowerCase()
				.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || ('frame-' + i);
			if (saveScreenshot(entry.canvas, (prefix || 'browser-test') + '-' + label)) count++;
		}
		return count;
	}

	/* ---------- evidence server (Send log) ----------
	   Served pages (run_*.py) accept POST /__evidence and persist the log + filmstrip frames
	   straight into experiments/logs/. Under file:// the button stays hidden; Save/Copy are
	   the record path there. */
	function canSendLog() {
		if (typeof location === 'undefined') return false;
		return (location.protocol === 'http:' || location.protocol === 'https:')
			&& typeof fetch === 'function';
	}
	function sendLog(text, name, frames) {
		if (typeof fetch !== 'function') return Promise.reject(new Error('no fetch'));
		return fetch('/__evidence', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ text: text, name: name, frames: frames || [] })
		}).then(function (res) {
			return res.json().then(function (j) {
				if (!res.ok || !j.ok) throw new Error(j.error || ('HTTP ' + res.status));
				return j;
			});
		});
	}

	/* ---------- run one suite ----------
	   runner(kind, ctx) -> Promise<report>. ctx = { onLine, onProgress, log, checks, check }.
	   The runner pushes lines via ctx.onLine and records gates via ctx.check(tag, name, pass,
	   detail); the harness owns the banner, the status line and the final [result] lines. */
	function monotonicNow() {
		return typeof performance !== 'undefined' && typeof performance.now === 'function'
			? performance.now() : Date.now();
	}
	function nextPaint() {
		return new Promise(function (resolve) {
			var done = false;
			function fire() { if (done) return; done = true; resolve(); }
			if (typeof requestAnimationFrame === 'function') {
				requestAnimationFrame(function () { setTimeout(fire, 0); });
				setTimeout(fire, 60);
			} else {
				setTimeout(fire, 0);
			}
		});
	}

	function runSuite(kind, runner, hooks) {
		hooks = hooks || {};
		var log = hooks.log || createLog();
		var checks = [];
		var thumbnails = [];
		var t0 = monotonicNow();
		function onLine(line) {
			log.say(line);
			if (hooks.onLine) hooks.onLine(line);
		}
		function check(tag, name, pass, detail) {
			checks.push({ tag: tag, name: name, pass: !!pass, detail: detail || '' });
			onLine((pass ? '[pass] ' : '[FAIL] ') + tag + ' ' + name + (detail ? ' — ' + detail : ''));
		}
		var ctx = {
			log: log, checks: checks, thumbnails: thumbnails,
			onLine: onLine, check: check,
			note: function (tag, line) { onLine('[' + tag + '] ' + line); },
			onProgress: hooks.onProgress || function () {}
		};
		return nextPaint().then(function () {
			return runner(kind, ctx);
		}).then(function (extra) {
			if (extra && extra.thumbnails) {
				for (var i = 0; i < extra.thumbnails.length; i++) thumbnails.push(extra.thumbnails[i]);
			}
			if (hooks.endCapture) hooks.endCapture();
			var errors = hooks.errors || [];
			check('runtime', 'no uncaught browser or GPU errors', errors.length === 0,
				errors.length ? (errors.length + ' captured; details follow') : 'clean');
			var failed = 0;
			for (var j = 0; j < checks.length; j++) if (!checks[j].pass) failed++;
			var ok = failed === 0;
			var wallMs = Math.round((monotonicNow() - t0) * 100) / 100;
			onLine('[result] ' + (ok ? 'PASS' : 'FAIL') + ' · ' + (checks.length - failed) + '/' + checks.length
				+ ' checks in ' + wallMs + ' ms');
			return {
				ok: ok, passed: checks.length - failed, failed: failed, total: checks.length,
				wallMs: wallMs, checks: checks, errors: errors.slice(), lines: log.lines.slice(), text: log.text(),
				thumbnails: thumbnails
			};
		});
	}

	/* ---------- filmstrip ---------- */
	function renderThumbnails(container, thumbnails) {
		if (!container || typeof document === 'undefined') return [];
		container.textContent = '';
		var frames = [];
		if (!thumbnails || !thumbnails.length) return frames;
		for (var i = 0; i < thumbnails.length; i++) {
			var item = thumbnails[i];
			if (!item || !item.rgba) continue;
			var card = document.createElement('div');
			card.className = 'thumb-card';
			var canvas = document.createElement('canvas');
			canvas.width = item.width;
			canvas.height = item.height;
			var ctx = canvas.getContext('2d');
			if (ctx && typeof ImageData !== 'undefined') {
				var rgba = item.rgba instanceof Uint8ClampedArray ? item.rgba : new Uint8ClampedArray(item.rgba);
				ctx.putImageData(new ImageData(rgba, item.width, item.height), 0, 0);
			}
			var title = document.createElement('div');
			title.className = 'thumb-title';
			title.textContent = item.label || ('frame-' + i);
			var meta = document.createElement('div');
			meta.className = 'thumb-meta';
			meta.textContent = item.meta || '';
			card.appendChild(canvas);
			card.appendChild(title);
			card.appendChild(meta);
			container.appendChild(card);
			frames.push({ label: item.label || ('frame-' + i), canvas: canvas });
		}
		return frames;
	}
	function collectEvidenceFrames(frames) {
		var out = [];
		if (!frames) return out;
		for (var i = 0; i < frames.length; i++) {
			var entry = frames[i];
			if (!entry || !entry.canvas || typeof entry.canvas.toDataURL !== 'function') continue;
			try {
				var dataUrl = entry.canvas.toDataURL('image/webp', 0.92);
				if (dataUrl.indexOf('data:image/webp') !== 0) dataUrl = entry.canvas.toDataURL('image/png');
				out.push({ label: entry.label, dataUrl: dataUrl });
			} catch (e) { /* tainted canvas: skip the frame, keep the log */ }
		}
		return out;
	}

	/* ---------- mount: wire a whole page ----------
	   opts = {
	     suites: [{id, label, desc}],           // buttons are built into opts.controls
	     run(kind, ctx) -> Promise<report>,     // the page's runner (uses ctx.check/onLine)
	     controls, out, status, banner, filmstrip,   // elements (or ids)
	     copyBtn, saveBtn, sendBtn,             // optional; sendBtn hidden unless canSendLog()
	     logPrefix,                             // saveLog filename prefix
	     screenshotCanvas, screenshotName       // optional "Save screenshot" button target
	   }
	   Exposes window.__ready, window.__report (last report), window.__done (bool). */
	function el(x) {
		if (!x) return null;
		return typeof x === 'string' ? document.getElementById(x) : x;
	}
	function mount(opts) {
		var controls = el(opts.controls), out = el(opts.out), status = el(opts.status);
		var banner = el(opts.banner), filmstrip = el(opts.filmstrip);
		var copyBtn = el(opts.copyBtn), saveBtn = el(opts.saveBtn), sendBtn = el(opts.sendBtn);
		var framesBtn = el(opts.screenshotFramesBtn);
		var log = createLog();
		var captured = captureErrors();
		captured.install();
		activeCapture = captured;
		var inFlight = false, lastFrames = [], runButtons = [];
		var statusTimer = 0, statusStarted = 0, statusPhase = '', statusKind = '';

		function say(line) {
			log.say(line);
			if (out) { out.textContent = log.text(); out.scrollTop = out.scrollHeight; }
			if (typeof console !== 'undefined' && console.log) console.log(line);
		}
		function updateStatusText() {
			if (!inFlight || !status) return;
			var elapsed = ((Date.now() - statusStarted) / 1000).toFixed(1);
			status.textContent = statusKind + ' running · ' + elapsed + ' s'
				+ (statusPhase ? ' · ' + statusPhase : '');
		}
		function showStatus(kind) {
			statusKind = kind; statusPhase = 'starting'; statusStarted = Date.now();
			if (status) { status.style.display = 'block'; updateStatusText(); }
			if (statusTimer) clearInterval(statusTimer);
			statusTimer = setInterval(updateStatusText, 100);
		}
		function hideStatus() {
			if (statusTimer) { clearInterval(statusTimer); statusTimer = 0; }
			if (status) { status.style.display = 'none'; status.textContent = ''; }
		}
		function setBusy(busy) {
			for (var i = 0; i < runButtons.length; i++) runButtons[i].disabled = !!busy;
		}

		function runAndLog(kind) {
			if (inFlight) { say('[skip] ' + kind + ' ignored — a run is already in flight'); return Promise.resolve(null); }
			inFlight = true;
			setBusy(true);
			showStatus(kind);
			log.clear();
			captured.errors.length = 0;
			if (captured.setActive) captured.setActive(true);
			if (typeof window !== 'undefined') window.__done = false;
			say(typeof Env !== 'undefined' ? Env.line() : 'environment unknown');
			say(BrowserTest.isolationLine());
			say('[' + kind + '] starting suite…');
			if (banner) { banner.className = ''; banner.textContent = 'Running ' + kind + '…'; }
			return runSuite(kind, opts.run, {
				log: log,
				errors: captured.errors,
				onLine: function (line) {
					if (out) { out.textContent = log.text(); out.scrollTop = out.scrollHeight; }
					if (typeof console !== 'undefined' && console.log) console.log(line);
				},
				onProgress: function (phase) { statusPhase = phase; updateStatusText(); },
				endCapture: function () { if (captured.setActive) captured.setActive(false); }
			}).then(function (report) {
				if (captured.errors.length > 0) {
					say('[errors] captured console/webgpu errors: ' + captured.errors.length);
					for (var i = 0; i < captured.errors.length; i++) say('  ' + captured.errors[i]);
				}
				if (report) { report.lines = log.lines.slice(); report.text = log.text(); }
				lastFrames = renderThumbnails(filmstrip, report.thumbnails);
				if (banner) {
					banner.className = report.ok ? 'pass' : 'fail';
					banner.textContent = (report.ok ? 'PASS' : 'FAIL') + ' · '
						+ report.passed + '/' + report.total + ' checks in ' + report.wallMs + ' ms';
				}
				if (typeof window !== 'undefined') {
					window.__report = report;
					window.__done = true;
				}
				return report;
			}).catch(function (err) {
				var message = String((err && err.message) || err);
				say('ERROR: ' + ((err && err.stack) || err));
				say('[abort] aborted before completion');
				say('[result] FAIL');
				if (banner) { banner.className = 'fail'; banner.textContent = 'FAIL · suite aborted: ' + message; }
				var failedReport = {
					ok: false, error: message, passed: 0, failed: 1, total: 1,
					checks: [{ tag: 'runtime', name: 'suite completed', pass: false, detail: message }],
					wallMs: 0, lines: log.lines.slice(), text: log.text(), thumbnails: []
				};
				if (typeof window !== 'undefined') {
					window.__report = failedReport;
					window.__done = true;
				}
				return failedReport;
			}).then(function (report) {
				inFlight = false;
				hideStatus();
				setBusy(false);
				return report;
			});
		}

		// Suite buttons.
		if (controls && opts.suites) {
			for (var i = 0; i < opts.suites.length; i++) {
				(function (suite) {
					var btn = document.createElement('button');
					btn.type = 'button';
					btn.textContent = suite.label;
					if (suite.desc) btn.title = suite.desc;
					btn.addEventListener('click', function () { runAndLog(suite.id); });
					controls.appendChild(btn);
					runButtons.push(btn);
				})(opts.suites[i]);
			}
		}

		// Copy / Save / Send.
		if (copyBtn && typeof Clipboard !== 'undefined') {
			Clipboard.bind(copyBtn, function () {
				say('[log] copied ' + log.lines.length + ' lines to the clipboard');
				return log.text();
			});
		}
		if (saveBtn) {
			saveBtn.addEventListener('click', function () {
				saveLog(log.text(), opts.logPrefix || 'browser-test');
			});
		}
		if (sendBtn) {
			if (canSendLog()) {
				sendBtn.hidden = false;
				sendBtn.addEventListener('click', function () {
					sendBtn.disabled = true;
					var label = sendBtn.textContent;
					sendBtn.textContent = 'Sending…';
					sendLog(log.text(), opts.logPrefix || 'browser-test', collectEvidenceFrames(lastFrames))
						.then(function (res) {
							var note = res && res.frameCount ? (' + ' + res.frameCount + ' frames in ' + res.framesDir) : '';
							say('[log] evidence saved: ' + (res.file || 'experiments/logs/') + note);
							sendBtn.textContent = 'Saved ✓';
						})
						.catch(function (err) {
							say('[log] send failed: ' + (err && err.message ? err.message : err));
							sendBtn.textContent = 'Send failed';
						})
						.then(function () {
							setTimeout(function () { sendBtn.textContent = label; sendBtn.disabled = false; }, ACK_MS);
						});
				});
			}
		}
		if (opts.screenshotCanvas) {
			var shotBtn = el(opts.screenshotBtn);
			if (shotBtn) {
				shotBtn.addEventListener('click', function () {
					var canvas = el(opts.screenshotCanvas);
					if (saveScreenshot(canvas, opts.screenshotName || 'screenshot')) {
						say('[shot] screenshot saved');
					} else {
						say('[shot] screenshot failed (canvas unavailable or tainted)');
					}
				});
			}
		}
		if (framesBtn) {
			framesBtn.addEventListener('click', function () {
				var count = saveFrameScreenshots(lastFrames, opts.logPrefix || 'browser-test');
				say(count ? ('[shot] saved ' + count + ' screenshot(s)') : '[shot] no screenshots yet — run a suite first');
			});
		}

		if (typeof window !== 'undefined') window.__ready = true;
		say((typeof Env !== 'undefined' ? Env.line() : 'ready') + ' — ready. Choose a suite above, or use ?run=<id>');
		var kind = runKindFromQuery();
		if (kind) setTimeout(function () { runAndLog(kind); }, 120);
		return { run: runAndLog, log: log, errors: captured.errors };
	}

	var BrowserTest = {
		ACK_MS: ACK_MS,
		createLog: createLog,
		captureErrors: captureErrors,
		hookDevice: function (device) {
			if (!activeCapture) return false;
			activeCapture.hookDevice(device);
			return true;
		},
		timerQuantumMs: timerQuantumMs,
		isolationLine: isolationLine,
		queryParams: queryParams,
		runKindFromQuery: runKindFromQuery,
		analyzePixels: analyzePixels,
		diffPixels: diffPixels,
		saveLog: saveLog,
		saveScreenshot: saveScreenshot,
		screenshotFromPixels: screenshotFromPixels,
		saveFrameScreenshots: saveFrameScreenshots,
		canSendLog: canSendLog,
		sendLog: sendLog,
		nextPaint: nextPaint,
		runSuite: runSuite,
		renderThumbnails: renderThumbnails,
		collectEvidenceFrames: collectEvidenceFrames,
		mount: mount
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = BrowserTest;
	if (typeof window !== 'undefined') window.BrowserTest = BrowserTest;
})();
