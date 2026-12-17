// owns: headless classic-script smoke test for boot, UI wiring, Canvas2D fallback and WebGPU frame builder
// edit for: scene coverage, mock WebGPU descriptor checks, DOM/input assertions

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const dir = __dirname;
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');

// derive script load order directly from index.html, matching a browser
const scripts = [...html.matchAll(/<script\s+src="([^"]+)"><\/script>/g)].map(m => m[1]);
assert.ok(scripts.length >= 10, 'index.html lists all classic scripts');
assert.ok(!/<script[^>]+type="module"/i.test(html), 'no module scripts');
assert.ok(!/https?:\/\//i.test(html), 'no external URLs in index.html');
const css = fs.readFileSync(path.join(dir, 'style.css'), 'utf8');
assert.ok(!/https?:\/\//i.test(css), 'no external URLs in style.css');

const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]);
const globals = ['MAP', 'REPORT', 'EROSION', 'BANKS', 'SIM', 'RENDER', 'MESH', 'WEBGPU', 'SNAPSHOT', 'UI', 'APP', '$'];
for (const id of ids) assert.ok(!globals.includes(id), `HTML id "${id}" collides with global`);

function makeClassList(el) {
	const set = new Set();
	return {
		_set: set,
		add(name) { set.add(name); },
		remove(name) { set.delete(name); },
		contains(name) { return set.has(name); },
		toggle(name, force) {
			const on = force === undefined ? !set.has(name) : !!force;
			if (on) set.add(name);
			else set.delete(name);
			return on;
		},
		setFrom(str) {
			set.clear();
			for (const part of String(str || '').split(/\s+/)) if (part) set.add(part);
		},
		toString() { return Array.from(set).join(' '); },
	};
}

function makeEl(tag, id = '') {
	const listeners = new Map();
	const attrs = new Map();
	const classList = makeClassList();
	if (id) attrs.set('id', id);
	const props = {};
	const el = {
		tagName: tag.toUpperCase(),
		id,
		children: [],
		hidden: false,
		disabled: false,
		checked: false,
		value: '',
		type: '',
		width: 0,
		height: 0,
		classList,
		style: {
			setProperty(k, v) { props[k] = v; },
			getPropertyValue(k) { return props[k] || ''; },
		},
		_ctx2d: null,
		_ctxGpu: null,
		_text: '',
		_captured: [],
		appendChild(child) {
			if (child && typeof child === 'object') el.children.push(child);
			return child;
		},
		append(...items) { for (const item of items) el.appendChild(item); },
		addEventListener(type, fn) {
			if (!listeners.has(type)) listeners.set(type, []);
			listeners.get(type).push(fn);
		},
		dispatch(type, event = {}) {
			event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
			event.currentTarget = el;
			const list = listeners.get(type);
			if (list) for (const fn of list) fn(event);
		},
		setAttribute(k, v) { attrs.set(k, String(v)); },
		getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
		set className(v) { classList.setFrom(v); },
		get className() { return classList.toString(); },
		set textContent(v) { el._text = String(v); el.children.length = 0; },
		get textContent() {
			if (el.children.length === 0) return el._text;
			return el._text + el.children.map(c => c.textContent || c.data || '').join('');
		},
		getBoundingClientRect() { return { left: 0, top: 0, width: 1024, height: 768 }; },
		setPointerCapture(pid) { el._captured.push(pid); },
		blur() {},
		select() {},
		remove() {},
		getContext(kind) {
			if (kind === 'webgpu') return el._ctxGpu;
			if (kind === '2d') return el._ctx2d || makeCtx2d();
			return null;
		},
		querySelectorAll(sel) {
			const m = sel.match(/^\[([a-zA-Z0-9_-]+)\]$/);
			const out = [];
			const walk = node => {
				if (m && node.getAttribute && node.getAttribute(m[1]) !== null) out.push(node);
				if (node.children) for (const ch of node.children) walk(ch);
			};
			walk(el);
			return out;
		},
	};
	return el;
}

function makeCtx2d() {
	const grad = { addColorStop() {} };
	return {
		draws: 0,
		strokes: 0,
		fills: 0,
		setTransform() {},
		fillRect() { this.fills++; },
		save() {},
		restore() {},
		clip() {},
		drawImage() { this.draws++; },
		createRadialGradient() { return grad; },
		beginPath() {},
		closePath() {},
		moveTo() {},
		lineTo() {},
		arcTo() {},
		arc() {},
		rect() {},
		stroke() { this.strokes++; },
		fill() { this.fills++; },
		setLineDash() {},
		createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
		putImageData() {},
	};
}

