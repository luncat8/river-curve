// owns: WebGPU pipelines, glass-owned MSAA/scene/depth24plus targets, uniform packing and single-encoder multi-pass dispatch
// edit for: render pass sequence, vertex buffer layouts, target resizing, timestamp hook, resource teardown

const GLASS_RENDERER = {
	SAMPLE_COUNT: 4,

	create(opts) {
		const device = opts.device;
		const format = opts.format;
		const r = {
			device,
			format,
			ctx: opts.ctx || null,
			getResolveView: opts.getResolveView || null,
			cw: 0,
			ch: 0,
			destroyed: false,
			u: new Float32Array(GLASS_SHADERS.UNIFORM_FLOATS),
			uBuf: null,
			terrainVBuf: null,
			terrainIBuf: null,
			terrainHBuf: null,
			terrainH0Buf: null,
			solidVBuf: null,
			waterVBuf: null,
			glassVBuf: null,
			reliefHBuf: null,
			reliefInfoBuf: null,
			reliefInfoData: new Float32Array(128 * 8),
			reliefSlots: 0,
			galleryBuf: null,
			galleryDirty: true,
			sampler: null,
			msaaTex: null,
			msaaView: null,
			// two 1x resolve targets so a glass pass never reads and resolves the same texture in one pass
			sceneTex: [null, null],
			sceneView: [null, null],
			depthTex: null,
			depthView: null,
			bglU: null,
			bglTerrain: null,
			bglScene: null,
			bglGallery: null,
			bgU: null,
			bgTerrain: null,
			bgScene: [null, null],
			bgGallery: null,
			pipeSky: null,
			pipeTerrain: null,
			pipeSolid: null,
			pipeWater: null,
			pipeGlassOuterBack: null,
			pipeGlassOuterFront: null,
			pipeGallery: null,
			opaqueColor: {
				view: null,
				resolveTarget: null,
				clearValue: { r: 0.03, g: 0.04, b: 0.07, a: 1 },
				loadOp: 'clear',
				storeOp: 'store',
			},
			opaqueDepth: {
				view: null,
				depthClearValue: 1,
				depthLoadOp: 'clear',
				depthStoreOp: 'store',
			},
			opaquePass: null,
			glassColor: {
				view: null,
				resolveTarget: null,
				loadOp: 'load',
				storeOp: 'store',
			},
			// depthReadOnly omits depthLoadOp/depthStoreOp per WebGPU spec so depthTex can also be read in WGSL
			glassDepth: {
				view: null,
				depthReadOnly: true,
			},
			glassPass: null,
			galleryColor: {
				view: null,
				clearValue: { r: 0.03, g: 0.04, b: 0.07, a: 1 },
				loadOp: 'clear',
				storeOp: 'store',
			},
			galleryPass: null,
			lastPasses: 0,
			lastDraws: 0,
			lastSubmitMs: 0,
			maxBufferSize: (device.limits && device.limits.maxBufferSize) || (256 * 1024 * 1024),
			maxStorageBindingSize: (device.limits && device.limits.maxStorageBufferBindingSize)
				|| (device.limits && device.limits.maxBufferSize) || (128 * 1024 * 1024),
			solidVerts: 0,
			waterVerts: 0,
			glassVerts: 0,
		};
		r.opaquePass = { colorAttachments: [r.opaqueColor], depthStencilAttachment: r.opaqueDepth };
		r.glassPass = { colorAttachments: [r.glassColor], depthStencilAttachment: r.glassDepth };
		r.galleryPass = { colorAttachments: [r.galleryColor] };
		GLASS_RENDERER.init(r);
		return r;
	},

	init(r) {
		const device = r.device;
		const format = r.format;
		const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
		const F = GPUShaderStage.FRAGMENT;

		r.bglU = device.createBindGroupLayout({
			entries: [{ binding: 0, visibility: VF, buffer: { type: 'uniform' } }],
		});
		r.bglTerrain = device.createBindGroupLayout({
			entries: [
				{ binding: 0, visibility: VF, buffer: { type: 'uniform' } },
				{ binding: 1, visibility: F, buffer: { type: 'read-only-storage' } },
				{ binding: 2, visibility: F, buffer: { type: 'read-only-storage' } },
			],
		});
		r.bglScene = device.createBindGroupLayout({
			entries: [
				{ binding: 0, visibility: F, texture: { sampleType: 'float', viewDimension: '2d', multisampled: false } },
				{ binding: 1, visibility: F, sampler: { type: 'filtering' } },
				{ binding: 2, visibility: F, texture: { sampleType: 'depth', viewDimension: '2d', multisampled: true } },
				{ binding: 3, visibility: F, buffer: { type: 'read-only-storage' } },
				{ binding: 4, visibility: F, buffer: { type: 'read-only-storage' } },
			],
		});
		r.bglGallery = device.createBindGroupLayout({
			entries: [
				{ binding: 0, visibility: VF, buffer: { type: 'uniform' } },
				{ binding: 1, visibility: F, buffer: { type: 'read-only-storage' } },
			],
		});

		const layU = device.createPipelineLayout({ bindGroupLayouts: [r.bglU] });
		const layTerrain = device.createPipelineLayout({ bindGroupLayouts: [r.bglTerrain] });
		const layGlass = device.createPipelineLayout({ bindGroupLayouts: [r.bglU, r.bglScene] });
		const layGallery = device.createPipelineLayout({ bindGroupLayouts: [r.bglGallery] });

		const modSky = device.createShaderModule({ label: 'glass-sky', code: GLASS_SHADERS.sky() });
		const modTerrain = device.createShaderModule({ label: 'glass-terrain', code: GLASS_SHADERS.terrain() });
		const modSolid = device.createShaderModule({ label: 'glass-solid', code: GLASS_SHADERS.solid() });
		const modWater = device.createShaderModule({ label: 'glass-water', code: GLASS_SHADERS.water() });
		const modGlass = device.createShaderModule({ label: 'glass-live', code: GLASS_SHADERS.liveGlass() });
		const modGallery = device.createShaderModule({ label: 'glass-gallery', code: GLASS_SHADERS.gallery() });

		const target = [{ format, writeMask: GPUColorWrite.ALL }];
		const msaa = { count: GLASS_RENDERER.SAMPLE_COUNT };

		const layout32 = [{
			arrayStride: 32,
			attributes: [
				{ shaderLocation: 0, offset: 0, format: 'float32x3' },
				{ shaderLocation: 1, offset: 12, format: 'float32x3' },
				{ shaderLocation: 2, offset: 24, format: 'float32x2' },
			],
		}];
		const layout40 = [{
			arrayStride: 40,
			attributes: [
				{ shaderLocation: 0, offset: 0, format: 'float32x3' },
				{ shaderLocation: 1, offset: 12, format: 'float32x3' },
				{ shaderLocation: 2, offset: 24, format: 'float32x4' },
			],
		}];

		r.pipeSky = device.createRenderPipeline({
			label: 'glass-sky',
			layout: layU,
			vertex: { module: modSky, entryPoint: 'vs_sky' },
			fragment: { module: modSky, entryPoint: 'fs_sky', targets: target },
			primitive: { topology: 'triangle-list', cullMode: 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'always' },
			multisample: msaa,
		});
		r.pipeTerrain = device.createRenderPipeline({
			label: 'glass-terrain',
			layout: layTerrain,
			vertex: { module: modTerrain, entryPoint: 'vs_terrain', buffers: layout32 },
			fragment: { module: modTerrain, entryPoint: 'fs_terrain', targets: target },
			primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
			multisample: msaa,
		});
		r.pipeSolid = device.createRenderPipeline({
			label: 'glass-solid',
			layout: layU,
			vertex: { module: modSolid, entryPoint: 'vs_solid', buffers: layout32 },
			fragment: { module: modSolid, entryPoint: 'fs_solid', targets: target },
			primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
			multisample: msaa,
		});
		r.pipeWater = device.createRenderPipeline({
			label: 'glass-water',
			layout: layU,
			vertex: { module: modWater, entryPoint: 'vs_water', buffers: layout40 },
			fragment: { module: modWater, entryPoint: 'fs_water', targets: target },
			primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'none' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
			multisample: msaa,
		});
		r.pipeGlassOuterBack = device.createRenderPipeline({
			label: 'glass-live-far-inner',
			layout: layGlass,
			vertex: { module: modGlass, entryPoint: 'vs_glass_inner', buffers: layout40 },
			fragment: { module: modGlass, entryPoint: 'fs_glass_inner', targets: target },
			primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'front' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
			multisample: msaa,
		});
		r.pipeGlassOuterFront = device.createRenderPipeline({
			label: 'glass-live-outer-front',
			layout: layGlass,
			vertex: { module: modGlass, entryPoint: 'vs_glass_outer', buffers: layout40 },
			fragment: { module: modGlass, entryPoint: 'fs_glass_outer', targets: target },
			primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back' },
			depthStencil: { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' },
			multisample: msaa,
		});
		r.pipeGallery = device.createRenderPipeline({
			label: 'glass-gallery',
			layout: layGallery,
			vertex: { module: modGallery, entryPoint: 'vs_gallery' },
			fragment: { module: modGallery, entryPoint: 'fs_gallery', targets: target },
			primitive: { topology: 'triangle-list', cullMode: 'none' },
			multisample: { count: 1 },
		});

		r.uBuf = device.createBuffer({
			label: 'glass-uniforms',
			size: GLASS_SHADERS.UNIFORM_BYTES,
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		});
		r.galleryBuf = device.createBuffer({
			label: 'glass-gallery-shells',
			size: GLASS_GEOM.MAX_GALLERY * GLASS_GEOM.GALLERY_STRIDE * 4,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		r.terrainHBuf = device.createBuffer({
			label: 'glass-terrain-h',
			size: 16,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		r.terrainH0Buf = device.createBuffer({
			label: 'glass-terrain-h0',
			size: 16,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		r.reliefHBuf = device.createBuffer({
			label: 'glass-relief-h',
			size: 16,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		r.reliefInfoBuf = device.createBuffer({
			label: 'glass-relief-info',
			size: 32,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		r.sampler = device.createSampler({
			magFilter: 'linear',
			minFilter: 'linear',
			addressModeU: 'clamp-to-edge',
			addressModeV: 'clamp-to-edge',
		});

		r.bgU = device.createBindGroup({
			layout: r.bglU,
			entries: [{ binding: 0, resource: { buffer: r.uBuf } }],
		});
		r.bgGallery = device.createBindGroup({
			layout: r.bglGallery,
			entries: [
				{ binding: 0, resource: { buffer: r.uBuf } },
				{ binding: 1, resource: { buffer: r.galleryBuf } },
			],
		});
		GLASS_RENDERER.rebuildTerrainBindGroup(r);
	},

	rebuildSceneBindGroups(r) {
		if (!r.sceneView[0] || !r.sceneView[1] || !r.depthView) return;
		for (let i = 0; i < 2; i++) {
			r.bgScene[i] = r.device.createBindGroup({
				layout: r.bglScene,
				entries: [
					{ binding: 0, resource: r.sceneView[i] },
					{ binding: 1, resource: r.sampler },
					{ binding: 2, resource: r.depthView },
					{ binding: 3, resource: { buffer: r.reliefHBuf } },
					{ binding: 4, resource: { buffer: r.reliefInfoBuf } },
				],
			});
		}
	},

	rebuildTerrainBindGroup(r) {
		r.bgTerrain = r.device.createBindGroup({
			layout: r.bglTerrain,
			entries: [
				{ binding: 0, resource: { buffer: r.uBuf } },
				{ binding: 1, resource: { buffer: r.terrainHBuf } },
				{ binding: 2, resource: { buffer: r.terrainH0Buf } },
			],
		});
	},

	ensureTargets(r, cw, ch) {
		if (r.cw === cw && r.ch === ch && r.msaaTex) return;
		r.cw = cw;
		r.ch = ch;
		if (r.msaaTex) r.msaaTex.destroy();
		if (r.sceneTex[0]) r.sceneTex[0].destroy();
		if (r.sceneTex[1]) r.sceneTex[1].destroy();
		if (r.depthTex) r.depthTex.destroy();
		const d = r.device;
		const sc = GLASS_RENDERER.SAMPLE_COUNT;
		r.msaaTex = d.createTexture({
			label: 'glass-msaa',
			size: [cw, ch],
			sampleCount: sc,
			format: r.format,
			usage: GPUTextureUsage.RENDER_ATTACHMENT,
		});
		for (let i = 0; i < 2; i++) {
			r.sceneTex[i] = d.createTexture({
				label: i === 0 ? 'glass-scene-resolve-a' : 'glass-scene-resolve-b',
				size: [cw, ch],
				sampleCount: 1,
				format: r.format,
				usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
			});
			r.sceneView[i] = r.sceneTex[i].createView();
		}
		r.depthTex = d.createTexture({
			label: 'glass-depth',
			size: [cw, ch],
			sampleCount: sc,
			format: 'depth24plus',
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
		});
		r.msaaView = r.msaaTex.createView();
		r.depthView = r.depthTex.createView();
		GLASS_RENDERER.rebuildSceneBindGroups(r);
	},

	ensureBuffer(r, key, minBytes, usage, label, maxBytes) {
		const limit = maxBytes !== undefined ? Math.min(r.maxBufferSize, maxBytes) : r.maxBufferSize;
		const want = Math.min(minBytes, limit);
		let buf = r[key];
		if (!buf || buf.size < want) {
			if (buf) buf.destroy();
			const size = Math.min(limit, Math.max(256, Math.ceil(want / 4096) * 4096));
			buf = r.device.createBuffer({ label, size, usage });
			r[key] = buf;
			return true;
		}
		return false;
	},

	clampVerts(r, floats, stride) {
		const total = (floats / stride) | 0;
		const maxByLimit = Math.floor(r.maxBufferSize / (stride * 4 * 3)) * 3;
		return total <= maxByLimit ? total : maxByLimit;
	},

	uploadLive(r, geom, relief) {
		const q = r.device.queue;
		if (geom.terrainDirty) {
			if (geom.terrainV.n > 0) {
				const bytes = geom.terrainV.n * 4;
				GLASS_RENDERER.ensureBuffer(r, 'terrainVBuf', bytes, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, 'glass-terrain-v');
				q.writeBuffer(r.terrainVBuf, 0, geom.terrainV.data, 0, geom.terrainV.n);
			}
			if (geom.terrainI.n > 0) {
				const bytes = geom.terrainI.n * 4;
				GLASS_RENDERER.ensureBuffer(r, 'terrainIBuf', bytes, GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, 'glass-terrain-i');
				q.writeBuffer(r.terrainIBuf, 0, geom.terrainI.data, 0, geom.terrainI.n);
			}
			geom.terrainDirty = false;
		}
		if (geom.terrainHeightDirty && geom.terrainH.length > 0) {
			const bytes = geom.terrainH.length * 4;
			const a = GLASS_RENDERER.ensureBuffer(r, 'terrainHBuf', bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, 'glass-terrain-h');
			const b = GLASS_RENDERER.ensureBuffer(r, 'terrainH0Buf', bytes, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, 'glass-terrain-h0');
			if (a || b) GLASS_RENDERER.rebuildTerrainBindGroup(r);
			q.writeBuffer(r.terrainHBuf, 0, geom.terrainH, 0, geom.terrainH.length);
			q.writeBuffer(r.terrainH0Buf, 0, geom.terrainH0, 0, geom.terrainH0.length);
			geom.terrainHeightDirty = false;
		}
		r.solidVerts = GLASS_RENDERER.clampVerts(r, geom.solidV.n, GLASS_GEOM.STRIDE_SOLID);
		if (r.solidVerts > 0) {
			const nf = r.solidVerts * GLASS_GEOM.STRIDE_SOLID;
			GLASS_RENDERER.ensureBuffer(r, 'solidVBuf', nf * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, 'glass-solid-v');
			q.writeBuffer(r.solidVBuf, 0, geom.solidV.data, 0, nf);
		}
		r.waterVerts = GLASS_RENDERER.clampVerts(r, geom.waterV.n, GLASS_GEOM.STRIDE_WATER);
		if (r.waterVerts > 0) {
			const nf = r.waterVerts * GLASS_GEOM.STRIDE_WATER;
			GLASS_RENDERER.ensureBuffer(r, 'waterVBuf', nf * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, 'glass-water-v');
			q.writeBuffer(r.waterVBuf, 0, geom.waterV.data, 0, nf);
		}
		r.glassVerts = GLASS_RENDERER.clampVerts(r, geom.glassV.n, GLASS_GEOM.STRIDE_GLASS);
		if (r.glassVerts > 0) {
			const nf = r.glassVerts * GLASS_GEOM.STRIDE_GLASS;
			GLASS_RENDERER.ensureBuffer(r, 'glassVBuf', nf * 4, GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, 'glass-live-v');
			q.writeBuffer(r.glassVBuf, 0, geom.glassV.data, 0, nf);
		}
		const reliefLimit = Math.min(r.maxBufferSize, r.maxStorageBindingSize);
		const maxSlotsH = Math.floor(reliefLimit / (GLASS_RELIEF.G2 * 4));
		const maxSlotsI = Math.floor(reliefLimit / 32);
		const wantSlots = relief && r.glassVerts > 0 ? Math.min(relief.count, maxSlotsH, maxSlotsI) : 0;
		r.reliefSlots = wantSlots;
		if (wantSlots > 0) {
			const hFloats = wantSlots * GLASS_RELIEF.G2;
			const iFloats = wantSlots * 8;
			if (iFloats > r.reliefInfoData.length) {
				let cap = r.reliefInfoData.length;
				while (cap < iFloats) cap *= 2;
				r.reliefInfoData = new Float32Array(cap);
			}
			const info = r.reliefInfoData;
			for (let s = 0; s < wantSlots; s++) {
				const o = s * 8;
				info[o] = relief.fOx[s];
				info[o + 1] = relief.fOy[s];
				info[o + 2] = relief.fInvDx[s];
				info[o + 3] = relief.fInvDy[s];
				info[o + 4] = relief.fP[s];
				info[o + 5] = 0;
				info[o + 6] = 0;
				info[o + 7] = 0;
			}
			const ra = GLASS_RENDERER.ensureBuffer(r, 'reliefHBuf', hFloats * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, 'glass-relief-h', reliefLimit);
			const rb = GLASS_RENDERER.ensureBuffer(r, 'reliefInfoBuf', iFloats * 4, GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, 'glass-relief-info', reliefLimit);
			if (ra || rb) GLASS_RENDERER.rebuildSceneBindGroups(r);
			q.writeBuffer(r.reliefHBuf, 0, relief.hPool, 0, hFloats);
			q.writeBuffer(r.reliefInfoBuf, 0, info, 0, iFloats);
		}
	},

	packUniforms(r, cam, sim, geom, params, cw, ch, mapView) {
		const u = r.u;
		u.set(cam.viewProj, 0);
		u.set(cam.invViewProj, 16);
		u[32] = cam.eye[0];
		u[33] = cam.eye[1];
		u[34] = cam.eye[2];
		u[35] = sim ? sim.time : 0;
		u[36] = cw;
		u[37] = ch;
		u[38] = 1 / cw;
		u[39] = 1 / ch;

		const az = params.sunAzimuth;
		const el = params.sunElevation;
		const ce = Math.cos(el);
		u[40] = Math.cos(az) * ce;
		u[41] = Math.sin(el);
		u[42] = Math.sin(az) * ce;
		u[43] = params.sunIntensity;

		u[44] = params.ior;
		u[45] = params.wall;
		u[46] = params.density;
		u[47] = params.iridescence;

		u[48] = params.dispersion;
		u[49] = params.layers;
		u[50] = geom.galleryCount;
		u[51] = params.neutralTint ? 1 : 0;

		u[52] = params.waterIor;
		u[53] = params.mercuryF0;
		u[54] = params.waterAbsorption;
		u[55] = params.meniscusWidth;

		const isRiver = !!sim && SIM.isRiverScene(sim.scene) && !!sim.map;
		const isEro = isRiver && SIM.isErosionScene(sim.scene) && !!sim.erosion;
		const mv = mapView || (isEro ? 'height' : 'total');
		const modeId = mv === 'total' ? 1 : mv === 'delta' && isEro ? 2 : mv === 'gradient' ? 3 : 0;
		u[56] = modeId;
		u[57] = isRiver ? sim.map.nx : 2;
		u[58] = isRiver ? sim.map.ny : 2;
		u[59] = isRiver && sim.map.tilt > 0 ? sim.map.tilt : 0;

		u[60] = isEro ? 1 : 0;
		u[61] = geom.terrainIsDish ? 1 : 0;
		u[62] = params.hScale;
		u[63] = sim ? Math.hypot(sim.hx, sim.hy) : 1;

		u[64] = sim ? sim.cx : 0;
		u[65] = sim ? sim.cy : 0;
		u[66] = sim ? sim.hx : 1;
		u[67] = sim ? sim.hy : 1;

		u[68] = params.backdropMode || 0;
		u[69] = params.backdropParam !== undefined ? params.backdropParam : 0.5;
		u[70] = params.floorY !== undefined ? params.floorY : -1.9;
		u[71] = 0;

		u[72] = GLASS_RELIEF.GRID;
		u[73] = r.reliefSlots;
		u[74] = 0;
		u[75] = 0;
		u[76] = 0;
		u[77] = 0;
		u[78] = 0;
		u[79] = 0;
	},

	drawBucketRange(pass, geom, start, end, maxVerts) {
		const order = geom.faceOrder;
		const first = geom.faceFirst;
		const count = geom.faceCount;
		let draws = 0;
		for (let i = start; i < end; i++) {
			const slot = order[i];
			const f = first[slot];
			if (f >= maxVerts) continue;
			const avail = Math.floor((maxVerts - f) / 3) * 3;
			const vc = count[slot] <= avail ? count[slot] : avail;
			if (vc > 0) {
				pass.draw(vc, 1, f, 0);
				draws++;
			}
		}
		return draws;
	},

	render(r, cam, sim, geom, params, cw, ch, mapView, timestampWrites, relief) {
		if (r.destroyed || !(cw > 0 && ch > 0)) return;
		const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
		const finalView = r.getResolveView ? r.getResolveView() : r.ctx.getCurrentTexture().createView();
		GLASS_CAMERA.update(cam, cw / ch);
		const device = r.device;

		const isGallery = params.mode !== 'live';
		const tw = timestampWrites || null;
		let passes = 0;
		let draws = 0;

		if (isGallery) {
			r.reliefSlots = 0;
			GLASS_RENDERER.packUniforms(r, cam, sim, geom, params, cw, ch, mapView);
			device.queue.writeBuffer(r.uBuf, 0, r.u);
			if (r.galleryDirty) {
				device.queue.writeBuffer(r.galleryBuf, 0, geom.gallery);
				r.galleryDirty = false;
			}
			const encoder = device.createCommandEncoder({ label: 'glass-gallery-encoder' });
			r.galleryColor.view = finalView;
			r.galleryPass.timestampWrites = tw ? (tw.gallery || tw.glass || undefined) : undefined;
			const pass = encoder.beginRenderPass(r.galleryPass);
			pass.setPipeline(r.pipeGallery);
			pass.setBindGroup(0, r.bgGallery);
			pass.draw(3, 1, 0, 0);
			pass.end();
			passes = 1;
			draws = 1;
			device.queue.submit([encoder.finish()]);
			r.lastPasses = passes;
			r.lastDraws = draws;
			r.lastSubmitMs = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
			return;
		}

		GLASS_RENDERER.ensureTargets(r, cw, ch);
		GLASS_RENDERER.uploadLive(r, geom, relief || null);
		GLASS_RENDERER.packUniforms(r, cam, sim, geom, params, cw, ch, mapView);
		device.queue.writeBuffer(r.uBuf, 0, r.u);

		const hasBubbles = geom.shellCount > 0 && r.glassVerts > 0 && params.wall > 1e-5 && params.layers >= 1;
		const encoder = device.createCommandEncoder({ label: 'glass-live-encoder' });

		r.opaqueColor.view = r.msaaView;
		r.opaqueColor.resolveTarget = hasBubbles ? r.sceneView[0] : finalView;
		r.opaqueColor.storeOp = hasBubbles ? 'store' : 'discard';
		r.opaqueDepth.view = r.depthView;
		r.opaqueDepth.depthStoreOp = hasBubbles ? 'store' : 'discard';
		r.opaquePass.timestampWrites = tw ? (tw.opaque || undefined) : undefined;

		const op = encoder.beginRenderPass(r.opaquePass);
		op.setPipeline(r.pipeSky);
		op.setBindGroup(0, r.bgU);
		op.draw(3, 1, 0, 0);
		draws++;

		if (geom.terrainI.n > 0 && r.terrainVBuf && r.terrainIBuf) {
			op.setPipeline(r.pipeTerrain);
			op.setBindGroup(0, r.bgTerrain);
			op.setVertexBuffer(0, r.terrainVBuf);
			op.setIndexBuffer(r.terrainIBuf, 'uint32');
			op.drawIndexed(geom.terrainI.n, 1, 0, 0, 0);
			draws++;
		}
		if (r.waterVerts > 0 && r.waterVBuf) {
			op.setPipeline(r.pipeWater);
			op.setBindGroup(0, r.bgU);
			op.setVertexBuffer(0, r.waterVBuf);
			op.draw(r.waterVerts, 1, 0, 0);
			draws++;
		}
		if (r.solidVerts > 0 && r.solidVBuf) {
			op.setPipeline(r.pipeSolid);
			op.setBindGroup(0, r.bgU);
			op.setVertexBuffer(0, r.solidVBuf);
			op.draw(r.solidVerts, 1, 0, 0);
			draws++;
		}
		op.end();
		passes++;

		if (hasBubbles && r.glassVBuf) {
			GLASS_GEOM.sortShellsBackToFront(geom, cam.eye);
			const n = geom.shellCount;
			const maxBuckets = Math.min(Math.max(Math.ceil(params.layers / 2), 1), 3);
			const buckets = n < maxBuckets ? n : maxBuckets;
			const drawInner = params.layers >= 2;
			let readIdx = 0;
			r.glassDepth.view = r.depthView;
			for (let b = 0; b < buckets; b++) {
				const start = Math.floor((b * n) / buckets);
				const end = Math.floor(((b + 1) * n) / buckets);
				if (start >= end) continue;
				const isLast = b === buckets - 1;
				if (drawInner) {
					const writeIdx = 1 - readIdx;
					r.glassColor.view = r.msaaView;
					r.glassColor.storeOp = 'store';
					r.glassColor.resolveTarget = r.sceneView[writeIdx];
					r.glassPass.timestampWrites = undefined;
					const bp = encoder.beginRenderPass(r.glassPass);
					bp.setBindGroup(0, r.bgU);
					bp.setBindGroup(1, r.bgScene[readIdx]);
					bp.setVertexBuffer(0, r.glassVBuf);
					bp.setPipeline(r.pipeGlassOuterBack);
					draws += GLASS_RENDERER.drawBucketRange(bp, geom, start, end, r.glassVerts);
					bp.end();
					passes++;
					readIdx = writeIdx;
				}
				const writeIdx = 1 - readIdx;
				r.glassColor.view = r.msaaView;
				r.glassColor.storeOp = isLast ? 'discard' : 'store';
				r.glassColor.resolveTarget = isLast ? finalView : r.sceneView[writeIdx];
				r.glassPass.timestampWrites = isLast && tw ? (tw.glass || undefined) : undefined;
				const fp = encoder.beginRenderPass(r.glassPass);
				fp.setBindGroup(0, r.bgU);
				fp.setBindGroup(1, r.bgScene[readIdx]);
				fp.setVertexBuffer(0, r.glassVBuf);
				fp.setPipeline(r.pipeGlassOuterFront);
				draws += GLASS_RENDERER.drawBucketRange(fp, geom, start, end, r.glassVerts);
				fp.end();
				passes++;
				readIdx = writeIdx;
			}
		}

		device.queue.submit([encoder.finish()]);
		r.lastPasses = passes;
		r.lastDraws = draws;
		r.lastSubmitMs = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
	},

	destroy(r) {
		if (!r || r.destroyed) return;
		r.destroyed = true;
		const destroyable = [
			'uBuf', 'terrainVBuf', 'terrainIBuf', 'terrainHBuf', 'terrainH0Buf',
			'solidVBuf', 'waterVBuf', 'glassVBuf', 'reliefHBuf', 'reliefInfoBuf', 'galleryBuf',
			'msaaTex', 'depthTex',
		];
		for (let i = 0; i < destroyable.length; i++) {
			const k = destroyable[i];
			if (r[k]) {
				r[k].destroy();
				r[k] = null;
			}
		}
		for (let i = 0; i < 2; i++) {
			if (r.sceneTex[i]) {
				r.sceneTex[i].destroy();
				r.sceneTex[i] = null;
			}
			r.sceneView[i] = null;
			r.bgScene[i] = null;
		}
		r.msaaView = r.depthView = null;
		r.bgU = r.bgTerrain = r.bgGallery = null;
		r.device = null;
		r.ctx = null;
	},
};

if (typeof window !== 'undefined') window.GLASS_RENDERER = GLASS_RENDERER;
if (typeof module !== 'undefined') module.exports = GLASS_RENDERER;
