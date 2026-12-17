// owns: WGSL parse/layout gate for the glass shader modules plus the CPU-vs-WGSL relief sampling parity check
// edit for: uniform struct layout, bind group bindings, relief grid indexing contract

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { loadGlassSandbox, makeMockDevice } = require('./glass-sandbox.js');

// wgsl_reflect is optional (gitignored dev install): `npm i wgsl_reflect` in this folder turns the parse gate on
const PARSER_CANDIDATES = [
	process.env.WGSL_REFLECT,
	'wgsl_reflect',
	'./node_modules/wgsl_reflect/wgsl_reflect.module.js',
	'../node_modules/wgsl_reflect/wgsl_reflect.module.js',
];

async function loadParser() {
	for (const candidate of PARSER_CANDIDATES) {
		if (!candidate) continue;
		try {
			const url = candidate.startsWith('.') ? pathToFileURL(path.resolve(__dirname, candidate)).href : candidate;
			const mod = await import(url);
			if (mod && typeof mod.WgslReflect === 'function') return mod.WgslReflect;
		} catch (e) {
			continue;
		}
	}
	return null;
}

function modulesOf(sandbox) {
	const S = sandbox.GLASS_SHADERS;
	return {
		sky: S.sky(),
		terrain: S.terrain(),
		solid: S.solid(),
		water: S.water(),
		liveGlass: S.liveGlass(),
		gallery: S.gallery(),
	};
}

function bindingsOf(reflect) {
	const out = [];
	reflect.getBindGroups().forEach((group, gi) => {
		if (!group) return;
		for (const entry of group) {
			if (!entry) continue;
			const typeName = entry.type && entry.type.getTypeName ? entry.type.getTypeName() : '';
			out.push({ group: gi, binding: entry.binding, kind: kindOf(entry, typeName), name: entry.name });
		}
	});
	return out;
}

// resourceType: 0 uniform, 1 storage, 3 texture, 4 sampler
function kindOf(entry, typeName) {
	if (entry.resourceType === 0) return 'uniform';
	if (entry.resourceType === 1) return 'read-only-storage';
	if (entry.resourceType === 4) return 'sampler';
	return typeName.indexOf('depth') >= 0 ? 'texture:depth' : 'texture:float';
}

// mirrors shadeLive/sampleRelief exactly: truncating u32 cast, ghost-padded indexing, gradient scaling
function wgslSampleRelief(relief, slot, x, z, gridN) {
	const uxRaw = (x - relief.fOx[slot]) * relief.fInvDx[slot];
	const uzRaw = (z - relief.fOy[slot]) * relief.fInvDy[slot];
	const hi = gridN - 2.0001;
	const ux = Math.min(Math.max(uxRaw, 1), hi);
	const uz = Math.min(Math.max(uzRaw, 1), hi);
	const c0 = Math.trunc(ux);
	const r0 = Math.trunc(uz);
	const fx = ux - c0;
	const fz = uz - r0;
	const weigh = t => {
		const t2 = t * t;
		const t3 = t2 * t;
		return [
			(1 - 3 * t + 3 * t2 - t3) / 6,
			(4 - 6 * t2 + 3 * t3) / 6,
			(1 + 3 * t + 3 * t2 - 3 * t3) / 6,
			t3 / 6,
		];
	};
	const deriv = t => {
		const t2 = t * t;
		const omt = 1 - t;
		return [-0.5 * omt * omt, 1.5 * t2 - 2 * t, -1.5 * t2 + t + 0.5, 0.5 * t2];
	};
	const wx = weigh(fx);
	const wz = weigh(fz);
	const dwx = deriv(fx);
	const dwz = deriv(fz);
	const H = relief.hPool;
	const origin = slot * gridN * gridN + (r0 - 1) * gridN + (c0 - 1);
	const dot4 = (a, b0, b1, b2, b3) => a[0] * b0 + a[1] * b1 + a[2] * b2 + a[3] * b3;
	const rowVal = [];
	const rowDx = [];
	for (let k = 0; k < 4; k++) {
		const o = origin + k * gridN;
		rowVal.push(dot4(wx, H[o], H[o + 1], H[o + 2], H[o + 3]));
		rowDx.push(dot4(dwx, H[o], H[o + 1], H[o + 2], H[o + 3]));
	}
	const hVal = dot4(wz, rowVal[0], rowVal[1], rowVal[2], rowVal[3]);
	const dhdx = dot4(wz, rowDx[0], rowDx[1], rowDx[2], rowDx[3]) * relief.fInvDx[slot];
	const dhdz = dot4(dwz, rowVal[0], rowVal[1], rowVal[2], rowVal[3]) * relief.fInvDy[slot];
	return [Math.max(hVal, 0), dhdx, dhdz];
}