function makeMockGpu() {
	const GPUBufferUsage = { VERTEX: 0x20, COPY_DST: 0x8, UNIFORM: 0x40 };
	const GPUTextureUsage = { TEXTURE_BINDING: 0x4, COPY_DST: 0x2, RENDER_ATTACHMENT: 0x10 };
	const GPUShaderStage = { VERTEX: 0x1, FRAGMENT: 0x2 };
	const GPUColorWrite = { NONE: 0x0, ALL: 0xf };
	const stats = {
		pipelines: 0,
		buffers: 0,
		textures: 0,
		writeBuffers: 0,
		writeTextures: 0,
		passes: 0,
		draws: 0,
		submits: 0,
		destroyed: 0,
		shaders: [],
	};
	const device = {
		destroyed: false,
		destroy() { this.destroyed = true; stats.destroyed++; },
		createBindGroupLayout(desc) { assert.ok(Array.isArray(desc.entries)); return desc; },
		createPipelineLayout(desc) { assert.ok(Array.isArray(desc.bindGroupLayouts)); return desc; },
		createShaderModule(desc) { assert.ok(typeof desc.code === 'string' && desc.code.length > 0); stats.shaders.push(desc.code); return desc; },
		createRenderPipeline(desc) {
			assert.ok(desc.vertex && desc.fragment && desc.depthStencil);
			assert.equal(desc.depthStencil.format, 'depth24plus-stencil8');
			assert.equal(typeof desc.depthStencil.depthWriteEnabled, 'boolean');
			assert.ok(desc.depthStencil.depthCompare);
			assert.ok(desc.fragment.targets[0].writeMask !== undefined);
			stats.pipelines++;
			return { _desc: desc };
		},
		createBuffer(desc) {
			assert.ok(desc.size > 0 && desc.size % 4 === 0, `buffer size ${desc.size} must be multiple of 4`);
			stats.buffers++;
			return { size: desc.size, usage: desc.usage, destroy() { stats.destroyed++; } };
		},
		createBindGroup(desc) { assert.ok(desc.layout && Array.isArray(desc.entries)); return desc; },
		createSampler(desc) { return desc; },
		createTexture(desc) {
			assert.ok(desc.size[0] > 0 && desc.size[1] > 0);
			assert.ok(desc.usage !== undefined);
			stats.textures++;
			return {
				width: desc.size[0],
				height: desc.size[1],
				format: desc.format,
				usage: desc.usage,
				sampleCount: desc.sampleCount || 1,
				createView() { return { format: desc.format, sampleCount: desc.sampleCount || 1 }; },
				destroy() { stats.destroyed++; },
			};
		},
		createCommandEncoder() {
			return {
				beginRenderPass(desc) {
					const ca = desc.colorAttachments[0];
					assert.ok(ca.view && ca.resolveTarget);
					assert.equal(ca.view.sampleCount, 4);
					assert.equal(ca.resolveTarget.sampleCount, 1);
					const ds = desc.depthStencilAttachment;
					assert.ok(ds.view && ds.view.sampleCount === 4);
					if (ds.depthLoadOp === 'clear') {
						assert.ok(typeof ds.depthClearValue === 'number' && ds.depthClearValue >= 0 && ds.depthClearValue <= 1, 'depthClearValue must be in [0, 1]');
					}
					stats.passes++;
					return {
						stencilRef: 0,
						pipe: null,
						vbuf: null,
						setStencilReference(r) { this.stencilRef = r; },
						setPipeline(p) { assert.ok(p); this.pipe = p; },
						setBindGroup(slot, bg) { assert.equal(slot, 0); assert.ok(bg); },
						setVertexBuffer(slot, buf) { assert.equal(slot, 0); assert.ok(buf); this.vbuf = buf; },
						draw(count, instances, first) {
							assert.ok(this.pipe && this.vbuf);
							assert.ok(count > 0 && instances === 1 && first >= 0);
							stats.draws++;
						},
						end() {},
					};
				},
				finish() { return {}; },
			};
		},
		queue: {
			writeBuffer(buf, dstOff, data, dataOff = 0, size) {
				assert.ok((buf.usage & GPUBufferUsage.COPY_DST) !== 0);
				assert.equal(dstOff % 4, 0);
				const bpe = data.BYTES_PER_ELEMENT || 1;
				const byteLen = size === undefined ? data.byteLength - dataOff * bpe : size * bpe;
				assert.equal(byteLen % 4, 0, 'writeBuffer byte size must be multiple of 4');
				assert.ok(dstOff + byteLen <= buf.size, 'writeBuffer overflow');
				stats.writeBuffers++;
			},
			writeTexture(dest, data, layout, size) {
				assert.ok((dest.texture.usage & GPUTextureUsage.COPY_DST) !== 0);
				assert.equal(layout.bytesPerRow, size.width * 4);
				assert.ok(data.byteLength >= size.width * size.height * 4);
				stats.writeTextures++;
			},
			submit(list) { assert.equal(list.length, 1); stats.submits++; },
		},
	};
	const ctxGpu = {
		configured: null,
		configure(cfg) { this.configured = cfg; },
		getCurrentTexture() {
			return { createView() { return { format: 'bgra8unorm', sampleCount: 1 }; } };
		},
	};
	const gpu = {
		getPreferredCanvasFormat: () => 'bgra8unorm',
		requestAdapter: async () => ({ requestDevice: async () => device }),
	};
	return { GPUBufferUsage, GPUTextureUsage, GPUShaderStage, GPUColorWrite, gpu, ctxGpu, device, stats };
}

