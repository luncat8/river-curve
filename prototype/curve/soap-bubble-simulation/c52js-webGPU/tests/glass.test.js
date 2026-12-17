// owns: headless Node unit tests for the 3D glass/mercury overlay (V0 inertness, camera, V1 Poisson relief, V3 water ledger, WGSL invariants, mock-GPU render lifecycle)
// edit for: adding CPU/mock-GPU regressions for glass/* modules or the 5 host touch points

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadGlassSandbox(opts) {
	const search = opts && opts.search ? opts.search : '';
	const ctx = {
		console,
		Math,
		Number,
		Array,
		Object,
		Float32Array,
		Float64Array,
		Int32Array,
		Uint32Array,
		Uint16Array,
		Uint8Array,
		ArrayBuffer,
		DataView,
		Map,
		Set,
		Promise,
		URLSearchParams,
		performance: { now: () => 0 },
		requestAnimationFrame: () => 1,
		cancelAnimationFrame: () => {},
		GPUBufferUsage: { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8, COPY_SRC: 4 },
		GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 },
		GPUTextureUsage: { RENDER_ATTACHMENT: 16, TEXTURE_BINDING: 4, COPY_SRC: 1 },
		GPUColorWrite: { ALL: 15 },
		location: { search },
		document: {
			createElement(tag) {
				return {
					tag,
					className: '',
					textContent: '',
					style: { setProperty() {} },
					hidden: false,
					children: [],
					attributes: {},
					classList: { toggle() {} },
					append(...nodes) { this.children.push(...nodes); },
					appendChild(n) { this.children.push(n); return n; },
					setAttribute(k, v) { this.attributes[k] = v; },
					addEventListener() {},
				};
			},
			createTextNode(t) { return { text: t }; },
		},
	};
	ctx.window = ctx;
	ctx.globalThis = ctx;
	vm.createContext(ctx);
	const files = [
		'../../../../map.js', '../../../../report.js',
		'erosion.js', 'banks.js', 'sim.js', 'mesh.js',
		'glass/camera.js', 'glass/relief.js', 'glass/geom.js',
		'glass/shaders.js', 'glass/renderer.js', 'glass/panel.js', 'glass/glass.js',
	];
	for (const rel of files) {
		vm.runInContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), ctx, { filename: rel });
	}
	Object.assign(ctx, vm.runInContext('({ SIM, EROSION, MAP, BANKS, MESH })', ctx));
	return ctx;
}

function makeMockDevice() {
	const log = {
		shaders: [],
		pipelines: [],
		buffers: [],
		textures: [],
		passes: [],
		submits: 0,
		configures: 0,
		draws: 0,
		drawIndexed: 0,
	};
	const device = {
		createBindGroupLayout: d => ({ kind: 'bgl', d }),
		createPipelineLayout: d => ({ kind: 'pl', d }),
		createBindGroup: d => ({ kind: 'bg', d }),
		createSampler: d => ({ kind: 'sampler', d }),
		createShaderModule: d => { log.shaders.push(d); return { label: d.label, code: d.code }; },
		createRenderPipeline: d => { log.pipelines.push(d); return { label: d.label, d }; },
		createBuffer: d => {
			const b = { label: d.label, size: d.size, usage: d.usage, destroyed: false, destroy() { this.destroyed = true; } };
			log.buffers.push(b);
			return b;
		},
		createTexture: d => {
			const t = {
				label: d.label, size: d.size, sampleCount: d.sampleCount, format: d.format, usage: d.usage,
				destroyed: false,
				createView() { return { tex: t }; },
				destroy() { this.destroyed = true; },
			};
			log.textures.push(t);
			return t;
		},
		createCommandEncoder() {
			return {
				beginRenderPass(desc) {
					// snapshot descriptor fields at begin time since descriptors are reused
					const ca = desc.colorAttachments[0];
					const da = desc.depthStencilAttachment;
					log.passes.push({
						loadOp: ca.loadOp,
						storeOp: ca.storeOp,
						hasResolve: !!ca.resolveTarget,
						resolveView: ca.resolveTarget || ca.view,
						depth: da ? {
							depthReadOnly: !!da.depthReadOnly,
							hasLoadOp: 'depthLoadOp' in da,
							hasStoreOp: 'depthStoreOp' in da,
						} : null,
					});
					const writableTex = new Set();
					if (ca.view && ca.view.tex) writableTex.add(ca.view.tex);
					if (ca.resolveTarget && ca.resolveTarget.tex) writableTex.add(ca.resolveTarget.tex);
					if (da && !da.depthReadOnly && da.view && da.view.tex) writableTex.add(da.view.tex);
					return {
						setPipeline() {},
						setBindGroup(slot, bg) {
							if (!bg || !bg.d || !bg.d.entries) return;
							for (const e of bg.d.entries) {
								if (e.resource && e.resource.tex) {
									assert.equal(writableTex.has(e.resource.tex), false,
										`texture ${e.resource.tex.label} bound as read-only while also writable in the same pass`);
								}
							}
						},
						setVertexBuffer() {},
						setIndexBuffer() {},
						draw() { log.draws++; },
						drawIndexed() { log.drawIndexed++; },
						end() {},
					};
				},
				finish() { return { cmd: true }; },
			};
		},
		queue: {
			writeBuffer(buf, offset, data, dataOffset, size) {
				assert.equal(offset % 4, 0, 'writeBuffer offset 4-byte aligned');
				if (size !== undefined) {
					const bytes = size * data.BYTES_PER_ELEMENT;
					assert.ok(offset + bytes <= buf.size, `writeBuffer overflow on ${buf.label}: ${bytes} > ${buf.size}`);
				}
			},
			submit() { log.submits++; },
		},
	};
	const swapView = { swap: true };
	const ctx = {
		configure() { log.configures++; },
		getCurrentTexture() { return { createView() { return swapView; } }; },
	};
	return { device, ctx, swapView, log };
}

