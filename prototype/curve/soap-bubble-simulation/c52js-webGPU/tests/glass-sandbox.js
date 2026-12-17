// owns: shared vm sandbox that loads the glass modules plus the mock GPU device used by the glass tests
// edit for: module load order, mock GPU surface, captured pass/texture state

'use strict';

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

module.exports = { ROOT, loadGlassSandbox, makeMockDevice };
