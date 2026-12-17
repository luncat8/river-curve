/* [adapted for river-curve Plateau from luncat8/gpu-browser-tests] env.js - the one-line environment header every capture carries.
   A log's first line has to say which machine produced the numbers, but a full UA string plus
   the adapter's description is ~200 characters of model names no comparison ever reads. What a
   reader needs is the local time the run started, the browser at its major version, the OS with
   the CPU architecture, and the GPU as a type plus one vendor word.
   Classic script for the pages; module.exports guarded so node can require it.
   Generalized from planet-geotectonics js/env.js + galaxy-flythrough src/core/gpu-smoke.js
   (the node fallbacks). */
var Env = {
	pad: function (n) { return n < 10 ? '0' + n : String(n); },
	// '01:48:03.516' - compact local wall-clock time for the in-file environment header.
	stamp: function (date) {
		date = date || new Date();
		var millis = String(date.getMilliseconds());
		while (millis.length < 3) millis = '0' + millis;
		return Env.pad(date.getHours()) + ':' + Env.pad(date.getMinutes()) + ':'
			+ Env.pad(date.getSeconds()) + '.' + millis;
	},
	// '2026-12-17-01-51-28' - sortable local date/time stamp safe for filenames.
	fileStamp: function (date) {
		date = date || new Date();
		return date.getFullYear() + '-' + Env.pad(date.getMonth() + 1) + '-' + Env.pad(date.getDate())
			+ '-' + Env.pad(date.getHours()) + '-' + Env.pad(date.getMinutes()) + '-' + Env.pad(date.getSeconds());
	},
	browserLabel: function (name) {
		return name.charAt(0).toUpperCase() + name.slice(1);
	},

	ua: function () { return (typeof navigator !== 'undefined' && navigator.userAgent) || ''; },
	// Order matters: Edge and Opera carry "Chrome/" too, and Safari carries neither "Chrome/"
	// nor "Firefox/" - its version is the "Version/<n>" token.
	BROWSERS: [[/Edg[A-Za-z]*\/(\d+)/, 'edge'], [/OPR\/(\d+)/, 'opera'], [/Firefox\/(\d+)/, 'firefox'],
		[/Chrome\/(\d+)/, 'chrome'], [/Version\/(\d+)[^)]*Safari/, 'safari']],
	browser: function (ua) {
		ua = ua !== undefined ? String(ua) : Env.ua();
		for (var i = 0; i < Env.BROWSERS.length; i++) {
			var hit = Env.BROWSERS[i][0].exec(ua);
			if (hit) return Env.browserLabel(Env.BROWSERS[i][1]) + ' ' + hit[1];
		}
		if (typeof process !== 'undefined' && process.versions && process.versions.node) {
			return 'Node ' + process.versions.node.split('.')[0];
		}
		return 'unknown';
	},
	// OS and CPU architecture, never the model: 'linux x86_64', 'win x86_64', 'mac'. The Mac UA
	// reports "Intel" on an M-series machine too, so no architecture is claimed there (Chrome
	// exposes the real one only through an async high-entropy call, and a wrong claim is worse
	// than a missing field).
	platform: function (ua, nav) {
		nav = nav || (typeof navigator !== 'undefined' ? navigator : null);
		var text = (ua !== undefined ? String(ua) : ((nav && nav.userAgent) || ''))
			+ ' ' + ((nav && nav.platform) || '');
		var arch = /ARM64|aarch64/i.test(text) ? 'arm64'
			: (/(?:x86_64|x64|Win64)/i.test(text) ? 'x86_64'
				: (/(?:i[3-6]86|Win32)/i.test(text) ? 'x86' : ''));
		if (/Windows|Win32|Win64|ARM64/.test(text)) return 'win' + (arch ? ' ' + arch : '');
		if (/Android/.test(text)) return 'android' + (arch ? ' ' + arch : '');
		if (/Macintosh|Mac OS X|MacIntel/.test(text)) return 'mac';
		if (/Linux|X11|CrOS/.test(text)) return 'linux' + (arch ? ' ' + arch : '');
		if (typeof process !== 'undefined' && process.platform) {
			var arch = process.arch === 'arm64' ? 'arm64' : 'x86_64';
			if (process.platform === 'win32') return 'win ' + arch;
			if (process.platform === 'darwin') return 'mac';
			if (process.platform === 'linux') return 'linux ' + arch;
		}
		return 'unknown';
	},
	// GPU type plus one vendor word: 'hardware nvidia', 'software swiftshader', 'none'. The
	// adapter's device/description/architecture strings (the model name) are dropped on purpose;
	// a software adapter is the thing a comparison has to be able to spot at a glance.
	gpu: function (adapter, fallback) {
		if (!adapter) return 'none';
		var info = adapter.info || {};
		var vendor = String(info.vendor || '').toLowerCase().split(/[^a-z0-9]+/)[0];
		var model = String(info.description || info.device || info.architecture || '').toLowerCase();
		var software = /swiftshader|llvmpipe|lavapipe|software/.test(model) || vendor === 'google';
		if (fallback || software) {
			var implementation = /swiftshader/.test(model) || vendor === 'google' ? 'swiftshader'
				: (/llvmpipe/.test(model) ? 'llvmpipe' : (/lavapipe/.test(model) ? 'lavapipe' : (vendor || 'software')));
			return 'software ' + implementation;
		}
		// architecture class only ('ampere'), never the device/description model string
		var arch = String(info.architecture || '').toLowerCase().replace(/[^a-z0-9-]/g, '');
		return 'hardware ' + (vendor || 'unknown') + (arch ? '/' + arch : '');
	},
	// '2026-09-15 01:34 · chrome 151 · linux x86_64'
	line: function () {
		return Env.stamp() + ' · ' + Env.browser() + ' · ' + Env.platform();
	},
	// 'gpu hardware nvidia · ts-query yes' - the second half of a capture header.
	captureLine: function (adapter, fallback) {
		var ts = adapter && adapter.features && typeof adapter.features.has === 'function'
			&& adapter.features.has('timestamp-query') ? 'yes' : 'no';
		return 'gpu ' + Env.gpu(adapter, fallback) + ' · ts-query ' + ts;
	},
	// The node/headless side's half of the header: 'node 22.22.3 · linux x86_64'.
	hostLine: function () {
		if (typeof process === 'undefined') return 'unknown';
		var os = { linux: 'linux', darwin: 'mac', win32: 'win' }[process.platform] || process.platform;
		var arch = { x64: 'x86_64', arm64: 'arm64' }[process.arch] || process.arch;
		return 'node ' + String(process.version || '').replace(/^v/, '') + ' · ' + os + ' ' + arch;
	}
};
if (typeof module !== 'undefined' && module.exports) module.exports = Env;
if (typeof window !== 'undefined') window.Env = Env;