test('glass scripts parse and stay strictly inert on load without ?glass=1', () => {
	const g = loadGlassSandbox({ search: '' });
	assert.equal(g.window.GLASS.isMounted(), false);
	assert.equal(g.window.GLASS.wantFromLocation(), false);
	const gOn = loadGlassSandbox({ search: '?foo=1&glass=1' });
	assert.equal(gOn.window.GLASS.wantFromLocation(), true);
	assert.equal(gOn.window.GLASS.isMounted(), false);
});

test('camera rayFromPixel and rayToGround intersect the target ground plane accurately', () => {
	const { GLASS_CAMERA } = loadGlassSandbox();
	const cam = GLASS_CAMERA.create();
	GLASS_CAMERA.frameBox(cam, 250, 400, 18, 200, 320);
	const hit = { x: 0, y: 0, t: 0 };
	assert.ok(GLASS_CAMERA.rayToGround(cam, 400, 300, 800, 600, 18, hit), 'center ray hits ground plane');
	assert.ok(Math.abs(hit.x - 250) < 0.05, `hit.x=${hit.x}`);
	assert.ok(Math.abs(hit.y - 400) < 0.05, `hit.y=${hit.y}`);
	// WebGPU NDC z of target lies strictly inside [0, 1]
	GLASS_CAMERA.update(cam, 800 / 600);
	const m = cam.viewProj;
	const cz = m[2] * 250 + m[6] * 18 + m[10] * 400 + m[14];
	const cw = m[3] * 250 + m[7] * 18 + m[11] * 400 + m[15];
	const ndcZ = cz / cw;
	assert.ok(ndcZ > 0 && ndcZ < 1, `ndcZ=${ndcZ}`);
});

test('V1 face classifier matches live scene topology across lab, banks, foam, void and strata', () => {
	const { SIM, GLASS } = loadGlassSandbox();
	const countBubbles = (scene, frames, w = 536, h = 900) => {
		const p = Object.assign(SIM.defaultParams(), SIM.erosionDefaults());
		const sim = SIM.create(w, h, p, 99);
		sim.reset(scene);
		for (let i = 0; i < frames; i++) sim.frame(1 / 60);
		const groups = sim.getFaceLoops();
		let n = 0;
		for (const gr of groups) if (GLASS.isBubbleFace(sim, gr.face, gr)) n++;
		return { n, total: groups.length };
	};
	assert.equal(countBubbles('lab', 10).n, 5);
	assert.equal(countBubbles('banks', 10).n, 0);
	const foam = countBubbles('foam', 10, 900, 560);
	assert.equal(foam.n, foam.total - 1, `foam ${foam.n}/${foam.total}`);
	assert.equal(foam.n, 38);
	assert.equal(countBubbles('void', 10).n, 1);
	assert.equal(countBubbles('strata', 10).n, 8);
});