function buildDom(withGpu) {
	const byId = new Map();
	const reg = (tag, id) => { const e = makeEl(tag, id); byId.set(id, e); return e; };
	const panel = reg('aside', 'panel');
	const panelToggle = reg('button', 'panel-toggle');
	const panelBody = reg('div', 'panel-body');
	panel.append(panelToggle, panelBody);
	const stage = reg('div', 'stage');
	const canv = reg('canvas', 'canv');
	const ctx2d = makeCtx2d();
	const mockGpu = withGpu ? makeMockGpu() : null;
	canv._ctx2d = ctx2d;
	canv._ctxGpu = mockGpu ? mockGpu.ctxGpu : null;
	const hint = reg('div', 'hint');
	const hintText = reg('p', 'hint-text');
	hint.append(hintText);
	stage.append(canv, hint);
	const hud = reg('footer', 'hud');
	const hudKeys = [
		'particles-wrap', 'particles', 'erosion-wrap', 'eroded', 'deposited', 'bank-wrap', 'bank',
		'cells', 'points', 'junctions', 'fps', 'paused', 'hover-river', 'hover-kind', 'hover-h',
		'hover-dh-wrap', 'hover-dh', 'hover-g', 'hover-slope', 'hover-cell', 'hover-p', 'hover-gas', 'formula',
	];
	for (const k of hudKeys) {
		const sp = makeEl('span');
		sp.setAttribute('data-hud', k);
		hud.append(sp);
	}
	const body = makeEl('body');
	body.append(panel, stage, hud);
	let copied = '';
	const document = {
		body,
		activeElement: body,
		getElementById: id => byId.get(id) || null,
		createElement: tag => makeEl(tag),
		createTextNode: data => ({ data: String(data), textContent: String(data) }),
		execCommand: () => true,
	};
	const winListeners = new Map();
	const window = {
		devicePixelRatio: 1,
		matchMedia: () => ({ matches: false }),
		addEventListener(type, fn) {
			if (!winListeners.has(type)) winListeners.set(type, []);
			winListeners.get(type).push(fn);
		},
		dispatch(type, event = {}) {
			event.preventDefault = event.preventDefault || (() => { event.defaultPrevented = true; });
			const list = winListeners.get(type);
			if (list) for (const fn of list) fn(event);
		},
	};
	const navigator = {
		gpu: mockGpu ? mockGpu.gpu : undefined,
		clipboard: { writeText: async text => { copied = text; } },
	};
	const timers = [];
	const rafs = [];
	const scope = vm.createContext({
		document,
		window,
		navigator,
		performance: { now: () => 1000 },
		requestAnimationFrame: fn => { rafs.push(fn); return rafs.length; },
		cancelAnimationFrame: () => {},
		setTimeout: fn => { timers.push(fn); return timers.length; },
		clearTimeout: () => {},
		Math, Date, Number, String, Boolean, Array, Object, Map, Set,
		ArrayBuffer, Float32Array, Float64Array, Int32Array, Uint8Array, Uint8ClampedArray,
		console,
		...(mockGpu ? {
			GPUBufferUsage: mockGpu.GPUBufferUsage,
			GPUTextureUsage: mockGpu.GPUTextureUsage,
			GPUShaderStage: mockGpu.GPUShaderStage,
			GPUColorWrite: mockGpu.GPUColorWrite,
		} : {}),
	});
	return { scope, document, window, canv, panel, panelToggle, panelBody, hint, ctx2d, mockGpu, timers, rafs, getCopied: () => copied };
}

function loadPage(scope) {
	for (const rel of scripts) {
		const full = path.resolve(dir, rel);
		vm.runInContext(fs.readFileSync(full, 'utf8'), scope, { filename: rel });
	}
}

