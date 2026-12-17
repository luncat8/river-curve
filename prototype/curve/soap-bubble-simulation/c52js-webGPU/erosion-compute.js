'use strict';

(function () {
	var SMOOTH_WGSL = `
struct SmoothParams {
	nx : u32, ny : u32,
	kWet : f32, kSlump : f32,
	talusSlope : f32, pad0 : f32, pad1 : f32, pad2 : f32,
}
@group(0) @binding(0) var<uniform> p : SmoothParams;
@group(0) @binding(1) var<storage, read> heights : array<f32>;
@group(0) @binding(2) var<storage, read> wet : array<u32>;
@group(0) @binding(3) var<storage, read_write> outputHeights : array<f32>;
fn edgeDelta(hi : f32, hj : f32, wi : bool, wj : bool) -> f32 {
	if (wi && wj) { return p.kWet * (hj - hi); }
	if (wi && !wj && hj - hi > p.talusSlope) { return p.kSlump * (hj - hi - p.talusSlope); }
	if (!wi && wj && hi - hj > p.talusSlope) { return -p.kSlump * (hi - hj - p.talusSlope); }
	return 0.0;
}
@compute @workgroup_size(256)
fn terrainSmooth(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	let count = p.nx * p.ny;
	if (i >= count) { return; }
	let x = i % p.nx;
	let y = i / p.nx;
	let hi = heights[i];
	let wi = wet[i] != 0u;
	var delta = 0.0;
	if (x > 0u) { let j = i - 1u; delta += edgeDelta(hi, heights[j], wi, wet[j] != 0u); }
	if (x + 1u < p.nx) { let j = i + 1u; delta += edgeDelta(hi, heights[j], wi, wet[j] != 0u); }
	if (y > 0u) { let j = i - p.nx; delta += edgeDelta(hi, heights[j], wi, wet[j] != 0u); }
	if (y + 1u < p.ny) { let j = i + p.nx; delta += edgeDelta(hi, heights[j], wi, wet[j] != 0u); }
	outputHeights[i] = hi + delta;
}
`;

	var BRUSH_WGSL = `
struct BrushParams {
	nx : u32, ny : u32,
	cx : f32, cy : f32,
	radius : f32, signedAmount : f32,
	minHeight : f32, maxHeight : f32,
	resultIndex : u32, pad1 : u32, pad2 : u32, pad3 : u32,
}
@group(0) @binding(0) var<uniform> p : BrushParams;
@group(0) @binding(1) var<storage, read_write> heights : array<f32>;
@group(0) @binding(2) var<storage, read_write> result : array<f32>;
var<workgroup> brushWeights : array<f32, 256>;
var<workgroup> oldHeights : array<f32, 256>;
var<workgroup> localSums : array<f32, 256>;

@compute @workgroup_size(256)
fn applyBrush(@builtin(local_invocation_index) lid : u32) {
	let centerX = clamp(p.cx, 0.0, f32(p.nx - 1u));
	let centerY = clamp(p.cy, 0.0, f32(p.ny - 1u));
	let r = max(p.radius, 0.5);
	let x0 = i32(floor(centerX - r));
	let y0 = i32(floor(centerY - r));
	let x1 = i32(ceil(centerX + r));
	let y1 = i32(ceil(centerY + r));
	let x = x0 + i32(lid % 16u);
	let y = y0 + i32(lid / 16u);
	var weight = 0.0;
	var index = 0u;
	var previous = 0.0;
	if (x >= 0 && x < i32(p.nx) && y >= 0 && y < i32(p.ny) && x <= x1 && y <= y1) {
		let dx = f32(x) - centerX;
		let dy = f32(y) - centerY;
		let d2 = dx * dx + dy * dy;
		if (d2 < r * r) {
			let t = 1.0 - d2 / (r * r);
			weight = t * t;
			index = u32(x + y * i32(p.nx));
			previous = heights[index];
		}
	}
	brushWeights[lid] = weight;
	oldHeights[lid] = previous;
	workgroupBarrier();

	var stride = 128u;
	loop {
		if (lid < stride) { brushWeights[lid] += brushWeights[lid + stride]; }
		workgroupBarrier();
		if (stride == 1u) { break; }
		stride = stride / 2u;
	}
	let weightSum = brushWeights[0];
	var delta = 0.0;
	if (weight > 0.0 && weightSum > 0.0 && abs(p.signedAmount) > 1e-12) {
		if (p.signedAmount < 0.0) {
			if (previous > p.minHeight) {
				let next = previous + weight * (p.signedAmount / weightSum);
				heights[index] = max(next, p.minHeight);
			}
		} else if (previous < p.maxHeight) {
			let next = previous + weight * (p.signedAmount / weightSum);
			heights[index] = min(next, p.maxHeight);
		}
		delta = heights[index] - previous;
	}
	localSums[lid] = delta;
	workgroupBarrier();

	stride = 128u;
	loop {
		if (lid < stride) { localSums[lid] += localSums[lid + stride]; }
		workgroupBarrier();
		if (stride == 1u) { break; }
		stride = stride / 2u;
	}
	if (lid == 0u) { result[p.resultIndex] = localSums[0]; }
}
`;

	var pipelinesByDevice = new WeakMap();
	function getPipelines(device) {
		var cached = pipelinesByDevice.get(device);
		if (cached) return cached;
		var brushModule = device.createShaderModule({ code: BRUSH_WGSL, label: 'erosion-brush-kernel' });
		var smoothModule = device.createShaderModule({ code: SMOOTH_WGSL, label: 'erosion-smooth-kernel' });
		cached = {
			brush: device.createComputePipeline({
				layout: 'auto', compute: { module: brushModule, entryPoint: 'applyBrush' }, label: 'erosion-brush-pipeline',
			}),
			smooth: device.createComputePipeline({
				layout: 'auto', compute: { module: smoothModule, entryPoint: 'terrainSmooth' }, label: 'erosion-smooth-pipeline',
			}),
		};
		pipelinesByDevice.set(device, cached);
		return cached;
	}

	function align(size) { return Math.max(4, Math.ceil(size / 4) * 4); }
	function createBuffer(device, size, usage, label) {
		return device.createBuffer({ size: align(size), usage: usage, label: label });
	}

	function normalizeBrush(brush) {
		brush = brush || {};
		var radius = brush.radius === undefined ? 4.2 : Number(brush.radius);
		if (!(radius > 0.5)) radius = 0.5;
		if (radius > 7) throw new Error('GPU brush radius is limited to 7 map cells per axis');
		if (brush.clampBudget) throw new Error('GPU brush does not yet support sequential clampBudget edits');
		var normalized = {
			cx: Number(brush.cx), cy: Number(brush.cy), radius: radius,
			signedAmount: Number(brush.signedAmount), minHeight: Number(brush.minHeight),
			maxHeight: Number.isFinite(brush.maxHeight) ? Number(brush.maxHeight) : 0.45,
		};
		if (!Object.values(normalized).every(Number.isFinite)) throw new Error('GPU brush parameters must be finite');
		return normalized;
	}

	async function applyBrushBatch(device, heightBuffer, nx, ny, brushes, smooth, options) {
		options = options || {};
		var readback = options.readback !== false;
		if (!device || !device.createComputePipeline || !heightBuffer) throw new Error('GPU brush requires a compute device and height buffer');
		if (!(Number.isInteger(nx) && nx > 0 && Number.isInteger(ny) && ny > 0)) throw new Error('brush map dimensions must be positive integers');
		if (!Array.isArray(brushes) || brushes.length > 256 || (brushes.length === 0 && !smooth)) throw new Error('GPU terrain batch must contain 1..256 edits or a smoothing pass');
		var prepared = brushes.map(normalizeBrush);
		var smoothParams = null;
		if (smooth) {
			var kWet = Number(smooth.kWet), kSlump = Number(smooth.kSlump), talusSlope = Number(smooth.talusSlope);
			if (!smooth.wetMask || smooth.wetMask.length !== nx * ny || ![kWet, kSlump, talusSlope].every(Number.isFinite)) {
				throw new Error('GPU smoothing requires a cell-sized wet mask and finite coefficients');
			}
			smoothParams = { wetMask: smooth.wetMask, kWet: kWet, kSlump: kSlump, talusSlope: talusSlope };
		}
		var G = GPUBufferUsage;
		if (!(heightBuffer.usage & G.STORAGE) || (readback && !(heightBuffer.usage & G.COPY_SRC))
			|| (smoothParams && !(heightBuffer.usage & G.COPY_DST))) {
			throw new Error('GPU terrain buffer requires STORAGE, COPY_SRC for readback, and COPY_DST for smoothing');
		}
		var count = nx * ny;
		var byteLength = count * Float32Array.BYTES_PER_ELEMENT;
		if (!Number.isSafeInteger(count) || heightBuffer.size < byteLength) throw new Error('GPU brush height buffer is too small');
		var resources = [];
		function own(resource) { resources.push(resource); return resource; }
		try {
			var params = prepared.map(function (brush, index) {
				var buffer = own(createBuffer(device, 48, G.UNIFORM | G.COPY_DST, 'erosion-brush-params-' + index));
				var data = new ArrayBuffer(48);
				var view = new DataView(data);
				view.setUint32(0, nx, true);
				view.setUint32(4, ny, true);
				view.setFloat32(8, brush.cx, true);
				view.setFloat32(12, brush.cy, true);
				view.setFloat32(16, brush.radius, true);
				view.setFloat32(20, brush.signedAmount, true);
				view.setFloat32(24, brush.minHeight, true);
				view.setFloat32(28, brush.maxHeight, true);
				view.setUint32(32, index, true);
				device.queue.writeBuffer(buffer, 0, data);
				return buffer;
			});
			var resultUsage = G.STORAGE | (readback ? G.COPY_SRC : 0);
			var result = own(createBuffer(device, Math.max(4, brushes.length * 4), resultUsage, 'erosion-brush-results'));
			var mapReadback = readback ? own(createBuffer(device, byteLength, G.MAP_READ | G.COPY_DST, 'erosion-brush-map-readback')) : null;
			var resultReadback = readback ? own(createBuffer(device, Math.max(4, brushes.length * 4), G.MAP_READ | G.COPY_DST, 'erosion-brush-result-readback')) : null;
			var smoothResources = null;
			if (smoothParams) {
				var smoothUniform = own(createBuffer(device, 32, G.UNIFORM | G.COPY_DST, 'erosion-smooth-params'));
				var smoothData = new ArrayBuffer(32);
				var smoothView = new DataView(smoothData);
				smoothView.setUint32(0, nx, true);
				smoothView.setUint32(4, ny, true);
				smoothView.setFloat32(8, smoothParams.kWet, true);
				smoothView.setFloat32(12, smoothParams.kSlump, true);
				smoothView.setFloat32(16, smoothParams.talusSlope, true);
				device.queue.writeBuffer(smoothUniform, 0, smoothData);
				var wetData = new Uint32Array(count);
				for (var wi = 0; wi < count; wi++) wetData[wi] = smoothParams.wetMask[wi] ? 1 : 0;
				var wetBuffer = own(createBuffer(device, count * 4, G.STORAGE | G.COPY_DST, 'erosion-smooth-wet-mask'));
				device.queue.writeBuffer(wetBuffer, 0, wetData);
				var smoothOutput = own(createBuffer(device, byteLength, G.STORAGE | G.COPY_SRC, 'erosion-smooth-output'));
				smoothResources = { uniform: smoothUniform, wet: wetBuffer, output: smoothOutput, pipeline: getPipelines(device).smooth };
			}
			var pipeline = getPipelines(device).brush;
			var layout = pipeline.getBindGroupLayout(0);
			var bindGroups = params.map(function (param) {
				return device.createBindGroup({
					layout: layout,
					entries: [
						{ binding: 0, resource: { buffer: param } },
						{ binding: 1, resource: { buffer: heightBuffer } },
						{ binding: 2, resource: { buffer: result } },
					],
				});
			});
			var encoder = device.createCommandEncoder({ label: 'erosion-brush-batch' });
			var pass = encoder.beginComputePass({ label: 'erosion-brush-transactions' });
			pass.setPipeline(pipeline);
			for (var i = 0; i < bindGroups.length; i++) {
				pass.setBindGroup(0, bindGroups[i]);
				pass.dispatchWorkgroups(1);
			}
			if (smoothResources) {
				var smoothGroup = device.createBindGroup({
					layout: smoothResources.pipeline.getBindGroupLayout(0),
					entries: [
						{ binding: 0, resource: { buffer: smoothResources.uniform } },
						{ binding: 1, resource: { buffer: heightBuffer } },
						{ binding: 2, resource: { buffer: smoothResources.wet } },
						{ binding: 3, resource: { buffer: smoothResources.output } },
					],
				});
				pass.setPipeline(smoothResources.pipeline);
				pass.setBindGroup(0, smoothGroup);
				pass.dispatchWorkgroups(Math.ceil(count / 256));
			}
			pass.end();
			if (smoothResources) encoder.copyBufferToBuffer(smoothResources.output, 0, heightBuffer, 0, byteLength);
			if (readback) {
				encoder.copyBufferToBuffer(heightBuffer, 0, mapReadback, 0, byteLength);
				if (brushes.length) encoder.copyBufferToBuffer(result, 0, resultReadback, 0, brushes.length * 4);
			}
			device.queue.submit([encoder.finish()]);
			if (!readback) {
				var pendingResources = resources.splice(0, resources.length);
				var disposePending = function () {
					for (var pr = 0; pr < pendingResources.length; pr++) {
						if (pendingResources[pr] && pendingResources[pr].destroy) pendingResources[pr].destroy();
					}
				};
				if (device.queue.onSubmittedWorkDone) device.queue.onSubmittedWorkDone().then(disposePending, disposePending);
				else disposePending();
				return { submitted: true, brushCount: brushes.length };
			}
			if (device.queue.onSubmittedWorkDone) await device.queue.onSubmittedWorkDone();
			await mapReadback.mapAsync(GPUMapMode.READ);
			if (brushes.length) await resultReadback.mapAsync(GPUMapMode.READ);
			var heights = new Float32Array(count);
			heights.set(new Float32Array(mapReadback.getMappedRange(), 0, count));
			var measured = new Float32Array(brushes.length);
			if (brushes.length) measured.set(new Float32Array(resultReadback.getMappedRange(), 0, brushes.length));
			mapReadback.unmap();
			if (brushes.length) resultReadback.unmap();
			return { heights: heights, measured: measured };
		} finally {
			for (var i = 0; i < resources.length; i++) {
				if (resources[i] && resources[i].destroy) resources[i].destroy();
			}
		}
	}

	async function applyBrush(device, heightBuffer, nx, ny, brush) {
		var batch = await applyBrushBatch(device, heightBuffer, nx, ny, [brush]);
		return { heights: batch.heights, measured: batch.measured[0] };
	}

	var ErosionCompute = { applyBrush: applyBrush, applyBrushBatch: applyBrushBatch, shader: BRUSH_WGSL, smoothShader: SMOOTH_WGSL };
	if (typeof module !== 'undefined' && module.exports) module.exports = ErosionCompute;
	if (typeof window !== 'undefined') window.ErosionCompute = ErosionCompute;
})();