test('V1 Poisson relief is pinned at rim, strictly monotone in pressure, and zero-alloc in steady state', () => {
	const { SIM, GLASS_RELIEF, GLASS_GEOM, GLASS } = loadGlassSandbox();
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	const groups = sim.getFaceLoops();
	const relief = GLASS_RELIEF.create(64);
	const geom = GLASS_GEOM.create();
	const params = GLASS.defaultParams();
	GLASS_RELIEF.update(relief, sim, groups, params);
	GLASS_GEOM.buildLive(geom, sim, groups, relief, params);
	assert.equal(geom.shellCount, 5);
	assert.ok(geom.rimCount > 0);
	assert.equal(geom.rimMaxH, 0);
	assert.ok(geom.glassV.n > 0);

	// steady-state rebuilds must not allocate typed arrays
	const a0 = relief.allocs + GLASS_GEOM.totalAllocs(geom);
	for (let k = 0; k < 5; k++) {
		GLASS_RELIEF.update(relief, sim, groups, params);
		GLASS_GEOM.buildLive(geom, sim, groups, relief, params);
	}
	assert.equal(relief.allocs + GLASS_GEOM.totalAllocs(geom) - a0, 0);

	// apex monotone in fP
	const bf = groups.find(gr => GLASS.isBubbleFace(sim, gr.face, gr)).face;
	const heights = [];
	for (const p of [0.5, 1.0, 2.0]) {
		sim.fP[bf] = p;
		GLASS_RELIEF.update(relief, sim, groups, params);
		let apex = 0;
		for (let s = 0; s < relief.count; s++) if (relief.fIndex[s] === bf) apex = relief.fApex[s];
		heights.push(apex);
	}
	assert.ok(heights[0] < heights[1] && heights[1] < heights[2], `apex ${heights}`);
});

test('V3 water solver matches EROSION.measure ledger, respects meniscus width, and never mutates sim.erosion', () => {
	const { SIM, EROSION, GLASS_RELIEF, GLASS_GEOM, GLASS } = loadGlassSandbox();
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	const hashBefore = GLASS.simStateHash(sim);
	const erMaskBefore = new Uint8Array(sim.erosion.wetMask);

	const relief = GLASS_RELIEF.create(32);
	const geom = GLASS_GEOM.create();
	const params = GLASS.defaultParams();
	GLASS_RELIEF.update(relief, sim, sim.getFaceLoops(), params);
	GLASS_GEOM.buildWater(geom, sim, relief, params.hScale);
	assert.deepEqual(sim.erosion.wetMask, erMaskBefore, 'sim.erosion.wetMask untouched');
	assert.equal(GLASS.simStateHash(sim), hashBefore, 'sim state untouched');

	const measured = EROSION.measure(sim.erosion, sim);
	assert.equal(relief.interiorWetCount, measured.wetCells);
	assert.equal(geom.waterCellQuads, relief.wetCount);
	assert.ok(relief.wetCount > 0);
	for (let i = 0; i < relief.wetScratch.wetMask.length; i++) {
		if (!relief.wetScratch.wetMask[i]) assert.equal(relief.waterDepth[i], 0);
	}

	// Custom wet mask: meniscus peak sits on shore cell and decays to 0 beyond meniscusWidth
	const nx = 24, ny = 24;
	const h = new Float32Array(nx * ny).fill(0.2);
	const wet = new Uint8Array(nx * ny);
	for (let y = 6; y < 18; y++) for (let x = 6; x < 18; x++) wet[y * nx + x] = 1;
	GLASS_RELIEF.solveWaterFromMask(relief, nx, ny, h, wet, 0, { baseWaterDepth: 0.02, meniscusAmp: 0.01, meniscusWidth: 3 });
	assert.equal(relief.waterDist[12 * nx + 6], 1);
	assert.ok(relief.waterDist[12 * nx + 12] >= 6);
	assert.ok(relief.waterDepth[12 * nx + 6] > relief.waterDepth[12 * nx + 12], 'shore meniscus raises rim above interior');
	assert.ok(Math.abs(relief.waterDepth[12 * nx + 6] - 0.03) < 1e-6, 'shore meniscus equals mAmp');
	assert.ok(Math.abs(relief.waterDepth[12 * nx + 9] - (0.02 + 0.01 * Math.exp(-1))) < 1e-6, 'meniscus decays by 1/e at mW');
	GLASS_GEOM.buildWater(geom, {
		cx: 100, cy: 100, hx: 100, hy: 100, map: { heights: h, tilt: 0 },
	}, relief, 100);
	assert.equal(geom.waterCellQuads, 12 * 12);
});