function solveLabRelief() {
	const sandbox = loadGlassSandbox();
	const { SIM, GLASS, GLASS_RELIEF } = sandbox;
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	const relief = GLASS_RELIEF.create(64);
	GLASS_RELIEF.update(relief, sim, sim.getFaceLoops(), GLASS.defaultParams());
	return { sandbox, relief, GLASS_RELIEF };
}

test('live relief uses the same B-spline grid indexing on the CPU and in WGSL', () => {
	const { relief, GLASS_RELIEF } = solveLabRelief();
	const G = GLASS_RELIEF.GRID;
	assert.ok(relief.count > 0, 'lab scene solves at least one bubble');
	const grad = { gx: 0, gy: 0 };
	let worstH = 0;
	let worstG = 0;
	let scaleH = 0;
	for (let slot = 0; slot < relief.count; slot++) {
		const ox = relief.fOx[slot];
		const oy = relief.fOy[slot];
		const spanX = G * (1 / relief.fInvDx[slot]);
		const spanY = G * (1 / relief.fInvDy[slot]);
		for (let k = 0; k < 24; k++) {
			const x = ox + spanX * ((k * 0.37) % 1);
			const y = oy + spanY * ((k * 0.61) % 1);
			const wgsl = wgslSampleRelief(relief, slot, x, y, G);
			const cpu = GLASS_RELIEF.sampleBSpline(relief, slot, x, y, grad);
			worstH = Math.max(worstH, Math.abs(wgsl[0] - cpu));
			worstG = Math.max(worstG, Math.abs(wgsl[1] - grad.gx), Math.abs(wgsl[2] - grad.gy));
			scaleH = Math.max(scaleH, Math.abs(cpu));
		}
	}
	assert.ok(worstH <= 1e-3 * Math.max(scaleH, 1), `height parity ${worstH} vs ${scaleH}`);
	assert.ok(worstG <= 1e-2 * Math.max(scaleH, 1), `gradient parity ${worstG}`);
});

test('relief storage bindings are sized and indexed the way the WGSL reader expects', () => {
	const sandbox = loadGlassSandbox();
	const { GLASS, GLASS_RELIEF, GLASS_GEOM, GLASS_CAMERA, GLASS_RENDERER, SIM } = sandbox;
	const sim = SIM.create(536, 900, Object.assign(SIM.defaultParams(), SIM.erosionDefaults()), 99);
	sim.reset('lab');
	for (let i = 0; i < 10; i++) sim.frame(1 / 60);
	const groups = sim.getFaceLoops();
	const params = GLASS.defaultParams();
	const relief = GLASS_RELIEF.create(64);
	const geom = GLASS_GEOM.create();
	GLASS_RELIEF.update(relief, sim, groups, params);
	GLASS_GEOM.buildLive(geom, sim, groups, relief, params);
	const mock = makeMockDevice();
	const renderer = GLASS_RENDERER.create({ device: mock.device, format: 'bgra8unorm', ctx: mock.ctx });
	const cam = GLASS_CAMERA.create();
	GLASS_CAMERA.frameBox(cam, sim.cx, sim.cy, 0, sim.hx, sim.hy);
	GLASS_RENDERER.render(renderer, cam, sim, geom, params, 640, 480, 'height', null, relief);
	assert.equal(renderer.reliefSlots, relief.count);
	const g2 = GLASS_RELIEF.GRID * GLASS_RELIEF.GRID;
	assert.ok(renderer.reliefHBuf.size >= renderer.reliefSlots * g2 * 4, 'reliefH holds one grid per slot');
	assert.ok(renderer.reliefInfoBuf.size >= renderer.reliefSlots * 32, 'reliefInfo holds two vec4 per slot');
	const info = renderer.reliefInfoData;
	for (let s = 0; s < renderer.reliefSlots; s++) {
		assert.equal(info[s * 8], relief.fOx[s]);
		assert.equal(info[s * 8 + 1], relief.fOy[s]);
		assert.equal(info[s * 8 + 2], relief.fInvDx[s]);
		assert.equal(info[s * 8 + 3], relief.fInvDy[s]);
		assert.equal(info[s * 8 + 4], relief.fP[s]);
	}
	GLASS_RENDERER.destroy(renderer);
	const sources = modulesOf(sandbox);
	assert.match(sources.liveGlass, /reliefInfo\[slotIdx \* 2u\]/);
	assert.match(sources.liveGlass, /reliefInfo\[slotIdx \* 2u \+ 1u\]/);
	assert.match(sources.liveGlass, /var<storage, read> reliefH : array<f32>/);
	assert.match(sources.liveGlass, /var<storage, read> reliefInfo : array<vec4<f32>>/);
});

