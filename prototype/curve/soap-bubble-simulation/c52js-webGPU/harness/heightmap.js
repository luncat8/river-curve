'use strict';

(function () {
	var WORKGROUP_SIZE = 256;

	var GENERATE_WGSL = `
struct GenerateParams {
	nx : u32,
	ny : u32,
	seed : i32,
	octaves : u32,
	amplitude : f32,
	baseScale : f32,
	lacunarity : f32,
	gain : f32,
}
@group(0) @binding(0) var<uniform> p : GenerateParams;
@group(0) @binding(1) var<storage, read> gradients : array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> raw : array<f32>;

fn hashCell(x : i32, y : i32, seed : i32) -> u32 {
	var h = bitcast<u32>(seed)
		^ (bitcast<u32>(x) * 374761393u)
		^ (bitcast<u32>(y) * 668265263u);
	h = (h ^ (h >> 13u)) * 1274126177u;
	return h ^ (h >> 16u);
}
fn dotGradient(x : i32, y : i32, dx : f32, dy : f32, seed : i32) -> f32 {
	let g = hashCell(x, y, seed) >> 28u;
	let v = gradients[g];
	return v.x * dx + v.y * dy;
}
fn fade(t : f32) -> f32 {
	return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}
fn gradientNoise(x : f32, y : f32, seed : i32) -> f32 {
	let x0 = i32(floor(x));
	let y0 = i32(floor(y));
	let fx = x - f32(x0);
	let fy = y - f32(y0);
	let u = fade(fx);
	let v = fade(fy);
	let n00 = dotGradient(x0, y0, fx, fy, seed);
	let n10 = dotGradient(x0 + 1, y0, fx - 1.0, fy, seed);
	let n01 = dotGradient(x0, y0 + 1, fx, fy - 1.0, seed);
	let n11 = dotGradient(x0 + 1, y0 + 1, fx - 1.0, fy - 1.0, seed);
	let nx0 = n00 + (n10 - n00) * u;
	let nx1 = n01 + (n11 - n01) * u;
	return nx0 + (nx1 - nx0) * v;
}
@compute @workgroup_size(64)
fn generate(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	let count = p.nx * p.ny;
	if (i >= count) { return; }
	let x = i % p.nx;
	let y = i / p.nx;
	var sum = 0.0;
	var norm = 0.0;
	var amp = 1.0;
	var scale = p.baseScale;
	for (var octave = 0u; octave < p.octaves; octave++) {
		let octaveSeed = p.seed + i32(octave) * 1013;
		sum += amp * gradientNoise(f32(x) / scale, f32(y) / scale, octaveSeed);
		norm += amp;
		amp *= p.gain;
		scale *= p.lacunarity;
	}
	raw[i] = 0.5 + 0.5 * (sum / norm);
}
`;

	var REDUCE_RAW_WGSL = `
struct CountParams { count : u32, pad0 : u32, pad1 : u32, pad2 : u32 }
@group(0) @binding(0) var<uniform> p : CountParams;
@group(0) @binding(1) var<storage, read> inputValues : array<f32>;
@group(0) @binding(2) var<storage, read_write> outputPairs : array<vec2<f32>>;
var<workgroup> localMin : array<f32, 256>;
var<workgroup> localMax : array<f32, 256>;
@compute @workgroup_size(256)
fn reduce(@builtin(global_invocation_id) gid : vec3<u32>, @builtin(local_invocation_index) lid : u32, @builtin(workgroup_id) wid : vec3<u32>) {
	let index = gid.x;
	var lo = bitcast<f32>(0x7f7fffffu);
	var hi = -bitcast<f32>(0x7f7fffffu);
	if (index < p.count) {
		lo = inputValues[index];
		hi = lo;
	}
	localMin[lid] = lo;
	localMax[lid] = hi;
	workgroupBarrier();
	var stride = 128u;
	loop {
		if (lid < stride) {
			localMin[lid] = min(localMin[lid], localMin[lid + stride]);
			localMax[lid] = max(localMax[lid], localMax[lid + stride]);
		}
		workgroupBarrier();
		if (stride == 1u) { break; }
		stride = stride / 2u;
	}
	if (lid == 0u) { outputPairs[wid.x] = vec2<f32>(localMin[0], localMax[0]); }
}
`;

	var REDUCE_PAIRS_WGSL = `
struct CountParams { count : u32, pad0 : u32, pad1 : u32, pad2 : u32 }
@group(0) @binding(0) var<uniform> p : CountParams;
@group(0) @binding(1) var<storage, read> inputPairs : array<vec2<f32>>;
@group(0) @binding(2) var<storage, read_write> outputPairs : array<vec2<f32>>;
var<workgroup> localMin : array<f32, 256>;
var<workgroup> localMax : array<f32, 256>;
@compute @workgroup_size(256)
fn reduce(@builtin(global_invocation_id) gid : vec3<u32>, @builtin(local_invocation_index) lid : u32, @builtin(workgroup_id) wid : vec3<u32>) {
	let index = gid.x;
	var lo = bitcast<f32>(0x7f7fffffu);
	var hi = -bitcast<f32>(0x7f7fffffu);
	if (index < p.count) {
		let pair = inputPairs[index];
		lo = pair.x;
		hi = pair.y;
	}
	localMin[lid] = lo;
	localMax[lid] = hi;
	workgroupBarrier();
	var stride = 128u;
	loop {
		if (lid < stride) {
			localMin[lid] = min(localMin[lid], localMin[lid + stride]);
			localMax[lid] = max(localMax[lid], localMax[lid + stride]);
		}
		workgroupBarrier();
		if (stride == 1u) { break; }
		stride = stride / 2u;
	}
	if (lid == 0u) { outputPairs[wid.x] = vec2<f32>(localMin[0], localMax[0]); }
}
`;

	var NORMALIZE_WGSL = `
struct NormalizeParams { count : u32, amplitude : f32, pad0 : u32, pad1 : u32 }
@group(0) @binding(0) var<uniform> p : NormalizeParams;
@group(0) @binding(1) var<storage, read> raw : array<f32>;
@group(0) @binding(2) var<storage, read> extrema : array<vec2<f32>>;
@group(0) @binding(3) var<storage, read_write> heights : array<f32>;
@compute @workgroup_size(64)
fn normalize(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= p.count) { return; }
	let range = extrema[0];
	let span = range.y - range.x;
	if (span > 1e-9) {
		heights[i] = (raw[i] - range.x) * (p.amplitude / span);
	} else {
		heights[i] = p.amplitude * 0.5;
	}
}
`;

	function makeBuffer(device, size, usage, label) {
		return device.createBuffer({ size: Math.max(4, Math.ceil(size / 4) * 4), usage: usage, label: label });
	}

	function writeCount(device, count) {
		var buffer = makeBuffer(device, 16, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, 'heightmap-reduce-params');
		device.queue.writeBuffer(buffer, 0, new Uint32Array([count, 0, 0, 0]));
		return buffer;
	}

	function pipeline(device, code, entryPoint, label) {
		return device.createComputePipeline({
			layout: 'auto',
			compute: { module: device.createShaderModule({ code: code, label: label }), entryPoint: entryPoint },
			label: label,
		});
	}

	async function generate(device, nx, ny, seed, amplitude, options) {
		options = options || {};
		if (!device || !device.createComputePipeline || !device.createCommandEncoder) {
			throw new Error('heightmap compute requires a WebGPU compute-capable device');
		}
		if (!(Number.isInteger(nx) && nx > 0 && Number.isInteger(ny) && ny > 0)) {
			throw new Error('heightmap dimensions must be positive integers');
		}
		var count = nx * ny;
		if (!Number.isSafeInteger(count) || count <= 0) throw new Error('heightmap cell count is invalid');
		var G = GPUBufferUsage;
		var resources = [];
		function own(resource) { resources.push(resource); return resource; }
		var retainedOutput = null;
		var output;
		try {
			var generator = pipeline(device, GENERATE_WGSL, 'generate', 'heightmap-generate');
			var reduceRaw = pipeline(device, REDUCE_RAW_WGSL, 'reduce', 'heightmap-reduce-raw');
			var reducePairs = pipeline(device, REDUCE_PAIRS_WGSL, 'reduce', 'heightmap-reduce-pairs');
			var normalizePipeline = pipeline(device, NORMALIZE_WGSL, 'normalize', 'heightmap-normalize');
			var raw = own(makeBuffer(device, count * 4, G.STORAGE | G.COPY_SRC, 'heightmap-raw'));
			var heights = own(makeBuffer(device, count * 4, G.STORAGE | G.COPY_SRC | G.COPY_DST, 'heightmap-heights'));
			var gradientData = options.gradients || new Float32Array(32);
			if (!options.gradients) {
				for (var g = 0; g < 16; g++) {
					var angle = g * Math.PI / 8;
					gradientData[g * 2] = Math.fround(Math.cos(angle));
					gradientData[g * 2 + 1] = Math.fround(Math.sin(angle));
				}
			}
			if (gradientData.length !== 32) throw new Error('gradient table must contain 16 XY vectors');
			var gradients = own(makeBuffer(device, gradientData.byteLength, G.STORAGE | G.COPY_DST, 'heightmap-gradients'));
			device.queue.writeBuffer(gradients, 0, gradientData);
			var genParams = new ArrayBuffer(32);
			var genView = new DataView(genParams);
			genView.setUint32(0, nx, true);
			genView.setUint32(4, ny, true);
			genView.setInt32(8, seed | 0, true);
			genView.setUint32(12, Math.max(1, Math.floor(options.octaves || 4)), true);
			genView.setFloat32(16, amplitude > 0 ? amplitude : 0, true);
			genView.setFloat32(20, options.baseScale || 64, true);
			genView.setFloat32(24, options.lacunarity || 2, true);
			genView.setFloat32(28, options.gain || 0.5, true);
			var genUniform = own(makeBuffer(device, genParams.byteLength, G.UNIFORM | G.COPY_DST, 'heightmap-generate-params'));
			device.queue.writeBuffer(genUniform, 0, genParams);

			var firstGroups = Math.ceil(count / WORKGROUP_SIZE);
			var firstPairs = own(makeBuffer(device, firstGroups * 8, G.STORAGE, 'heightmap-extrema-0'));
			var reduction = [{ count: count, input: raw, output: firstPairs, pipeline: reduceRaw }];
			var previousCount = firstGroups;
			var previousPairs = firstPairs;
			while (previousCount > 1) {
				var groups = Math.ceil(previousCount / WORKGROUP_SIZE);
				var pairs = own(makeBuffer(device, groups * 8, G.STORAGE, 'heightmap-extrema-' + reduction.length));
				reduction.push({ count: previousCount, input: previousPairs, output: pairs, pipeline: reducePairs });
				previousCount = groups;
				previousPairs = pairs;
			}
			var normalizeParams = new ArrayBuffer(16);
			var normView = new DataView(normalizeParams);
			normView.setUint32(0, count, true);
			normView.setFloat32(4, amplitude > 0 ? amplitude : 0, true);
			var normUniform = own(makeBuffer(device, 16, G.UNIFORM | G.COPY_DST, 'heightmap-normalize-params'));
			device.queue.writeBuffer(normUniform, 0, normalizeParams);
			var readback = own(makeBuffer(device, count * 4, G.MAP_READ | G.COPY_DST, 'heightmap-readback'));

			var encoder = device.createCommandEncoder({ label: 'heightmap-compute' });
			var passDescriptor = { label: 'heightmap-generate-and-normalize' };
			if (options.timestampWrites) passDescriptor.timestampWrites = options.timestampWrites;
			var pass = encoder.beginComputePass(passDescriptor);
			pass.setPipeline(generator);
			pass.setBindGroup(0, device.createBindGroup({
				layout: generator.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: genUniform } },
					{ binding: 1, resource: { buffer: gradients } },
					{ binding: 2, resource: { buffer: raw } },
				],
			}));
			pass.dispatchWorkgroups(Math.ceil(count / 64));
			for (var r = 0; r < reduction.length; r++) {
				var stage = reduction[r];
				var countUniform = own(writeCount(device, stage.count));
				pass.setPipeline(stage.pipeline);
				pass.setBindGroup(0, device.createBindGroup({
					layout: stage.pipeline.getBindGroupLayout(0),
					entries: [
						{ binding: 0, resource: { buffer: countUniform } },
						{ binding: 1, resource: { buffer: stage.input } },
						{ binding: 2, resource: { buffer: stage.output } },
					],
				}));
				pass.dispatchWorkgroups(Math.ceil(stage.count / WORKGROUP_SIZE));
			}
			pass.setPipeline(normalizePipeline);
			pass.setBindGroup(0, device.createBindGroup({
				layout: normalizePipeline.getBindGroupLayout(0),
				entries: [
					{ binding: 0, resource: { buffer: normUniform } },
					{ binding: 1, resource: { buffer: raw } },
					{ binding: 2, resource: { buffer: previousPairs } },
					{ binding: 3, resource: { buffer: heights } },
				],
			}));
			pass.dispatchWorkgroups(Math.ceil(count / 64));
			pass.end();
			encoder.copyBufferToBuffer(heights, 0, readback, 0, count * 4);
			device.queue.submit([encoder.finish()]);
			if (device.queue && device.queue.onSubmittedWorkDone) await device.queue.onSubmittedWorkDone();
			await readback.mapAsync(GPUMapMode.READ);
			output = new Float32Array(count);
			output.set(new Float32Array(readback.getMappedRange(), 0, count));
			readback.unmap();
			if (options.retainGpuBuffer) {
				retainedOutput = heights;
				return {
					heights: output,
					buffer: heights,
					device: device,
					nx: nx,
					ny: ny,
					dispose: function () {
						if (!retainedOutput) return;
						retainedOutput.destroy();
						retainedOutput = null;
					},
				};
			}
			return output;
		} finally {
			for (var i = 0; i < resources.length; i++) {
				if (resources[i] && resources[i] !== retainedOutput && resources[i].destroy) resources[i].destroy();
			}
		}
	}

	var HeightmapCompute = {
		generate: generate,
		shaders: {
			generate: GENERATE_WGSL,
			reduceRaw: REDUCE_RAW_WGSL,
			reducePairs: REDUCE_PAIRS_WGSL,
			normalize: NORMALIZE_WGSL,
		},
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = HeightmapCompute;
	if (typeof window !== 'undefined') window.HeightmapCompute = HeightmapCompute;
})();