test('WGSL shaders match struct layout, entry points, and non-uniform sampling invariants', () => {
	const { GLASS_SHADERS } = loadGlassSandbox();
	assert.equal(GLASS_SHADERS.UNIFORM_FLOATS, 80);
	assert.equal(GLASS_SHADERS.UNIFORM_BYTES, 320);

	const sources = {
		sky: GLASS_SHADERS.sky(),
		terrain: GLASS_SHADERS.terrain(),
		solid: GLASS_SHADERS.solid(),
		water: GLASS_SHADERS.water(),
		liveGlass: GLASS_SHADERS.liveGlass(),
		gallery: GLASS_SHADERS.gallery(),
	};
	const WGSL_RESERVED = new Set([
		'NULL', 'Self', 'abstract', 'active', 'alignas', 'alignof', 'as', 'asm', 'asm_fragment',
		'async', 'attribute', 'auto', 'await', 'become', 'binding_array', 'cast', 'catch', 'class',
		'co_await', 'co_return', 'co_yield', 'coherent', 'column_major', 'common', 'compile',
		'compile_fragment', 'concept', 'const_cast', 'consteval', 'constexpr', 'constinit',
		'crate', 'debugger', 'decltype', 'delete', 'demote', 'demote_to_helper', 'do',
		'dynamic_cast', 'enum', 'explicit', 'export', 'extends', 'extern', 'external',
		'fallthrough', 'filter', 'final', 'finally', 'friend', 'from', 'fxgroup', 'get', 'goto',
		'groupshared', 'highp', 'impl', 'implements', 'import', 'inline', 'instanceof',
		'interface', 'layout', 'lowp', 'macro', 'macro_rules', 'match', 'mediump', 'meta',
		'mod', 'module', 'move', 'mut', 'mutable', 'namespace', 'new', 'nil', 'noexcept',
		'noinline', 'nointerpolation', 'non_coherent', 'noncoherent', 'noperspective', 'null',
		'nullptr', 'of', 'operator', 'package', 'packoffset', 'partition', 'pass', 'patch',
		'pixelfragment', 'precise', 'precision', 'premerge', 'priv', 'protected', 'pub',
		'public', 'readonly', 'ref', 'regardless', 'register', 'reinterpret_cast', 'require',
		'resource', 'restrict', 'self', 'set', 'shared', 'sizeof', 'smooth', 'snorm', 'static',
		'static_assert', 'static_cast', 'std', 'subroutine', 'super', 'target', 'template',
		'this', 'thread_local', 'throw', 'trait', 'try', 'type', 'typedef', 'typeid', 'typename',
		'typeof', 'union', 'unless', 'unorm', 'unsafe', 'unsized', 'use', 'using', 'varying',
		'virtual', 'volatile', 'wgsl', 'where', 'with', 'writeonly', 'yield',
	]);
	for (const [name, code] of Object.entries(sources)) {
		const stripped = code.replace(/\/\/.*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
		for (const m of stripped.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
			assert.equal(WGSL_RESERVED.has(m[1]), false, `${name} uses WGSL reserved word '${m[1]}'`);
		}
		assert.doesNotMatch(code, /\btextureSample\s*\(/, `${name} must use textureSampleLevel`);
		assert.doesNotMatch(code, /\b(?:vec3|vec2|vec4|mat4)\s*\(/, `${name} must use WGSL vecN<f32>/mat4x4<f32>`);
		assert.doesNotMatch(code, /\bdiscard\s*;/, `${name} avoids unexpected discard`);
		// verify balanced braces
		let depth = 0;
		for (const ch of code) {
			if (ch === '{') depth++;
			if (ch === '}') depth--;
			assert.ok(depth >= 0, `${name} unbalanced }`);
		}
		assert.equal(depth, 0, `${name} unbalanced {`);
	}
	assert.match(sources.sky, /fn vs_sky\b/);
	assert.match(sources.sky, /fn fs_sky\b/);
	assert.match(sources.terrain, /fn vs_terrain\b/);
	assert.match(sources.terrain, /fn fs_terrain\b/);
	assert.match(sources.solid, /fn vs_solid\b/);
	assert.match(sources.solid, /fn fs_solid\b/);
	assert.match(sources.water, /fn vs_water\b/);
	assert.match(sources.water, /fn fs_water\b/);
	assert.match(sources.liveGlass, /@group\(1\) @binding\(3\) var<storage, read> reliefH/);
	assert.match(sources.liveGlass, /@group\(1\) @binding\(4\) var<storage, read> reliefInfo/);
	assert.match(sources.liveGlass, /fn sampleRelief\b/);
	assert.match(sources.liveGlass, /fn vs_glass_outer\b/);
	assert.match(sources.liveGlass, /fn vs_glass_inner\b/);
	assert.match(sources.liveGlass, /fn fs_glass_outer\b/);
	assert.match(sources.liveGlass, /fn fs_glass_inner\b/);
	assert.match(sources.liveGlass, /texture_depth_multisampled_2d/);
	assert.match(sources.gallery, /fn vs_gallery\b/);
	assert.match(sources.gallery, /fn fs_gallery\b/);
	assert.match(sources.gallery, /sh\.props\.x/);
});

test('mock-GPU mount, live multi-pass, gallery 1-pass, wall=0 skip, and unmount teardown', () => {
	const { SIM, GLASS } = loadGlassSandbox();
	const mock = makeMockDevice();
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);

	const ok = GLASS.mount({
		device: mock.device,
		ctx: mock.ctx,
		format: 'bgra8unorm',
		canvas: { width: 320, height: 480, addEventListener() {}, removeEventListener() {} },
		sim,
		interactive: false,
	});
	assert.equal(ok, true);
	assert.equal(mock.log.configures, 0, 'never calls ctx.configure on borrowed context');
	assert.equal(mock.log.shaders.length, 6);
	assert.equal(mock.log.pipelines.length, 7);

	// Live frame with bubbles: single submit, opaque pass resolves to sceneTex, glass passes use depthReadOnly without load/store ops
	GLASS.frame(sim, { mapView: 'height' });
	assert.equal(mock.log.submits, 1);
	assert.ok(mock.log.passes.length >= 3, `passes=${mock.log.passes.length}`);
	assert.equal(mock.log.passes[0].loadOp, 'clear');
	assert.equal(mock.log.passes[0].storeOp, 'store');
	for (let i = 1; i < mock.log.passes.length; i++) {
		const p = mock.log.passes[i];
		assert.equal(p.loadOp, 'load');
		assert.equal(p.depth.depthReadOnly, true);
		assert.equal(p.depth.hasLoadOp, false);
		assert.equal(p.depth.hasStoreOp, false);
	}
	assert.equal(mock.log.passes[mock.log.passes.length - 1].resolveView, mock.swapView);

	// wall = 0 skips Pass 2 and resolves straight to swapchain
	mock.log.passes.length = 0;
	GLASS._inst.params.wall = 0;
	GLASS.frame(sim, { mapView: 'height' });
	assert.equal(mock.log.passes.length, 1);
	assert.equal(mock.log.passes[0].resolveView, mock.swapView);

	// Gallery mode: single 1x pass with no depth attachment directly to swapchain
	mock.log.passes.length = 0;
	GLASS.setMode('gallery32');
	assert.equal(GLASS._inst.geom.galleryCount, 32);
	GLASS.frame(sim, {});
	assert.equal(mock.log.passes.length, 1);
	assert.equal(mock.log.passes[0].depth, null);
	assert.equal(mock.log.passes[0].resolveView, mock.swapView);

	// Unmount destroys every glass-owned buffer and texture
	GLASS.unmount();
	assert.equal(GLASS.isMounted(), false);
	assert.ok(mock.log.buffers.every(b => b.destroyed), 'all glass buffers destroyed');
	assert.ok(mock.log.textures.every(t => t.destroyed), 'all glass textures destroyed');
});

test('webgpu-smoke.html keeps glass registered and out of default ORDER; suite-glass <= 600 lines', () => {
	const html = fs.readFileSync(path.join(ROOT, 'webgpu-smoke.html'), 'utf8');
	assert.match(html, /harness\/suite-glass\.js/);
	const orderMatch = html.match(/var ORDER = \[([^\]]+)\]/);
	assert.ok(orderMatch, 'ORDER array present');
	assert.doesNotMatch(orderMatch[1], /'glass'|"glass"/, 'glass stays off ORDER until real-browser V2 passes');
	const suite = fs.readFileSync(path.join(ROOT, 'harness/suite-glass.js'), 'utf8');
	assert.match(suite, /^\/\/ owns: /);
	const lines = suite.split('\n').length;
	assert.ok(lines <= 600, `suite-glass.js is ${lines} lines (> 600)`);
});

test('all generated terrain, water and glass triangles are finite and CCW upward (+Y)', () => {
	const { SIM, GLASS_RELIEF, GLASS_GEOM, GLASS } = loadGlassSandbox();
	for (const scene of ['lab', 'foam']) {
		const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
		sim.reset(scene);
		for (let i = 0; i < 10; i++) sim.frame(1 / 60);
		const relief = GLASS_RELIEF.create(128);
		const geom = GLASS_GEOM.create();
		GLASS_RELIEF.update(relief, sim, sim.getFaceLoops(), GLASS.defaultParams());
		GLASS_GEOM.buildLive(geom, sim, sim.getFaceLoops(), relief, GLASS.defaultParams());

		for (let i = 0; i < geom.terrainV.n; i++) assert.ok(Number.isFinite(geom.terrainV.data[i]));
		for (let i = 0; i < geom.glassV.n; i++) assert.ok(Number.isFinite(geom.glassV.data[i]));
		for (let i = 0; i + 3 <= geom.terrainI.n; i += 3) {
			const a = geom.terrainI.data[i] * 8, b = geom.terrainI.data[i + 1] * 8, c = geom.terrainI.data[i + 2] * 8;
			const v = geom.terrainV.data;
			const ny = (v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]);
			assert.ok(ny >= -1e-6, `${scene} terrain CW tri ny=${ny}`);
		}
		for (let i = 0; i + 30 <= geom.glassV.n; i += 30) {
			const v = geom.glassV.data;
			const ny = (v[i + 12] - v[i + 2]) * (v[i + 20] - v[i]) - (v[i + 10] - v[i]) * (v[i + 22] - v[i + 2]);
			assert.ok(ny >= -1e-6, `${scene} glass CW tri ny=${ny}`);
			assert.ok(v[i + 4] > 0 && v[i + 14] > 0 && v[i + 24] > 0, `${scene} glass normal points up`);
		}
	}
});