async function run() {
	// 1. WebGPU boot + UI wiring + all scenes
	const env = buildDom(true);
	loadPage(env.scope);
	const app = vm.runInContext('APP', env.scope);
	const ui = vm.runInContext('UI', env.scope);
	const webgpu = vm.runInContext('WEBGPU', env.scope);
	const ok = await app.gpu.ready;
	assert.equal(ok, true, 'WebGPU renderer initializes cleanly');
	assert.equal(app.gpu.state, 'ready');
	assert.equal(env.mockGpu.stats.pipelines, 6, 'all 6 pipelines compiled (bg, color, inv, mark, col, htex)');
	assert.equal(env.mockGpu.stats.shaders.length, 3, 'all 3 WGSL modules created');
	assert.equal(app.scene, 'banks', 'starts in banks scene');
	assert.equal(app.viewOpts.mapView, 'height', 'starts in height map view');
	assert.equal(app.sim.W, 128 * 4 + 24, 'river world width matches 128x256 heightmap');
	assert.equal(app.sim.H, 256 * 4 + 24, 'river world height matches 128x256 heightmap');

	const assertDrawList = label => {
		const r = app.gpu;
		assert.ok(r.color.n > 0, `${label}: color mesh empty`);
		for (let i = 0; i < r.color.n; i++) {
			assert.ok(Number.isFinite(r.color.f32[i * 3]) && Number.isFinite(r.color.f32[i * 3 + 1]), `${label}: non-finite color vertex ${i}`);
		}
		for (let i = 0; i < r.tex.n; i++) {
			const q = i * 5;
			assert.ok(
				Number.isFinite(r.tex.f32[q]) && Number.isFinite(r.tex.f32[q + 1]) &&
				Number.isFinite(r.tex.f32[q + 2]) && Number.isFinite(r.tex.f32[q + 3]),
				`${label}: non-finite tex vertex ${i}`,
			);
		}
		let openStencil = 0;
		let colCount = 0;
		for (let i = 0; i < r.cmdLen; i++) {
			const p = r.cmdPipe[i];
			const s = r.cmdStart[i];
			const n = r.cmdCount[i];
			const mesh = p === webgpu.PIPE_HTEX ? r.tex : r.color;
			assert.ok(p >= 0 && p <= 5, `${label}: invalid pipeline ${p}`);
			assert.ok(n > 0 && s >= 0 && s + n <= mesh.n, `${label}: draw range ${s}+${n} > ${mesh.n}`);
			if (p === webgpu.PIPE_INV || p === webgpu.PIPE_MARK) {
				assert.equal(openStencil, 0, `${label}: nested stencil write before clear`);
				openStencil = 1;
			} else if (p === webgpu.PIPE_COL) {
				assert.equal(openStencil, 1, `${label}: stencil test without prior write`);
				openStencil = 0;
				colCount++;
			}
		}
		assert.equal(openStencil, 0, `${label}: trailing uncleared stencil`);
		assert.ok(colCount > 0, `${label}: expected shaded stencil batches`);
	};

	const scenes = [
		{ name: 'banks', river: true, mapView: 'height' },
		{ name: 'lab', river: true, mapView: 'height' },
		{ name: 'erosion', river: true, mapView: 'delta' },
		{ name: 'river', river: true, mapView: 'gradient' },
		{ name: 'river', river: true, mapView: 'off' },
		{ name: 'particles', river: false, mapView: 'total' },
		{ name: 'strata', river: false, mapView: 'total' },
		{ name: 'drift', river: false, mapView: 'total' },
		{ name: 'foam', river: false, mapView: 'total' },
		{ name: 'void', river: false, mapView: 'total' },
	];

	for (const sc of scenes) {
		app.onScene(sc.name);
		app.onMapView(sc.mapView);
		for (let f = 0; f < 6; f++) app.sim.frame(1 / 60);
		app.sim.hoverFace = app.sim.falive.length > 1 ? 1 : 0;
		app.sim.brush.x = 260;
		app.sim.brush.y = 300;
		app.sim.brush.r = 40;
		app.sim.gasMode = sc.river ? 0 : 1;
		app.lite = false;
		app.viewOpts.dots = true;
		app.viewOpts.fill = true;
		app.drawFrame();
		assertDrawList(`${sc.name}/${sc.mapView} full`);

		const hasBg = Array.from(app.gpu.cmdPipe.subarray(0, app.gpu.cmdLen)).includes(webgpu.PIPE_BG);
		const hasTex = Array.from(app.gpu.cmdPipe.subarray(0, app.gpu.cmdLen)).includes(webgpu.PIPE_HTEX);
		const expectTerrain = sc.river && sc.mapView !== 'off';
		assert.equal(hasTex, expectTerrain, `${sc.name}/${sc.mapView}: terrain presence`);
		assert.equal(hasBg, !expectTerrain, `${sc.name}/${sc.mapView}: background gradient presence`);

		app.lite = true;
		app.viewOpts.dots = false;
		app.viewOpts.fill = false;
		app.drawFrame();
		assert.ok(app.gpu.cmdLen > 0, `${sc.name}/${sc.mapView}: lite draw empty`);
	}

	// 2. UI controls, shortcuts, pointer, drawer and reports
	app.onScene('banks');
	assert.equal(ui.sections.banks.hidden, false);
	assert.equal(ui.sections.particles.hidden, true);
	assert.equal(ui.sliders.get('bankErode').row.hidden, true);
	app.onScene('erosion');
	assert.equal(ui.sections.banks.hidden, true);
	assert.equal(ui.sections.erosion.hidden, false);
	assert.equal(ui.sliders.get('bankErode').row.hidden, false);
	app.mapViewManual = false;
	app.onScene('river');
	assert.equal(app.viewOpts.mapView, 'total', 'delta switches to total on river');
	assert.equal(ui.segs.mapView.buttons.get('delta').hidden, true);

	env.panelToggle.dispatch('click');
	assert.equal(ui.open, true);
	assert.equal(env.panel.classList.contains('open'), true);

	env.window.dispatch('keydown', { key: ' ' });
	assert.equal(app.params.paused, true);
	assert.equal(ui.hud.paused.hidden, false);
	env.window.dispatch('keydown', { key: ' ' });
	assert.equal(app.params.paused, false);

	const r0 = app.params.brushRadius;
	env.canv.dispatch('wheel', { deltaY: -10 });
	assert.equal(app.params.brushRadius, r0 + 3);
	env.window.dispatch('keydown', { key: '[' });
	assert.equal(app.params.brushRadius, r0 - 1);

	env.canv.dispatch('pointerdown', { clientX: 500, clientY: 300, button: 0, pointerId: 1, pointerType: 'mouse' });
	assert.equal(app.touched, true);
	assert.equal(env.hint.classList.contains('faded'), true);

	app.onScene('void');
	env.canv.dispatch('pointerdown', { clientX: 500, clientY: 300, button: 0, pointerId: 2, pointerType: 'mouse' });
	assert.equal(app.sim.gasMode, 1, 'LMB adds gas in void scene');
	env.canv.dispatch('pointerup', { buttons: 0, pointerType: 'mouse' });
	assert.equal(app.sim.gasMode, 0);

	app.onScene('banks');
	app.onCopyParams();
	assert.ok(env.getCopied().includes('sim scene=banks'), 'copy parameters includes header');
	app.onCopyTopology();
	assert.ok(env.getCopied().includes('bankMetrics '), 'copy topology includes bank metrics');
	assert.equal(ui.copyBtns.topology.btn.textContent, 'Copied');

	app.onParam('spawnRate', 42);
	assert.equal(app.params.spawnRate, 42);
	app.onResetRiverDefaults();
	assert.equal(app.params.spawnRate, 18, 'river defaults reset restores banks preset');

	app.destroy();
	assert.equal(env.mockGpu.device.destroyed, true, 'destroy releases GPU device');

	// 3. Canvas2D fallback when navigator.gpu is absent
	const fb = buildDom(false);
	const origErr = console.error;
	console.error = () => {};
	loadPage(fb.scope);
	const fbApp = vm.runInContext('APP', fb.scope);
	const fbOk = await fbApp.gpu.ready;
	console.error = origErr;
	assert.equal(fbOk, false);
	await Promise.resolve();
	assert.ok(fbApp.ctx2d, 'acquires 2D fallback context when WebGPU unavailable');
	fbApp.drawFrame();
	assert.ok(fb.ctx2d.draws > 0 && fb.ctx2d.strokes > 0, '2D fallback renders terrain and films');
	fbApp.onScene('void');
	fbApp.drawFrame();
	assert.ok(fb.ctx2d.fills > 0, '2D fallback renders void scene');
	fbApp.destroy();

	console.log(`SMOKE PASS scenes=${scenes.length} passes=${env.mockGpu.stats.passes} draws=${env.mockGpu.stats.draws} textures=${env.mockGpu.stats.writeTextures}`);
}

run().catch(err => {
	console.error(err);
	process.exitCode = 1;
});
