// owns: WebGPU device lifecycle, WGSL shaders, pipelines and zero-allocation draw-list builder
// edit for: shader uniforms, stencil compositing, MSAA, terrain upload, draw order

const WEBGPU = {
	PIPE_BG: 0,
	PIPE_COLOR: 1,
	PIPE_INV: 2,
	PIPE_MARK: 3,
	PIPE_COL: 4,
	PIPE_TEX: 5,
	PIPE_NAMES: ['bg', 'color', 'inv', 'mark', 'col', 'tex'],

	GRADIENT_ARROW_STRIDE: 6,
	CORNER_SEGS: 8,
	SED_BAND_CUTS: [-1, 0.35, 0.65, 1.0, Infinity],
	BANK_BAND_CUTS: [-1, 0.25, 0.6, 1.0, Infinity],
	BANK_BAND_WIDTHS: [1.5, 2.1, 2.7, 3.4],

	BG_INNER: new Float32Array([13 / 255, 20 / 255, 34 / 255, 1]),
	BG_OUTER: new Float32Array([7 / 255, 10 / 255, 18 / 255, 1]),

	C: {
		white: new Uint8Array([255, 255, 255, 255]),
		glazeLow: new Uint8Array([5, 8, 14, Math.round(0.12 * 255)]),
		glazeMid: new Uint8Array([5, 8, 14, Math.round(0.20 * 255)]),
		glazeHigh: new Uint8Array([5, 8, 14, Math.round(0.30 * 255)]),
		arrow: new Uint8Array([238, 246, 255, Math.round(0.36 * 255)]),
		riverDelta: new Uint8Array([38, 162, 232, Math.round(0.14 * 255)]),
		riverDeltaHover: new Uint8Array([62, 188, 248, Math.round(0.22 * 255)]),
		riverEro: new Uint8Array([32, 150, 220, Math.round(0.26 * 255)]),
		riverEroHover: new Uint8Array([56, 178, 240, Math.round(0.36 * 255)]),
		river: new Uint8Array([38, 162, 232, Math.round(0.34 * 255)]),
		riverHover: new Uint8Array([62, 188, 248, Math.round(0.44 * 255)]),
		landHover: new Uint8Array([255, 255, 255, Math.round(0.03 * 255)]),
		filmDark: new Uint8Array([6, 12, 20, Math.round(0.42 * 255)]),
		filmRiverGlow: new Uint8Array([120, 210, 255, Math.round(0.22 * 255)]),
		filmGlow: new Uint8Array([140, 200, 255, Math.round(0.10 * 255)]),
		filmRiver: new Uint8Array([236, 248, 255, Math.round(0.88 * 255)]),
		filmLine: new Uint8Array([222, 238, 255, Math.round(0.58 * 255)]),
		bankGlow: new Uint8Array([255, 172, 72, Math.round(0.34 * 255)]),
		wallGlow: new Uint8Array([160, 205, 255, Math.round(0.10 * 255)]),
		wallLine: new Uint8Array([240, 246, 255, Math.round(0.80 * 255)]),
		wallDot: new Uint8Array([240, 246, 255, Math.round(0.75 * 255)]),
		freeDot: new Uint8Array([244, 250, 255, 255]),
		juncGlow: new Uint8Array([255, 184, 107, Math.round(0.16 * 255)]),
		juncDot: new Uint8Array([255, 184, 107, 255]),
		crownGlow: new Uint8Array([255, 184, 107, Math.round(0.10 * 255)]),
		pinRing: new Uint8Array([255, 184, 107, Math.round(0.90 * 255)]),
		pinDot: new Uint8Array([255, 184, 107, 255]),
		trailCool: new Uint8Array([134, 228, 255, Math.round(0.44 * 255)]),
		trailWarm: new Uint8Array([255, 204, 118, Math.round(0.52 * 255)]),
		trailRiver: new Uint8Array([148, 232, 255, Math.round(0.45 * 255)]),
		partGlowEro: new Uint8Array([96, 208, 255, Math.round(0.14 * 255)]),
		partGlowRiv: new Uint8Array([96, 208, 255, Math.round(0.18 * 255)]),
		freeTrail: new Uint8Array([126, 220, 255, Math.round(0.42 * 255)]),
		freeGlow: new Uint8Array([110, 210, 255, Math.round(0.18 * 255)]),
		freeGrav: new Uint8Array([255, 199, 130, 255]),
		freeFloat: new Uint8Array([195, 242, 255, 255]),
		cursorDash: new Uint8Array([255, 255, 255, Math.round(0.35 * 255)]),
		tintAdd: new Uint8Array([255, 196, 120, 255]),
		tintSink: new Uint8Array([255, 120, 160, 255]),
		tintIdle: new Uint8Array([255, 255, 255, 255]),
		haloPull: new Uint8Array([255, 205, 140, 255]),
		haloPush: new Uint8Array([140, 205, 255, 255]),
		sedBands: [
			new Uint8Array([134, 228, 255, 255]),
			new Uint8Array([216, 246, 255, 255]),
			new Uint8Array([246, 220, 155, 255]),
			new Uint8Array([255, 182, 92, 255]),
		],
		speedBands: [
			new Uint8Array([122, 214, 255, 255]),
			new Uint8Array([198, 242, 255, 255]),
			new Uint8Array([246, 253, 255, 255]),
		],
		bankBands: [
			new Uint8Array([220, 242, 255, Math.round(0.82 * 255)]),
			new Uint8Array([248, 236, 196, Math.round(0.92 * 255)]),
			new Uint8Array([252, 196, 92, Math.round(0.96 * 255)]),
			new Uint8Array([242, 118, 52, 255]),
		],
	},

	COLOR_LAYOUT: {
		arrayStride: 12,
		attributes: [
			{ shaderLocation: 0, offset: 0, format: 'float32x2' },
			{ shaderLocation: 1, offset: 8, format: 'unorm8x4' },
		],
	},

	TEX_LAYOUT: {
		arrayStride: 20,
		attributes: [
			{ shaderLocation: 0, offset: 0, format: 'float32x2' },
			{ shaderLocation: 1, offset: 8, format: 'float32x2' },
			{ shaderLocation: 2, offset: 16, format: 'unorm8x4' },
		],
	},

	SRC_OVER: {
		color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
		alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
	},

	WGSL_COLOR: `
struct U {
	scale : f32, tx : f32, ty : f32, cw : f32,
	ch : f32, gCx : f32, gCy : f32, gR : f32,
	gC0 : vec4<f32>, gC1 : vec4<f32>,
}
@group(0) @binding(0) var<uniform> u : U;

struct VO {
	@builtin(position) pos : vec4<f32>,
	@location(0) color : vec4<f32>,
}
@vertex fn vsc(@location(0) p : vec2<f32>, @location(1) c : vec4<f32>) -> VO {
	var o : VO;
	let px = p.x * u.scale + u.tx;
	let py = p.y * u.scale + u.ty;
	o.pos = vec4<f32>(px * (2.0 / u.cw) - 1.0, 1.0 - py * (2.0 / u.ch), 0.0, 1.0);
	o.color = c;
	return o;
}
@fragment fn fsc(i : VO) -> @location(0) vec4<f32> {
	return i.color;
}
`,

	WGSL_GRADIENT: `
struct U {
	scale : f32, tx : f32, ty : f32, cw : f32,
	ch : f32, gCx : f32, gCy : f32, gR : f32,
	gC0 : vec4<f32>, gC1 : vec4<f32>,
}
@group(0) @binding(0) var<uniform> u : U;

struct VO {
	@builtin(position) pos : vec4<f32>,
	@location(0) world : vec2<f32>,
}
@vertex fn vsg(@location(0) p : vec2<f32>) -> VO {
	var o : VO;
	let px = p.x * u.scale + u.tx;
	let py = p.y * u.scale + u.ty;
	o.pos = vec4<f32>(px * (2.0 / u.cw) - 1.0, 1.0 - py * (2.0 / u.ch), 0.0, 1.0);
	o.world = p;
	return o;
}
@fragment fn fsg(i : VO) -> @location(0) vec4<f32> {
	let r = max(u.gR, 1e-4);
	let d = clamp(length(i.world - vec2<f32>(u.gCx, u.gCy)) / r, 0.0, 1.0);
	return mix(u.gC0, u.gC1, d);
}
`,

	WGSL_TEXTURE: `
struct U {
	scale : f32, tx : f32, ty : f32, cw : f32,
	ch : f32, gCx : f32, gCy : f32, gR : f32,
	gC0 : vec4<f32>, gC1 : vec4<f32>,
}
@group(0) @binding(0) var<uniform> u : U;
@group(0) @binding(1) var tex : texture_2d<f32>;
@group(0) @binding(2) var samp : sampler;

struct VO {
	@builtin(position) pos : vec4<f32>,
	@location(0) color : vec4<f32>,
	@location(1) uv : vec2<f32>,
}
@vertex fn vtc(@location(0) p : vec2<f32>, @location(1) uv : vec2<f32>, @location(2) c : vec4<f32>) -> VO {
	var o : VO;
	let px = p.x * u.scale + u.tx;
	let py = p.y * u.scale + u.ty;
	o.pos = vec4<f32>(px * (2.0 / u.cw) - 1.0, 1.0 - py * (2.0 / u.ch), 0.0, 1.0);
	o.color = c;
	o.uv = uv;
	return o;
}
@fragment fn ftc(i : VO) -> @location(0) vec4<f32> {
	return textureSample(tex, samp, i.uv) * i.color;
}
`,

	withAlpha(rgb, alpha, out) {
		out[0] = rgb[0];
		out[1] = rgb[1];
		out[2] = rgb[2];
		out[3] = Math.round(alpha * 255);
		return out;
	},

	create(canvas) {
		return new WEBGPU.Renderer(canvas);
	},

	Renderer: class WebGPURenderer {
		constructor(canvas) {
			this.canvas = canvas;
			this.state = 'pending';
			this.destroyed = false;
			this.loggedError = false;
			this.color = MESH.createBuffer(12);
			this.tex = MESH.createBuffer(20);
			this.cmdPipe = new Uint8Array(64);
			this.cmdStart = new Int32Array(64);
			this.cmdCount = new Int32Array(64);
			this.cmdLen = 0;
			this.u = new Float32Array(16);
			this.rectPts = new Float32Array((WEBGPU.CORNER_SEGS + 1) * 8);
			this.cScratch = new Uint8Array(4);
			this.cScratch2 = new Uint8Array(4);
			this.faceGroups = null;
			this.faceTris = [];
			this.triScratch = MESH.createTriScratch();
			this.tMap = null;
			this.tVer = -1;
			this.tView = '';
			this.tEro = null;
			this.cw = 0;
			this.ch = 0;
			this.pipes = null;
			this.device = null;
			this.ctx = null;
			this.format = '';
			this.ubuf = null;
			this.bgShared = null;
			this.bglTex = null;
			this.bgTex = null;
			this.sampler = null;
			this.msaaTex = null;
			this.msaaView = null;
			this.depthTex = null;
			this.depthView = null;
			this.terrainTex = null;
			this.colorAttachment = {
				view: null,
				resolveTarget: null,
				clearValue: { r: 5 / 255, g: 7 / 255, b: 11 / 255, a: 1 },
				loadOp: 'clear',
				storeOp: 'discard',
			};
			this.passDesc = {
				colorAttachments: [this.colorAttachment],
				depthStencilAttachment: {
					view: null,
					depthClearValue: 1,
					depthLoadOp: 'clear',
					depthStoreOp: 'discard',
					stencilClearValue: 0,
					stencilLoadOp: 'clear',
					stencilStoreOp: 'discard',
				},
			};
			this.ready = this.init();
		}

		async init() {
			try {
				if (typeof navigator === 'undefined' || !navigator.gpu) return this.fail('navigator.gpu missing');
				const adapter = await navigator.gpu.requestAdapter();
				if (!adapter) return this.fail('no adapter');
				const device = await adapter.requestDevice();
				const format = navigator.gpu.getPreferredCanvasFormat();
				const ctx = this.canvas.getContext('webgpu');
				if (!ctx) return this.fail('no webgpu context');
				if (this.destroyed) {
					device.destroy();
					return false;
				}
				ctx.configure({ device, format, alphaMode: 'opaque' });
				const bglShared = device.createBindGroupLayout({
					entries: [{
						binding: 0,
						visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
						buffer: { type: 'uniform' },
					}],
				});
				const bglTex = device.createBindGroupLayout({
					entries: [
						{
							binding: 0,
							visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
							buffer: { type: 'uniform' },
						},
						{ binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
						{ binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
					],
				});
				const modColor = device.createShaderModule({ code: WEBGPU.WGSL_COLOR });
				const modGrad = device.createShaderModule({ code: WEBGPU.WGSL_GRADIENT });
				const modTex = device.createShaderModule({ code: WEBGPU.WGSL_TEXTURE });
				const sharedLayout = device.createPipelineLayout({ bindGroupLayouts: [bglShared] });
				const texLayout = device.createPipelineLayout({ bindGroupLayouts: [bglTex] });
				const msaa = { count: 4, alphaToCoverageEnabled: false };
				const keepFace = { compare: 'always', failOp: 'keep', depthFailOp: 'keep', passOp: 'keep' };
				const invertFace = { compare: 'always', failOp: 'invert', depthFailOp: 'invert', passOp: 'invert' };
				const markFace = { compare: 'always', failOp: 'increment-clamp', depthFailOp: 'increment-clamp', passOp: 'increment-clamp' };
				const testClearFace = { compare: 'not-equal', failOp: 'keep', depthFailOp: 'keep', passOp: 'zero' };
				const colorTarget = { format, blend: WEBGPU.SRC_OVER, writeMask: GPUColorWrite.ALL };
				const stencilOnlyTarget = { format, writeMask: GPUColorWrite.NONE };
				const makePipe = (layout, module, entryVS, entryFS, bufferLayout, target, face) => device.createRenderPipeline({
					layout,
					vertex: { module, entryPoint: entryVS, buffers: [bufferLayout] },
					fragment: { module, entryPoint: entryFS, targets: [target] },
					primitive: { topology: 'triangle-list', cullMode: 'none' },
					depthStencil: {
						format: 'depth24plus-stencil8',
						depthWriteEnabled: false,
						depthCompare: 'always',
						stencilFront: face,
						stencilBack: face,
						stencilReadMask: 0xff,
						stencilWriteMask: 0xff,
					},
					multisample: msaa,
				});
				this.pipes = [
					makePipe(sharedLayout, modGrad, 'vsg', 'fsg', WEBGPU.COLOR_LAYOUT, colorTarget, keepFace),
					makePipe(sharedLayout, modColor, 'vsc', 'fsc', WEBGPU.COLOR_LAYOUT, colorTarget, keepFace),
					makePipe(sharedLayout, modColor, 'vsc', 'fsc', WEBGPU.COLOR_LAYOUT, stencilOnlyTarget, invertFace),
					makePipe(sharedLayout, modColor, 'vsc', 'fsc', WEBGPU.COLOR_LAYOUT, stencilOnlyTarget, markFace),
					makePipe(sharedLayout, modColor, 'vsc', 'fsc', WEBGPU.COLOR_LAYOUT, colorTarget, testClearFace),
					makePipe(texLayout, modTex, 'vtc', 'ftc', WEBGPU.TEX_LAYOUT, colorTarget, keepFace),
				];
				this.ubuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
				this.bgShared = device.createBindGroup({
					layout: bglShared,
					entries: [{ binding: 0, resource: { buffer: this.ubuf } }],
				});
				this.sampler = device.createSampler({
					magFilter: 'linear',
					minFilter: 'linear',
					addressModeU: 'clamp-to-edge',
					addressModeV: 'clamp-to-edge',
				});
				if (this.destroyed) {
					device.destroy();
					return false;
				}
				this.bglTex = bglTex;
				this.device = device;
				this.ctx = ctx;
				this.format = format;
				this.state = 'ready';
				return true;
			} catch (err) {
				return this.fail(String((err && err.message) || err));
			}
		}

		fail(msg) {
			if (!this.destroyed) console.error('[webgpu] init failed:', msg);
			this.state = 'failed';
			return false;
		}

		destroy() {
			this.destroyed = true;
			this.state = 'failed';
			if (this.msaaTex) { this.msaaTex.destroy(); this.msaaTex = null; }
			if (this.depthTex) { this.depthTex.destroy(); this.depthTex = null; }
			if (this.terrainTex) { this.terrainTex.destroy(); this.terrainTex = null; }
			if (this.ubuf) { this.ubuf.destroy(); this.ubuf = null; }
			if (this.color.gpuBuf) { this.color.gpuBuf.destroy(); this.color.gpuBuf = null; }
			if (this.tex.gpuBuf) { this.tex.gpuBuf.destroy(); this.tex.gpuBuf = null; }
			if (this.device) { this.device.destroy(); this.device = null; }
		}

		resize(cw, ch) {
			this.cw = cw;
			this.ch = ch;
			const device = this.device;
			if (this.msaaTex) this.msaaTex.destroy();
			if (this.depthTex) this.depthTex.destroy();
			this.msaaTex = device.createTexture({
				size: [cw, ch],
				sampleCount: 4,
				format: this.format,
				usage: GPUTextureUsage.RENDER_ATTACHMENT,
			});
			this.depthTex = device.createTexture({
				size: [cw, ch],
				sampleCount: 4,
				format: 'depth24plus-stencil8',
				usage: GPUTextureUsage.RENDER_ATTACHMENT,
			});
			this.msaaView = this.msaaTex.createView();
			this.depthView = this.depthTex.createView();
			try {
				this.ctx.configure({ device, format: this.format, alphaMode: 'opaque' });
			} catch (err) {
				console.error('[webgpu] reconfigure failed:', err);
			}
		}

		ensureGpuMesh(mesh) {
			if (!mesh.gpuBuf || mesh.gpuBuf.size < mesh.bytes) {
				if (mesh.gpuBuf) mesh.gpuBuf.destroy();
				const size = Math.max(1 << 16, Math.ceil(mesh.bytes / (1 << 16)) * (1 << 16));
				mesh.gpuBuf = this.device.createBuffer({
					size,
					usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
				});
			}
			if (mesh.bytes > 0) this.device.queue.writeBuffer(mesh.gpuBuf, 0, mesh.u8, 0, mesh.bytes);
		}

		// writeTexture uploads RGBA bytes directly without requiring RENDER_ATTACHMENT on terrainTex
		uploadTerrain(img) {
			const device = this.device;
			const w = img.width;
			const h = img.height;
			if (!this.terrainTex || this.terrainTex.width !== w || this.terrainTex.height !== h) {
				if (this.terrainTex) this.terrainTex.destroy();
				this.terrainTex = device.createTexture({
					size: [w, h],
					format: 'rgba8unorm',
					usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
				});
				this.bgTex = device.createBindGroup({
					layout: this.bglTex,
					entries: [
						{ binding: 0, resource: { buffer: this.ubuf } },
						{ binding: 1, resource: this.terrainTex.createView() },
						{ binding: 2, resource: this.sampler },
					],
				});
			}
			device.queue.writeTexture(
				{ texture: this.terrainTex },
				img.data,
				{ bytesPerRow: w * 4, rowsPerImage: h },
				{ width: w, height: h },
			);
		}

		render(sim, view, opts) {
			if (this.state !== 'ready' || this.destroyed) return;
			try {
				this.frame(sim, view, opts);
			} catch (err) {
				if (!this.loggedError) {
					this.loggedError = true;
					console.error('[webgpu] frame failed:', err);
				}
			}
		}

		frame(sim, view, opts) {
			const cw = this.canvas.width;
			const ch = this.canvas.height;
			if (!(cw > 0 && ch > 0) || !(view.scale > 0) || this.destroyed) return;
			if (cw !== this.cw || ch !== this.ch || !this.msaaTex) this.resize(cw, ch);
			this.color.reset();
			this.tex.reset();
			this.cmdLen = 0;
			this.build(sim, view, opts, cw, ch);
			if (this.cmdLen === 0) return;
			const device = this.device;
			device.queue.writeBuffer(this.ubuf, 0, this.u);
			if (this.color.bytes > 0) this.ensureGpuMesh(this.color);
			if (this.tex.bytes > 0) this.ensureGpuMesh(this.tex);
			this.colorAttachment.view = this.msaaView;
			this.colorAttachment.resolveTarget = this.ctx.getCurrentTexture().createView();
			this.passDesc.depthStencilAttachment.view = this.depthView;
			const encoder = device.createCommandEncoder();
			const pass = encoder.beginRenderPass(this.passDesc);
			pass.setStencilReference(0);
			let curPipe = -1;
			let curBuf = null;
			const pipeIds = this.cmdPipe;
			const starts = this.cmdStart;
			const counts = this.cmdCount;
			const pipes = this.pipes;
			const colorBuf = this.color.gpuBuf;
			const texBuf = this.tex.gpuBuf;
			for (let i = 0; i < this.cmdLen; i++) {
				const p = pipeIds[i];
				const isTex = p === WEBGPU.PIPE_TEX;
				if (p !== curPipe) {
					pass.setPipeline(pipes[p]);
					pass.setBindGroup(0, isTex ? this.bgTex : this.bgShared);
					curPipe = p;
				}
				const buf = isTex ? texBuf : colorBuf;
				if (buf !== curBuf) {
					pass.setVertexBuffer(0, buf);
					curBuf = buf;
				}
				pass.draw(counts[i], 1, starts[i], 0);
			}
			pass.end();
			device.queue.submit([encoder.finish()]);
		}

		push(pipe, start, count) {
			if (count <= 0) return;
			const i = this.cmdLen;
			if (i >= this.cmdPipe.length) {
				const cap = this.cmdPipe.length * 2;
				const np = new Uint8Array(cap);
				const ns = new Int32Array(cap);
				const nc = new Int32Array(cap);
				np.set(this.cmdPipe);
				ns.set(this.cmdStart);
				nc.set(this.cmdCount);
				this.cmdPipe = np;
				this.cmdStart = ns;
				this.cmdCount = nc;
			}
			this.cmdPipe[i] = pipe;
			this.cmdStart[i] = start;
			this.cmdCount[i] = count;
			this.cmdLen = i + 1;
		}

		// evenOdd uses invert stencil (for cells with holes); union uses increment-clamp so overlapping strokes/glows never cancel out
		stencilDraw(start, c, evenOdd, pad) {
			const color = this.color;
			const n = color.n;
			if (n - start < 3) return;
			let minx = Infinity;
			let miny = Infinity;
			let maxx = -Infinity;
			let maxy = -Infinity;
			const f32 = color.f32;
			for (let i = start; i < n; i++) {
				const x = f32[i * 3];
				const y = f32[i * 3 + 1];
				if (x < minx) minx = x;
				if (x > maxx) maxx = x;
				if (y < miny) miny = y;
				if (y > maxy) maxy = y;
			}
			minx -= pad;
			miny -= pad;
			maxx += pad;
			maxy += pad;
			const tCount = n - start;
			const qStart = color.n;
			color.quad(minx, miny, maxx, miny, maxx, maxy, minx, maxy, c);
			this.push(evenOdd ? WEBGPU.PIPE_INV : WEBGPU.PIPE_MARK, start, tCount);
			this.push(WEBGPU.PIPE_COL, qStart, color.n - qStart);
		}

		strokeFilm(sim, w, c, round, pad) {
			const { nx, ny, ea, eb, ealive, ewall } = sim;
			const color = this.color;
			const start = color.n;
			for (let e = 0; e < ea.length; e++) {
				if (!ealive[e] || ewall[e]) continue;
				const a = ea[e];
				const b = eb[e];
				color.strokeSeg(nx[a], ny[a], nx[b], ny[b], w, c, round);
			}
			this.stencilDraw(start, c, false, pad);
		}

		strokeWalls(sim, w, c, pad) {
			const { nx, ny, ea, eb, ealive, ewall } = sim;
			const color = this.color;
			const start = color.n;
			for (let e = 0; e < ea.length; e++) {
				if (!ealive[e] || !ewall[e]) continue;
				const a = ea[e];
				const b = eb[e];
				color.strokeSeg(nx[a], ny[a], nx[b], ny[b], w, c, false);
			}
			this.stencilDraw(start, c, false, pad);
		}

		build(sim, view, opts, cw, ch) {
			const C = WEBGPU.C;
			const pxScale = view.dpr * view.scale;
			const pad = Math.max(1, 2 / pxScale);
			const { nx, ny, nalive, nwall, npinned, adj, ea, eb, ealive, ewall } = sim;
			const isRiver = SIM.isRiverScene(sim.scene);
			const isErosion = SIM.isErosionScene(sim.scene);
			const isBanks = sim.scene === 'banks';
			const mapView = opts.mapView || (isErosion ? 'height' : 'total');
			const lite = opts.lite;
			const color = this.color;
			const U = this.u;
			U[0] = pxScale;
			U[1] = view.dpr * view.ox;
			U[2] = view.dpr * view.oy;
			U[3] = cw;
			U[4] = ch;
			U[5] = sim.cx;
			U[6] = sim.cy * 0.8;
			U[7] = Math.max(sim.hx, sim.hy) * 1.1;
			U.set(WEBGPU.BG_INNER, 8);
			U.set(WEBGPU.BG_OUTER, 12);

			const x0 = sim.cx - sim.hx;
			const y0 = sim.cy - sim.hy;
			const x1 = sim.cx + sim.hx;
			const y1 = sim.cy + sim.hy;
			const pts = this.rectPts;
			const ptCount = MESH.roundedRect(x0, y0, x1, y1, sim.corner, WEBGPU.CORNER_SEGS, pts);
			const mx = sim.cx;
			const my = sim.cy;
			const hasTerrain = isRiver && !!sim.map && mapView !== 'off';

			if (hasTerrain) {
				const erosion = isErosion ? sim.erosion : null;
				const mode = mapView === 'delta' && !erosion ? 'total' : mapView;
				if (this.tMap !== sim.map || this.tVer !== sim.mapVersion || this.tView !== mode || this.tEro !== erosion || !this.terrainTex) {
					const img = RENDER.ensureTerrainImage(sim.map, sim.mapVersion, mapView, erosion, isErosion);
					this.uploadTerrain(img);
					this.tMap = sim.map;
					this.tVer = sim.mapVersion;
					this.tView = mode;
					this.tEro = erosion;
				}
				const bw = x1 - x0;
				const bh = y1 - y0;
				const tStart = this.tex.n;
				this.tex.fanUV(mx, my, pts, ptCount, x0, y0, 1 / bw, 1 / bh, C.white);
				this.push(WEBGPU.PIPE_TEX, tStart, this.tex.n - tStart);
				const glaze = mapView === 'gradient' || mapView === 'delta'
					? C.glazeLow
					: isErosion
						? C.glazeMid
						: C.glazeHigh;
				const gStart = color.n;
				color.fan(mx, my, pts, ptCount, glaze);
				this.push(WEBGPU.PIPE_COLOR, gStart, color.n - gStart);
				if (mapView === 'gradient' && !lite) this.buildArrows(sim, x0, y0, bw, bh, pad);
			} else {
				const start = color.n;
				color.fan(mx, my, pts, ptCount, C.white);
				this.push(WEBGPU.PIPE_BG, start, color.n - start);
			}

			if (opts.fill) this.buildCells(sim, isRiver, isErosion, mapView, pad);

			if (!lite) {
				if (isErosion) this.strokeFilm(sim, 4.6, C.filmDark, false, pad);
				this.strokeFilm(sim, isRiver ? 6 : 5, isRiver ? C.filmRiverGlow : C.filmGlow, false, pad);
			}
			if (isBanks) {
				const nE = ea.length;
				if (!lite) {
					const start = color.n;
					for (let e = 0; e < nE; e++) {
						if (!ealive[e] || ewall[e] || BANKS.edgeFill(sim, e) <= 0.6) continue;
						color.strokeSeg(nx[ea[e]], ny[ea[e]], nx[eb[e]], ny[eb[e]], 6.8, C.bankGlow, true);
					}
					this.stencilDraw(start, C.bankGlow, false, pad);
				}
				for (let band = 0; band < 4; band++) {
					const lo = WEBGPU.BANK_BAND_CUTS[band];
					const hi = WEBGPU.BANK_BAND_CUTS[band + 1];
					const col = C.bankBands[band];
					const bw = WEBGPU.BANK_BAND_WIDTHS[band];
					const start = color.n;
					for (let e = 0; e < nE; e++) {
						if (!ealive[e] || ewall[e]) continue;
						const fill = BANKS.edgeFill(sim, e);
						if (fill <= lo || fill > hi) continue;
						color.strokeSeg(nx[ea[e]], ny[ea[e]], nx[eb[e]], ny[eb[e]], bw, col, true);
					}
					this.stencilDraw(start, col, false, pad);
				}
			} else {
				this.strokeFilm(sim, isRiver ? 1.6 : 1.1, isRiver ? C.filmRiver : C.filmLine, false, pad);
			}

			if (!lite) this.strokeWalls(sim, 7, C.wallGlow, pad);
			this.strokeWalls(sim, 1.5, C.wallLine, pad);

			const nN = nx.length;
			if (opts.dots) {
				let start = color.n;
				for (let i = 0; i < nN; i++) {
					if (!nalive[i] || !nwall[i] || adj[i].length >= 3) continue;
					const x = nx[i];
					const y = ny[i];
					if (lite) color.quad(x - 1, y - 1, x + 1, y - 1, x + 1, y + 1, x - 1, y + 1, C.wallDot);
					else color.circle(x, y, 1.15, C.wallDot);
				}
				this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
				start = color.n;
				for (let i = 0; i < nN; i++) {
					if (!nalive[i] || nwall[i] || adj[i].length >= 3) continue;
					const x = nx[i];
					const y = ny[i];
					if (lite) color.quad(x - 1.6, y - 1.6, x + 1.6, y - 1.6, x + 1.6, y + 1.6, x - 1.6, y + 1.6, C.freeDot);
					else color.circle(x, y, 1.75, C.freeDot);
				}
				this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
			}

			let start = color.n;
			for (let i = 0; i < nN; i++) {
				if (!nalive[i] || adj[i].length < 3) continue;
				color.circle(nx[i], ny[i], 5.2, C.juncGlow);
			}
			this.stencilDraw(start, C.juncGlow, false, pad);
			start = color.n;
			for (let i = 0; i < nN; i++) {
				if (!nalive[i] || adj[i].length < 3) continue;
				color.circle(nx[i], ny[i], 2.6, C.juncDot);
			}
			this.push(WEBGPU.PIPE_COLOR, start, color.n - start);

			if (isRiver && !lite) {
				start = color.n;
				color.circle(sim.riverSpawnX, sim.riverCrownY + 8, Math.max(8, sim.riverSpawnHalfW * 0.55), C.crownGlow);
				this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
			}
			start = color.n;
			for (let i = 0; i < nN; i++) {
				if (!nalive[i] || !npinned[i]) continue;
				color.strokeRing(nx[i], ny[i], 4.5, 1.2, C.pinRing);
				color.circle(nx[i], ny[i], 1.5, C.pinDot);
			}
			this.push(WEBGPU.PIPE_COLOR, start, color.n - start);

			if (isRiver) this.buildRiverParticles(sim, isErosion, lite, pad);
			else this.buildFreeParticles(sim, lite);
			this.buildBrush(sim, opts, isRiver);
		}

		buildArrows(sim, x0, y0, bw, bh, pad) {
			const map = sim.map;
			const nx = map.nx;
			const ny = map.ny;
			const sx = bw / nx;
			const sy = bh / ny;
			const len = Math.min(sx, sy) * 2.1;
			const stride = WEBGPU.GRADIENT_ARROW_STRIDE;
			const c = WEBGPU.C.arrow;
			const color = this.color;
			const start = color.n;
			for (let y = stride / 2; y < ny; y += stride) {
				for (let x = stride / 2; x < nx; x += stride) {
					const i = x + y * nx;
					const left = x > 0 ? i - 1 : i;
					const right = x < nx - 1 ? i + 1 : i;
					const up = y > 0 ? i - nx : i;
					const down = y < ny - 1 ? i + nx : i;
					const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
					const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
					const mag = Math.sqrt(gx * gx + gy * gy);
					if (!(mag > 1e-9)) continue;
					const ux = -gx / mag;
					const uy = -gy / mag;
					const cx = x0 + (x + 0.5) * sx;
					const cy = y0 + (y + 0.5) * sy;
					const tx = cx + ux * len;
					const ty = cy + uy * len;
					color.strokeSeg(cx - ux * len, cy - uy * len, tx, ty, 0.9, c, false);
					color.strokeSeg(tx, ty, tx - (ux * 0.65 - uy * 0.45) * 3.2, ty - (uy * 0.65 + ux * 0.45) * 3.2, 0.9, c, false);
					color.strokeSeg(tx, ty, tx - (ux * 0.65 + uy * 0.45) * 3.2, ty - (uy * 0.65 - ux * 0.45) * 3.2, 0.9, c, false);
				}
			}
			this.stencilDraw(start, c, false, pad);
		}

		buildCells(sim, isRiver, isErosion, mapView, pad) {
			const C = WEBGPU.C;
			const { nx, ny } = sim;
			const color = this.color;
			const hover = sim.hoverFace;
			const groups = sim.getFaceLoops();
			if (groups !== this.faceGroups) {
				this.faceGroups = groups;
				MESH.triangulateGroups(groups, nx, ny, this.faceTris, this.triScratch);
			}
			for (let g = 0; g < groups.length; g++) {
				const f = groups[g].face;
				const tris = this.faceTris[g];
				if (!tris || tris.length === 0) continue;
				let fill;
				if (isRiver) {
					const riverCell = sim.friver[f] === 1;
					if (!riverCell && f !== hover) continue;
					if (riverCell) {
						fill = isErosion
							? (mapView === 'delta'
								? (f === hover ? C.riverDeltaHover : C.riverDelta)
								: (f === hover ? C.riverEroHover : C.riverEro))
							: (f === hover ? C.riverHover : C.river);
					} else {
						fill = C.landHover;
					}
				} else {
					const hue = 172 + sim.fhue[f] * 158;
					let a = 0.15 + (sim.fP[f] - 1) * 0.7;
					if (a < 0.05) a = 0.05;
					else if (a > 0.5) a = 0.5;
					if (f === hover) a += 0.07;
					fill = MESH.hsla(hue, 78, 62, a, this.cScratch);
				}
				const tStart = color.n;
				for (let k = 0; k < tris.length; k += 3) {
					const i0 = tris[k];
					const i1 = tris[k + 1];
					const i2 = tris[k + 2];
					color.tri(nx[i0], ny[i0], nx[i1], ny[i1], nx[i2], ny[i2], fill);
				}
				this.stencilDraw(tStart, fill, true, pad);
			}
		}

		buildRiverParticles(sim, isErosion, lite, pad) {
			const C = WEBGPU.C;
			const parts = sim.particles;
			const nP = parts.length;
			const color = this.color;
			const invMax = 1 / Math.max(1, sim.params.maxSpeed);
			const invSed = 1 / Math.max(1e-6, sim.params.sedimentCapacity * 0.85);
			if (!lite && nP > 0) {
				if (isErosion) {
					for (let warm = 0; warm < 2; warm++) {
						const c = warm === 0 ? C.trailCool : C.trailWarm;
						const start = color.n;
						for (let i = 0; i < nP; i++) {
							const p = parts[i];
							if (((p.sediment || 0) * invSed >= 0.65) !== (warm === 1)) continue;
							let tx = p.vx * 0.048;
							let ty = p.vy * 0.048;
							const m2 = tx * tx + ty * ty;
							if (m2 > 225) {
								const s = 15 / Math.sqrt(m2);
								tx *= s;
								ty *= s;
							}
							color.strokeSeg(p.x - tx, p.y - ty, p.x, p.y, 1.5, c, false);
						}
						this.stencilDraw(start, c, false, pad);
					}
				} else {
					const start = color.n;
					for (let i = 0; i < nP; i++) {
						const p = parts[i];
						let tx = p.vx * 0.045;
						let ty = p.vy * 0.045;
						const m2 = tx * tx + ty * ty;
						if (m2 > 196) {
							const s = 14 / Math.sqrt(m2);
							tx *= s;
							ty *= s;
						}
						color.strokeSeg(p.x - tx, p.y - ty, p.x, p.y, 1.5, C.trailRiver, false);
					}
					this.stencilDraw(start, C.trailRiver, false, pad);
				}
				const glow = isErosion ? C.partGlowEro : C.partGlowRiv;
				const start = color.n;
				for (let i = 0; i < nP; i++) {
					const p = parts[i];
					color.circle(p.x, p.y, p.radius + 2.4, glow);
				}
				this.stencilDraw(start, glow, false, pad);
			}
			if (isErosion) {
				for (let band = 0; band < 4; band++) {
					const lo = WEBGPU.SED_BAND_CUTS[band];
					const hi = WEBGPU.SED_BAND_CUTS[band + 1];
					const c = C.sedBands[band];
					const start = color.n;
					for (let i = 0; i < nP; i++) {
						const p = parts[i];
						const t = (p.sediment || 0) * invSed;
						if (t <= lo || t > hi) continue;
						color.circle(p.x, p.y, p.radius, c);
					}
					this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
				}
			} else {
				for (let band = 0; band < 3; band++) {
					const lo = band === 0 ? -1 : band === 1 ? 0.35 : 0.7;
					const hi = band === 0 ? 0.35 : band === 1 ? 0.7 : Infinity;
					const c = C.speedBands[band];
					const start = color.n;
					for (let i = 0; i < nP; i++) {
						const p = parts[i];
						const t = Math.hypot(p.vx, p.vy) * invMax;
						if (t <= lo || t > hi) continue;
						color.circle(p.x, p.y, p.radius, c);
					}
					this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
				}
			}
		}

		buildFreeParticles(sim, lite) {
			const C = WEBGPU.C;
			const color = this.color;
			const body = sim.params.gravity ? C.freeGrav : C.freeFloat;
			const parts = sim.particles;
			const start = color.n;
			for (let i = 0; i < parts.length; i++) {
				const p = parts[i];
				if (!lite) color.strokeSeg(p.previousX, p.previousY, p.x, p.y, 1.2, C.freeTrail, false);
				color.circle(p.x, p.y, p.radius + 2.2, C.freeGlow);
				color.circle(p.x, p.y, p.radius, body);
			}
			this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
		}

		buildBrush(sim, opts, isRiver) {
			const C = WEBGPU.C;
			const color = this.color;
			const br = sim.brush;
			const mode = isRiver ? 0 : sim.gasMode;
			const tint = mode > 0 ? C.tintAdd : mode < 0 ? C.tintSink : C.tintIdle;
			const c0 = this.cScratch;
			const c1 = this.cScratch2;
			if (br.r > 1) {
				const M = sim.params.magnet;
				const band = SIM.haloWidth(br.r);
				const start = color.n;
				if (M !== 0) {
					const hc = M > 0 ? C.haloPull : C.haloPush;
					WEBGPU.withAlpha(hc, 0.11 * Math.abs(M), c0);
					WEBGPU.withAlpha(hc, 0, c1);
					color.ringArc(br.x, br.y, br.r, br.r + band, 0, MESH.TWO_PI, c0, c1, MESH.circleSegs(br.r + band));
				}
				WEBGPU.withAlpha(tint, mode !== 0 ? 0.08 : 0.03, c0);
				color.circle(br.x, br.y, br.r, c0);
				WEBGPU.withAlpha(tint, 0.85, c0);
				color.strokeRing(br.x, br.y, br.r, 1.3, c0);
				if (mode !== 0) {
					const pulse = (sim.time * 1.6) % 1;
					const rr = mode > 0 ? br.r * (0.25 + 0.75 * pulse) : br.r * (1 - 0.75 * pulse);
					WEBGPU.withAlpha(tint, 0.55 * (1 - pulse), c0);
					color.strokeRing(br.x, br.y, rr, 1, c0);
				}
				WEBGPU.withAlpha(tint, 0.7, c0);
				color.strokeSeg(br.x - 4, br.y, br.x + 4, br.y, 1, c0, false);
				if (mode >= 0) color.strokeSeg(br.x, br.y - 4, br.x, br.y + 4, 1, c0, false);
				this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
			} else if (opts.cursorShown) {
				const start = color.n;
				color.dashedRing(opts.cursorX, opts.cursorY, sim.params.brushRadius, 1, C.cursorDash, 3, 5);
				this.push(WEBGPU.PIPE_COLOR, start, color.n - start);
			}
		}
	},
};

if (typeof module !== 'undefined') module.exports = WEBGPU;