test('GLASS_RELIEF.ensureFaces preserves prior slots when growing and skips ambient face triangulation', () => {
	const { SIM, GLASS_RELIEF, GLASS_GEOM, GLASS } = loadGlassSandbox();
	const sim = SIM.create(1450, 862, SIM.defaultParams(), 1);
	sim.reset('foam');
	for (let f = 0; f < 25; f++) sim.frame(1 / 60);
	const groups = sim.getFaceLoops();
	const params = GLASS.defaultParams();
	const rSmall = GLASS_RELIEF.create(4);
	// simulate mid-loop growth explicitly via direct ensureFaces after seeding a slot
	rSmall.fGroup[0] = 7;
	GLASS_RELIEF.ensureFaces(rSmall, 16);
	assert.equal(rSmall.fGroup[0], 7, 'ensureFaces preserves existing slot data on resize');

	const rRef = GLASS_RELIEF.create(512);
	GLASS_RELIEF.update(rSmall, sim, groups, params);
	GLASS_RELIEF.update(rRef, sim, groups, params);
	assert.equal(rSmall.count, rRef.count);
	for (let s = 0; s < rRef.count; s++) {
		assert.equal(rSmall.fGroup[s], rRef.fGroup[s]);
		assert.equal(rSmall.fIndex[s], rRef.fIndex[s]);
	}
	const geom = GLASS_GEOM.create();
	GLASS_GEOM.buildLive(geom, sim, groups, rSmall, params);
	assert.ok(geom.glassV.n <= GLASS_GEOM.MAX_GLASS_VERTS * 10, `glassV.n=${geom.glassV.n}`);
	// ambient face (non-bubble) stays untriangulated both when polar fan skips ear-clipping and after direct caching
	const ambientIdx = groups.findIndex(gr => !GLASS.isBubbleFace(sim, gr.face, gr));
	assert.ok(ambientIdx >= 0);
	assert.equal(geom.triOff[ambientIdx], -1, 'ambient face skipped by cacheTriangulations');
	geom.starFlag[0] = 0;
	GLASS_GEOM.cacheTriangulations(geom, groups, rSmall, sim.nx, sim.ny);
	assert.equal(geom.triOff[ambientIdx], -1, 'ambient face still skipped when ear-clipping runs');
	assert.ok(geom.triOff[rSmall.fGroup[0]] >= 0, 'non-star bubble face gets cached triangulation');
});