test('every glass WGSL module parses and its bindings match the created bind group layouts', async (t) => {
	const WgslReflect = await loadParser();
	if (!WgslReflect) {
		t.skip('wgsl_reflect not installed: npm i wgsl_reflect in this folder enables the parse gate');
		return;
	}
	const sandbox = loadGlassSandbox();
	const sources = modulesOf(sandbox);
	const expectedEntries = {
		sky: ['vs_sky', 'fs_sky'],
		terrain: ['vs_terrain', 'fs_terrain'],
		solid: ['vs_solid', 'fs_solid'],
		water: ['vs_water', 'fs_water'],
		liveGlass: ['vs_glass_outer', 'vs_glass_inner', 'fs_glass_outer', 'fs_glass_inner'],
		gallery: ['vs_gallery', 'fs_gallery'],
	};
	const parsed = {};
	for (const [name, code] of Object.entries(sources)) {
		const reflect = new WgslReflect(code);
		parsed[name] = reflect;
		const entry = new Set([
			...reflect.entry.vertex.map(e => e.name),
			...reflect.entry.fragment.map(e => e.name),
		]);
		for (const ep of expectedEntries[name]) assert.ok(entry.has(ep), `${name} declares ${ep}`);
	}

	const uniform = parsed.liveGlass.uniforms.find(u => u.name === 'u');
	assert.equal(uniform.size, sandbox.GLASS_SHADERS.UNIFORM_BYTES, 'uniform struct is 320 bytes');
	const layout = uniform.type.members.map(m => [m.name, m.offset, m.size]);
	assert.deepEqual(layout.map(m => m[1]), [0, 64, 128, 144, 160, 176, 192, 208, 224, 240, 256, 272, 288, 304]);
	assert.deepEqual(layout.map(m => m[0]), [
		'viewProj', 'invViewProj', 'camPos', 'viewport', 'sunDir', 'glassA', 'glassB', 'waterA',
		'terrainA', 'terrainB', 'sceneA', 'galleryA', 'passA', 'padA',
	]);

	const mock = makeMockDevice();
	const renderer = sandbox.GLASS_RENDERER.create({ device: mock.device, format: 'bgra8unorm', ctx: mock.ctx });
	const layoutKind = ({ buffer, sampler, texture }) => (buffer ? buffer.type : sampler ? 'sampler' : `texture:${texture.sampleType}`);
	const EXPECTED = {
		liveGlass: [[0, 0, 'uniform'], [1, 0, 'texture:float'], [1, 1, 'sampler'], [1, 2, 'texture:depth'], [1, 3, 'read-only-storage'], [1, 4, 'read-only-storage']],
		terrain: [[0, 0, 'uniform'], [0, 1, 'read-only-storage'], [0, 2, 'read-only-storage']],
		sky: [[0, 0, 'uniform']],
		solid: [[0, 0, 'uniform']],
		water: [[0, 0, 'uniform']],
		gallery: [[0, 0, 'uniform'], [0, 1, 'read-only-storage']],
	};
	for (const [name, want] of Object.entries(EXPECTED)) {
		const got = bindingsOf(parsed[name]).map(b => [b.group, b.binding, b.kind]);
		const sorted = got.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		assert.deepEqual(sorted.map(e => e.slice(0, 2)), want.map(e => e.slice(0, 2)), `${name} bindings`);
		assert.deepEqual(sorted.map(e => e[2]), want.map(e => e[2]), `${name} binding kinds`);
	}
	const rendererLayouts = {
		liveGlass: [renderer.bglU, renderer.bglScene],
		terrain: [renderer.bglTerrain],
		gallery: [renderer.bglGallery],
	};
	for (const [name, layouts] of Object.entries(rendererLayouts)) {
		const created = [];
		layouts.forEach((l, gi) => {
			assert.ok(l && l.d && l.d.entries, `${name} bind group layout ${gi} exists`);
			for (const e of l.d.entries) created.push([gi, e.binding, layoutKind(e)]);
		});
		const parsedEntries = bindingsOf(parsed[name])
			.map(b => [b.group, b.binding, b.kind.indexOf('texture') === 0 ? null : b.kind])
			.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		const want = created.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
		assert.equal(want.length, parsedEntries.length, `${name} layout entry count`);
		for (let i = 0; i < want.length; i++) {
			assert.equal(want[i][0], parsedEntries[i][0], `${name} binding group ${i}`);
			assert.equal(want[i][1], parsedEntries[i][1], `${name} binding index ${i}`);
			if (parsedEntries[i][2] !== null) assert.equal(want[i][2], parsedEntries[i][2], `${name} binding kind ${i}`);
		}
	}
	sandbox.GLASS_RENDERER.destroy(renderer);
});
