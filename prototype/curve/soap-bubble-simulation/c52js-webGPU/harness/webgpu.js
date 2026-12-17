/* [adapted for river-curve Plateau from luncat8/gpu-browser-tests] webgpu.js - WebGPU helpers for browser-test pages: device init, shader compile checks,
   offscreen readback (never from a swapchain canvas texture - it lacks COPY_SRC on
   D3D12/Metal/Vulkan), pixel analysis, and a recording fallback device so the suite logic
   also runs headless under node (plumbing only, never a visual verdict).
   Generalized from galaxy-flythrough src/core/gpu-smoke.js (createOffscreenTarget,
   analyzePixels/diffPixels, createFallbackDevice) and planet-geotectonics webgpu-smoke.html
   (adapter fallback, uncaptured-error wiring, timestamp-query probe). */
'use strict';

(function () {
	/* ---------- device init ---------- */
	// Returns { adapter, device, fallback, format, tsQuery }. Throws with a readable message
	// when WebGPU is missing - the page turns that into a [FAIL] line, not a crash.
	async function initDevice(opts) {
		opts = opts || {};
		if (typeof navigator === 'undefined' || !navigator.gpu) {
			throw new Error('navigator.gpu missing - open in a browser with WebGPU (Chrome 113+ / Firefox 141+)');
		}
		var adapterOptions = { powerPreference: opts.powerPreference || 'high-performance', forceFallbackAdapter: false };
		var adapter = await navigator.gpu.requestAdapter(adapterOptions);
		var fallback = false;
		if (!adapter) {
			adapter = await navigator.gpu.requestAdapter({
				powerPreference: opts.powerPreference || 'high-performance', forceFallbackAdapter: true
			});
			fallback = true;
		}
		if (!adapter) throw new Error('no WebGPU adapter at all');
		var adapterTsQuery = !!(adapter.features && adapter.features.has('timestamp-query'));
		var device;
		if (adapterTsQuery && opts.timestampQuery) {
			try {
				device = await adapter.requestDevice({ requiredFeatures: ['timestamp-query'] });
			} catch (err) {
				// Optional instrumentation must not prevent the correctness suite from running.
				device = await adapter.requestDevice();
			}
		} else {
			device = await adapter.requestDevice();
		}
		var tsQuery = !!(device.features && device.features.has('timestamp-query'));
		// This template renders into an offscreen target and interprets readback as RGBA bytes.
		// Do not use the preferred canvas format here: common canvas formats are BGRA and would
		// silently swap red/blue in screenshots and pixel assertions.
		var format = 'rgba8unorm';
		// A returned handle alone is not a pass: validation errors arrive asynchronously.
		if (device.pushErrorScope && device.popErrorScope) {
			device.pushErrorScope('validation');
			var setupError = await device.popErrorScope();
			if (setupError) throw new Error('GPU setup validation: ' + setupError.message);
		}
		return {
			adapter: adapter, device: device, fallback: fallback, format: format,
			adapterTsQuery: adapterTsQuery, tsQuery: tsQuery
		};
	}

	/* ---------- shader compile check ---------- */
	async function compileCheck(device, code, label) {
		var mod = device.createShaderModule({ code: code, label: label });
		if (!mod || typeof mod.getCompilationInfo !== 'function') {
			return { ok: true, messages: [] };
		}
		var info = await mod.getCompilationInfo();
		var messages = [];
		var ok = true;
		for (var i = 0; i < info.messages.length; i++) {
			var m = info.messages[i];
			messages.push((m.type || 'info') + ': ' + m.message);
			if (m.type === 'error') ok = false;
		}
		return { ok: ok, messages: messages };
	}

	/* ---------- optional GPU timestamp-query timer ----------
	   Measures GPU execution inside one render/compute pass, not queue latency or readback.
	   Caller passes timer.writes as the pass descriptor's timestampWrites, submits the work,
	   then awaits timer.resolveMs(). Returns null when the adapter/device does not enable the
	   optional feature. Values are informational; timestamp quantization is implementation
	   dependent, so always retain the CPU-side wall/queue timing and report both. */
	function createTimestampTimer(device) {
		if (!device || !device.features || !device.features.has('timestamp-query')
			|| typeof device.createQuerySet !== 'function') return null;
		var querySet = device.createQuerySet({ type: 'timestamp', count: 2, label: 'harness-timestamps' });
		var resolveBuffer = device.createBuffer({
			size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
			label: 'harness-timestamp-resolve'
		});
		var readBuffer = device.createBuffer({
			size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
			label: 'harness-timestamp-readback'
		});
		var disposed = false;
		var resolved = false;
		return {
			writes: { querySet: querySet, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 },
			async resolveMs() {
				if (disposed) throw new Error('timestamp timer already disposed');
				if (resolved) throw new Error('timestamp timer resolves one pass only');
				resolved = true;
				var encoder = device.createCommandEncoder();
				encoder.resolveQuerySet(querySet, 0, 2, resolveBuffer, 0);
				encoder.copyBufferToBuffer(resolveBuffer, 0, readBuffer, 0, 16);
				device.queue.submit([encoder.finish()]);
				if (device.queue && typeof device.queue.onSubmittedWorkDone === 'function') {
					await device.queue.onSubmittedWorkDone();
				}
				await readBuffer.mapAsync(GPUMapMode.READ);
				var view = new DataView(readBuffer.getMappedRange());
				var start = view.getBigUint64(0, true);
				var end = view.getBigUint64(8, true);
				readBuffer.unmap();
				// Some drivers quantize short passes to identical timestamps. Do not publish
				// that as a measured 0 ms; null means the interval is below effective resolution.
				if (end <= start) return null;
				return Number(end - start) / 1000000;
			},
			dispose: function () {
				if (disposed) return;
				disposed = true;
				if (querySet && typeof querySet.destroy === 'function') querySet.destroy();
				if (resolveBuffer && typeof resolveBuffer.destroy === 'function') resolveBuffer.destroy();
				if (readBuffer && typeof readBuffer.destroy === 'function') readBuffer.destroy();
			}
		};
	}

	/* ---------- offscreen target + readback ---------- */
	// A dedicated RENDER_ATTACHMENT | COPY_SRC texture with a 256-byte-row-padded MAP_READ
	// staging buffer. readPixels() resolves to { rgba, width, height } or null when the
	// device cannot copy (mock devices in node tests implement the same surface).
	function createOffscreenTarget(device, format, width, height) {
		var texture = device.createTexture({
			size: [width, height, 1],
			format: format,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
			label: 'harness-offscreen'
		});
		var view = texture.createView();
		var bytesPerRow = Math.ceil(width * 4 / 256) * 256;
		var buffer = device.createBuffer({
			size: bytesPerRow * height,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
			label: 'harness-readback'
		});
		var disposed = false;
		async function readPixels() {
			var encoder = device.createCommandEncoder();
			if (typeof encoder.copyTextureToBuffer !== 'function') return null;
			// GPUImageCopyBuffer.buffer is required by WebIDL. Build the descriptor explicitly
			// and guard it here so a future refactor fails with a useful message before entering
			// the browser binding (which otherwise only reports "Required member is undefined").
			var destination = {
				buffer: buffer,
				offset: 0,
				bytesPerRow: bytesPerRow,
				rowsPerImage: height
			};
			if (!destination.buffer) throw new Error('readPixels: GPUImageCopyBuffer.buffer was not initialized');
			// The third argument is GPUExtent3D (width/height/depthOrArrayLayers), not
			// GPUImageCopyTexture (origin/size). A `size` member leaves required `width`
			// undefined and triggers the same WebIDL TypeError in real browsers.
			encoder.copyTextureToBuffer(
				{ texture: texture },
				destination,
				{ width: width, height: height, depthOrArrayLayers: 1 });
			device.queue.submit([encoder.finish()]);
			if (device.queue && typeof device.queue.onSubmittedWorkDone === 'function') {
				await device.queue.onSubmittedWorkDone();
			}
			await buffer.mapAsync(GPUMapMode.READ);
			var raw = new Uint8Array(buffer.getMappedRange());
			var rgba = new Uint8Array(width * height * 4);
			for (var y = 0; y < height; y++) {
				rgba.set(raw.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
			}
			buffer.unmap();
			return { rgba: rgba, width: width, height: height };
		}
		function dispose() {
			if (disposed) return;
			disposed = true;
			if (texture && typeof texture.destroy === 'function') texture.destroy();
			if (buffer && typeof buffer.destroy === 'function') buffer.destroy();
		}
		return { texture: texture, view: view, readPixels: readPixels, dispose: dispose };
	}

	/* ---------- recording fallback device (node tests) ----------
	   Implements just enough of the WebGPU surface for createOffscreenTarget + the demo
	   suites to run headless: every call is recorded, readback returns a synthetic bright
	   core. It executes no shader - plumbing only, never a numeric or visual oracle. */
	function createFallbackDevice() {
		var calls = [];
		function record(name, args) { calls.push({ name: name, args: args }); }
		var device = {
			calls: calls,
			limits: { maxStorageBufferBindingSize: 64 * 1024 * 1024, maxBufferSize: 64 * 1024 * 1024 },
			createBuffer: function (desc) {
				record('createBuffer', desc);
				var raw = new ArrayBuffer(desc.size);
				return {
					size: desc.size, usage: desc.usage, label: desc.label || '',
					getMappedRange: function () { return raw; },
					unmap: function () {},
					async mapAsync() {
						var u8 = new Uint8Array(raw);
						var stride = Math.ceil(64 * 4 / 256) * 256;
						for (var y = 0; y < 64; y++) {
							for (var x = 0; x < 64; x++) {
								var idx = y * stride + x * 4;
								if (idx + 3 >= u8.length) break;
								var bright = (x >= 24 && x < 40 && y >= 24 && y < 40) ? 160 : 12;
								u8[idx] = bright; u8[idx + 1] = bright; u8[idx + 2] = bright; u8[idx + 3] = 255;
							}
						}
					},
					destroy: function () { this.destroyed = true; }
				};
			},
			createTexture: function (desc) {
				record('createTexture', desc);
				var tex = {
					size: desc.size, format: desc.format, usage: desc.usage, label: desc.label || '',
					createView: function () { return { _tex: tex }; },
					destroy: function () { this.destroyed = true; }
				};
				return tex;
			},
			createSampler: function () { return {}; },
			createBindGroupLayout: function () { return {}; },
			createPipelineLayout: function () { return {}; },
			createShaderModule: function (desc) { record('createShaderModule', desc); return { code: desc.code }; },
			createRenderPipeline: function (desc) { record('createRenderPipeline', desc); return { desc: desc, getBindGroupLayout: function () { return {}; } }; },
			createComputePipeline: function (desc) { record('createComputePipeline', desc); return { desc: desc, getBindGroupLayout: function () { return {}; } }; },
			createBindGroup: function (desc) { record('createBindGroup', desc); return { desc: desc }; },
			createCommandEncoder: function () {
				return {
					beginRenderPass: function () {
						return {
							setPipeline: function () {}, setBindGroup: function () {},
							draw: function () {}, end: function () {}
						};
					},
					beginComputePass: function () {
						return {
							setPipeline: function () {}, setBindGroup: function () {},
							dispatchWorkgroups: function () {}, end: function () {}
						};
					},
					copyTextureToBuffer: function () { record('copyTextureToBuffer', arguments); },
					copyBufferToBuffer: function () {},
					finish: function () { return {}; }
				};
			},
			queue: {
				submit: function () { record('queue.submit', arguments); },
				onSubmittedWorkDone: function () { return Promise.resolve(); },
				writeBuffer: function () {}
			},
			pushErrorScope: function () {},
			popErrorScope: function () { return Promise.resolve(null); },
			lost: Promise.resolve({ reason: 'destroyed', message: '' })
		};
		return device;
	}

	var WebGPUHarness = {
		initDevice: initDevice,
		compileCheck: compileCheck,
		createTimestampTimer: createTimestampTimer,
		createOffscreenTarget: createOffscreenTarget,
		createFallbackDevice: createFallbackDevice
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = WebGPUHarness;
	if (typeof window !== 'undefined') window.WebGPUHarness = WebGPUHarness;
})();