test('GLASS_RENDERER clamps vertex and relief buffers to device limits', () => {
	const { SIM, GLASS_RELIEF, GLASS } = loadGlassSandbox();
	const mock = makeMockDevice();
	mock.device.limits = { maxBufferSize: 16384, maxStorageBufferBindingSize: 8192 };
	const origCreate = mock.device.createBuffer;
	mock.device.createBuffer = d => {
		const isStorage = (d.usage & 0x0080) !== 0;
		const lim = isStorage ? 8192 : 16384;
		assert.ok(d.size <= lim, `buffer ${d.label} exceeded limit: ${d.size} > ${lim}`);
		return origCreate(d);
	};
	const sim = SIM.create(900, 560, SIM.defaultParams(), 99);
	sim.reset('foam');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	GLASS.mount({
		device: mock.device,
		ctx: mock.ctx,
		format: 'bgra8unorm',
		canvas: { width: 320, height: 240, addEventListener() {}, removeEventListener() {} },
		sim,
		interactive: false,
	});
	GLASS.frame(sim, {});
	const r = GLASS._inst.renderer;
	assert.ok(r.glassVerts * 40 <= 16384);
	assert.equal(r.glassVerts % 3, 0);
	assert.ok(r.reliefSlots * GLASS_RELIEF.G2 * 4 <= 8192);
	assert.equal(r.u[72], GLASS_RELIEF.GRID);
	assert.equal(r.u[73], r.reliefSlots);
	GLASS.unmount();
});

test('Shortley-Weller Poisson + cubic B-spline relief and polar fan are smooth, accurate, and slot-packed', () => {
	const { SIM, GLASS_RELIEF, GLASS_GEOM, GLASS } = loadGlassSandbox();
	const N = 64, R = 100, cx = 200, cy = 200;
	const nx = new Float64Array(N), ny = new Float64Array(N);
	const loop = [];
	for (let i = 0; i < N; i++) {
		const a = (i / N) * Math.PI * 2;
		nx[i] = cx + Math.cos(a) * R;
		ny[i] = cy + Math.sin(a) * R;
		loop.push(i);
	}
	const rel = GLASS_RELIEF.create(4);
	const gain = GLASS_RELIEF.MEMBRANE_GAIN;
	GLASS_RELIEF.solveFace(rel, 0, 0, 0, [loop], nx, ny, 1.0, Math.PI * R * R, 0.25, gain, false);
	// exact paraboloid on disk of radius R with ∇²h = -1 is (R² - r²)/4, scaled by gain / R
	const idealApex = (R * R * 0.25) * (gain / R);
	assert.ok(Math.abs(rel.fApex[0] - idealApex) / idealApex < 0.01, `apex=${rel.fApex[0]} ideal=${idealApex}`);

	const grad = { gx: 0, gy: 0 };
	let sumG = 0, sumG2 = 0, maxAng = 0;
	for (let k = 0; k < 120; k++) {
		const a = (k / 120) * Math.PI * 2;
		const x = cx + Math.cos(a) * R * 0.75;
		const y = cy + Math.sin(a) * R * 0.75;
		GLASS_RELIEF.sampleBSpline(rel, 0, x, y, grad);
		const gm = Math.hypot(grad.gx, grad.gy);
		sumG += gm;
		sumG2 += gm * gm;
		const ang = Math.acos(Math.max(-1, Math.min(1, (-grad.gx * Math.cos(a) - grad.gy * Math.sin(a)) / gm)));
		if (ang > maxAng) maxAng = ang;
	}
	const meanG = sumG / 120;
	const cvG = Math.sqrt(Math.max(0, sumG2 / 120 - meanG * meanG)) / meanG;
	assert.ok(cvG < 0.005, `radial gradient CV=${cvG}`);
	assert.ok(maxAng < (1.0 * Math.PI) / 180, `max gradient angle err=${maxAng}`);

	// analytical B-spline gradient matches finite differences on the same C2 field
	const eps = 1e-2;
	const px = cx + 31.4, py = cy - 42.7;
	GLASS_RELIEF.sampleBSpline(rel, 0, px, py, grad);
	const fdx = (GLASS_RELIEF.sampleHeight(rel, 0, px + eps, py) - GLASS_RELIEF.sampleHeight(rel, 0, px - eps, py)) / (2 * eps);
	const fdy = (GLASS_RELIEF.sampleHeight(rel, 0, px, py + eps) - GLASS_RELIEF.sampleHeight(rel, 0, px, py - eps)) / (2 * eps);
	assert.ok(Math.abs(grad.gx - fdx) < 1e-4 && Math.abs(grad.gy - fdy) < 1e-4, `grad mismatch ${grad.gx} vs ${fdx}`);

	// concave (non-star) polygon triggers fallback; live lab uses polar fan and packs slot into attr.z
	const cnx = new Float64Array([0, 100, 100, 30, 30, 100, 100, 0]);
	const cny = new Float64Array([0, 0, 20, 20, 80, 80, 100, 100]);
	assert.equal(GLASS_GEOM.isStarShaped([0, 1, 2, 3, 4, 5, 6, 7], 50, 50, cnx, cny), false);
	assert.equal(GLASS_GEOM.isStarShaped(loop, cx, cy, nx, ny), true);

	const sim = SIM.create(536, 900, SIM.defaultParams(), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	const groups = sim.getFaceLoops();
	const rLive = GLASS_RELIEF.create(16);
	const geom = GLASS_GEOM.create();
	GLASS_RELIEF.update(rLive, sim, groups, GLASS.defaultParams());
	GLASS_GEOM.buildLive(geom, sim, groups, rLive, GLASS.defaultParams());
	assert.equal(geom.rimMaxH, 0);
	assert.ok(rLive.count > 0);
	for (let s = 0; s < rLive.count; s++) assert.equal(geom.starFlag[s], 1);
	const d = geom.glassV.data;
	const seen = new Set();
	for (let i = 0; i < geom.glassV.n; i += 10) {
		const slot = d[i + 8];
		assert.ok(Number.isInteger(slot) && slot >= 0 && slot < rLive.count, `bad slot attr.z=${slot}`);
		seen.add(slot);
	}
	assert.equal(seen.size, rLive.count, 'every bubble slot emitted into glassV');
	const a0 = rLive.allocs + geom.allocs;
	GLASS_RELIEF.update(rLive, sim, groups, GLASS.defaultParams());
	GLASS_GEOM.buildLive(geom, sim, groups, rLive, GLASS.defaultParams());
	assert.equal(rLive.allocs + geom.allocs, a0, 'zero steady-state allocs');
});

test('camera attach obeys canOrbit gate, panel omits separate Stage selector, and pickGround hits dish/terrain', () => {
	const { SIM, GLASS_CAMERA, GLASS_PANEL, GLASS, document } = loadGlassSandbox();
	const listeners = {};
	const canvas = {
		width: 400,
		height: 300,
		addEventListener(k, fn) { listeners[k] = fn; },
		removeEventListener() {},
		setPointerCapture() {},
	};
	const cam = GLASS_CAMERA.create();
	GLASS_CAMERA.frameBox(cam, 200, 200, 0, 150, 150);
	let allow = false;
	GLASS_CAMERA.attach(cam, canvas, null, () => allow);
	const yaw0 = cam.yaw;
	const dist0 = cam.dist;
	listeners.pointerdown({ button: 0, pointerId: 1, clientX: 100, clientY: 100 });
	listeners.pointermove({ pointerId: 1, clientX: 150, clientY: 120 });
	listeners.wheel({ deltaY: 120, preventDefault() {} });
	assert.equal(cam.yaw, yaw0, 'orbit blocked when canOrbit is false');
	assert.equal(cam.dist, dist0, 'wheel dolly blocked when canOrbit is false');
	allow = true;
	listeners.pointerdown({ button: 0, pointerId: 2, clientX: 100, clientY: 100 });
	listeners.pointermove({ pointerId: 2, clientX: 150, clientY: 100 });
	listeners.wheel({ deltaY: 120, preventDefault() {} });
	assert.notEqual(cam.yaw, yaw0, 'orbit allowed when canOrbit is true');
	assert.notEqual(cam.dist, dist0, 'wheel dolly allowed when canOrbit is true');

	const host = document.createElement('div');
	GLASS_PANEL.mount(host, GLASS.defaultParams(), { onResetCamera() {}, onParam() {} });
	assert.equal(JSON.stringify(host).includes('Glass stage'), false, 'no duplicate Stage selector in panel');

	const mock = makeMockDevice();
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	GLASS.mount({ device: mock.device, ctx: mock.ctx, format: 'bgra8unorm', canvas, sim, interactive: false });
	const hit = { x: 0, y: 0, t: 0 };
	assert.ok(GLASS.pickGround(200, 150, 400, 300, sim, hit), 'pickGround hits river terrain');
	assert.ok(Math.abs(hit.x - sim.cx) < 1 && Math.abs(hit.y - sim.cy) < 1);
	GLASS.unmount();
});
