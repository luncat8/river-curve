'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Env = require('../harness/env.js');
const BrowserTest = require('../harness/harness.js');
const WebGPUHarness = require('../harness/webgpu.js');
const HeightmapCompute = require('../harness/heightmap.js');
const ErosionCompute = require('../erosion-compute.js');
const EROSION = require('../erosion.js');

test('environment header uses compact local time, readable browser major, OS/arch, and GPU class', () => {
  const stamp = Env.stamp(new Date(2026, 11, 17, 1, 48, 3, 516));
  assert.equal(stamp, '01:48:03.516');
  assert.equal(Env.fileStamp(new Date(2026, 11, 17, 1, 51, 28, 0)), '2026-12-17-01-51-28');
  assert.equal(Env.browser('Mozilla/5.0 Chrome/123.4.5.6 Safari/537.36 Edg/123.4'), 'Edge 123');
  assert.equal(Env.browser('Mozilla/5.0 Chrome/123.4.5.6 Safari/537.36'), 'Chrome 123');
  assert.equal(Env.browser('Mozilla/5.0 Firefox/141.0'), 'Firefox 141');
  assert.equal(Env.platform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/123'), 'win x86_64');
  assert.equal(Env.platform('Mozilla/5.0 (X11; Linux aarch64) Chrome/123'), 'linux arm64');
  assert.equal(Env.gpu({ info: { vendor: 'NVIDIA Corporation', device: 'Sensitive model string' } }), 'hardware nvidia');
  assert.equal(Env.gpu({ info: { vendor: 'nvidia', architecture: 'ampere', device: 'Sensitive model string' } }), 'hardware nvidia/ampere');
  assert.equal(Env.gpu({ info: { vendor: 'Google Inc.', description: 'ANGLE SwiftShader' } }), 'software swiftshader');
  assert.equal(Env.gpu(null), 'none');
});

test('pixel analysis and diff helpers expose visual evidence metrics', () => {
  const pixels = new Uint8Array([
    0, 0, 0, 255,
    255, 255, 255, 255,
  ]);
  const stats = BrowserTest.analyzePixels(pixels, 2, 1);
  assert.equal(stats.litPixels, 1);
  assert.equal(stats.nonFinite, 0);
	assert.ok(stats.totalLuma > 250);
  assert.equal(BrowserTest.diffPixels(pixels, pixels).diffPx, 0);
  const changed = new Uint8Array(pixels);
  changed[0] = 1;
  const diff = BrowserTest.diffPixels(pixels, changed);
  assert.equal(diff.diffPx, 1);
  assert.equal(diff.maxAbs, 1);
});

test('runSuite wires notes, checks, timing, and runtime errors into a report', async () => {
  const report = await BrowserTest.runSuite('sample', async (kind, ctx) => {
    ctx.note('suite', kind + ' began');
    ctx.check('sample', 'oracle matches', true, 'expected value');
    ctx.check('sample', 'intentional failure', false, 'example of a failing gate');
  }, { errors: ['uncaptured GPU error'] });
  assert.equal(report.ok, false);
  assert.equal(report.total, 3); // two supplied gates plus the standard runtime-error gate
  assert.equal(report.failed, 2);
  assert.match(report.text, /\[suite\] sample began/);
  assert.match(report.text, /no uncaught browser or GPU errors/);
});

test('offscreen readback uses row-padded RGBA pixels and can run against the recording facade', async () => {
  global.GPUTextureUsage = { RENDER_ATTACHMENT: 1, COPY_SRC: 2 };
  global.GPUBufferUsage = { COPY_DST: 1, MAP_READ: 2 };
  global.GPUMapMode = { READ: 1 };
  const device = WebGPUHarness.createFallbackDevice();
  const target = WebGPUHarness.createOffscreenTarget(device, 'rgba8unorm', 64, 64);
  const result = await target.readPixels();
  assert.equal(result.width, 64);
  assert.equal(result.height, 64);
  assert.equal(result.rgba.length, 64 * 64 * 4);
  const center = (32 * 64 + 32) * 4;
  const corner = 0;
  assert.equal(result.rgba[center], 160);
  assert.equal(result.rgba[corner], 12);
  const copy = device.calls.find((call) => call.name === 'copyTextureToBuffer');
  assert.ok(copy, 'readPixels encodes copyTextureToBuffer');
  // GPUImageCopyBuffer has `required GPUBuffer buffer` — omitting it throws
  // "TypeError: Required member is undefined." in real browsers (Chrome 151 did).
  assert.ok(copy.args[1].buffer, 'copy destination carries its required buffer member');
  assert.equal(copy.args[1].buffer.label, 'harness-readback');
  assert.equal(copy.args[1].bytesPerRow % 256, 0, 'bytesPerRow keeps the 256-byte copy pitch');
  assert.deepEqual(copy.args[2], { width: 64, height: 64, depthOrArrayLayers: 1 },
    'copy extent supplies the required WebGPU width and height fields');
  target.dispose();
});

test('P2 heightmap compute exposes seeded noise/reduction/normalization kernels and validates inputs', async () => {
  assert.deepEqual(Object.keys(HeightmapCompute.shaders), ['generate', 'reduceRaw', 'reducePairs', 'normalize']);
  assert.match(HeightmapCompute.shaders.generate, /fn hashCell/);
  assert.match(HeightmapCompute.shaders.reduceRaw, /@workgroup_size\(256\)/);
  assert.match(HeightmapCompute.shaders.reducePairs, /outputPairs\[wid.x\]/);
  assert.match(HeightmapCompute.shaders.normalize, /p\.amplitude \/ span/);
  assert.match(HeightmapCompute.generate.toString(), /retainGpuBuffer/);
  await assert.rejects(HeightmapCompute.generate({}, 128, 256, 1, 0.15), /compute-capable/);
  await assert.rejects(HeightmapCompute.generate({ createComputePipeline() {}, createCommandEncoder() {} }, 0, 256, 1, 0.15), /positive integers/);
});

test('production erosion capture records CPU-measured brushes for ordered GPU replay', () => {
  const er = EROSION.create(16, 16);
  const map = { nx: 16, ny: 16, heights: new Float32Array(256).fill(0.2) };
  EROSION.beginGpuCapture(er);
  const measured = EROSION.applyBrush(er, map, 8, 8, -0.03, 0.01, 0.45, 4.2);
  const captured = EROSION.endGpuCapture(er);
  assert.equal(captured.unsupported, false);
  assert.equal(captured.brushes.length, 1);
  assert.equal(captured.brushes[0].measured, measured);
  assert.equal(captured.brushes[0].signedAmount, -0.03);
  assert.equal(captured.smoothing, null);
});

test('P2 GPU erosion batch exposes ordered carve/deposit transactions and guards unsupported modes', async () => {
  assert.match(ErosionCompute.shader, /@workgroup_size\(256\)/);
  assert.match(ErosionCompute.shader, /weightSum/);
  assert.match(ErosionCompute.shader, /result\[p\.resultIndex\]/);
  assert.match(ErosionCompute.smoothShader, /fn terrainSmooth\(/, 'WGSL entry point avoids reserved keywords');
  assert.doesNotMatch(ErosionCompute.smoothShader, /fn smooth\(/);
  assert.match(ErosionCompute.smoothShader, /edgeDelta/);
  assert.match(ErosionCompute.smoothShader, /outputHeights\[i\] = hi \+ delta/);
  assert.match(ErosionCompute.applyBrushBatch.toString(), /smoothResources/);
  assert.match(ErosionCompute.applyBrushBatch.toString(), /readback !== false/, 'GPU mirror mode avoids terrain readback');
  assert.match(ErosionCompute.applyBrushBatch.toString(), /getPipelines\(device\)/, 'compute pipelines are reused per device');
  assert.match(ErosionCompute.applyBrushBatch.toString(), /dispatchWorkgroups/);
  await assert.rejects(ErosionCompute.applyBrushBatch({ createComputePipeline() {} }, {}, 0, 16, [{}]), /positive integers/);
  await assert.rejects(ErosionCompute.applyBrushBatch({ createComputePipeline() {} }, {}, 16, 16, [{ radius: 8 }]), /limited to 7/);
  await assert.rejects(ErosionCompute.applyBrushBatch({ createComputePipeline() {} }, {}, 16, 16, [{ clampBudget: true }]), /does not yet support/);
});

test('WebGPU timestamp helper resolves a pass duration in milliseconds', async () => {
  global.GPUBufferUsage = { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 };
  global.GPUMapMode = { READ: 1 };
  const querySet = { destroy() {} };
  let startNs = 2000000n;
  let endNs = 3500000n;
  const readback = {
    async mapAsync() {},
    getMappedRange() {
      const data = new ArrayBuffer(16);
      const view = new DataView(data);
      view.setBigUint64(0, startNs, true);
      view.setBigUint64(8, endNs, true);
      return data;
    },
    unmap() {},
    destroy() {},
  };
  let buffers = 0;
  const device = {
    features: { has: (feature) => feature === 'timestamp-query' },
    createQuerySet() { return querySet; },
    createBuffer() { buffers += 1; return buffers === 1 ? { destroy() {} } : readback; },
    createCommandEncoder() {
      return {
        resolveQuerySet() {},
        copyBufferToBuffer() {},
        finish() { return {}; },
      };
    },
    queue: { submit() {}, onSubmittedWorkDone: async () => {} },
  };
  const timer = WebGPUHarness.createTimestampTimer(device);
  assert.ok(timer);
  assert.equal(timer.writes.querySet, querySet);
  assert.equal(await timer.resolveMs(), 1.5);
  timer.dispose();

  startNs = 4000000n;
  endNs = 4000000n;
  const quantizedTimer = WebGPUHarness.createTimestampTimer(device);
  assert.equal(await quantizedTimer.resolveMs(), null,
    'identical timestamps mean below effective resolution, not a measured zero-duration pass');
  quantizedTimer.dispose();
});

test('mounted harness hooks uncaptured WebGPU errors into the active run state', () => {
  const oldWindow = global.window;
  const oldLocation = global.location;
  const oldError = console.error;
  global.window = { addEventListener() {} };
  global.location = { search: '?autorun=0' };
  try {
    const mounted = BrowserTest.mount({ run: async () => {} });
    const device = {};
    assert.equal(BrowserTest.hookDevice(device), true);
    device.onuncapturederror({ error: { message: 'validation test' } });
    assert.match(mounted.errors[0], /webgpu uncaptured: validation test/);
  } finally {
    console.error = oldError;
    if (oldWindow === undefined) delete global.window; else global.window = oldWindow;
    if (oldLocation === undefined) delete global.location; else global.location = oldLocation;
  }
});


test('intentional device destruction at teardown is not reported as a runtime error', async () => {
  const oldWindow = global.window;
  const oldLocation = global.location;
  global.window = { addEventListener() {} };
  global.location = { search: '?autorun=0' };
  try {
    const mounted = BrowserTest.mount({ run: async () => {} });
    let resolveLost;
    const device = { lost: new Promise((resolve) => { resolveLost = resolve; }) };
    assert.equal(BrowserTest.hookDevice(device), true);
    resolveLost({ reason: 'destroyed', message: 'Device was destroyed.' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(mounted.errors, [], 'device.destroy() at teardown is a clean ending');
    device.lost = Promise.resolve({ reason: 'unknown', message: 'adapter gone' });
    BrowserTest.hookDevice(device);
    await new Promise((resolve) => setImmediate(resolve));
    assert.match(mounted.errors[0], /device lost: unknown · adapter gone/);
  } finally {
    if (oldWindow === undefined) delete global.window; else global.window = oldWindow;
    if (oldLocation === undefined) delete global.location; else global.location = oldLocation;
  }
});

test('device loss is only reported while a run is in flight', async () => {
  const capture = BrowserTest.captureErrors();
  capture.hookDevice({ lost: Promise.resolve({ reason: 'unknown', message: 'adapter gone' }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(capture.errors.length, 1);
  capture.errors.length = 0;
  capture.setActive(false);
  capture.hookDevice({ lost: Promise.resolve({ reason: 'unknown', message: 'A valid external Instance reference no longer exists.' }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(capture.errors, [], 'teardown after the last check is not a run failure');
});

test('project smoke page wires production scripts in load order and its suites parse', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const dir = path.join(__dirname, '..');
  const appHtml = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  const appScripts = [...appHtml.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const appCompute = appScripts.indexOf('erosion-compute.js');
  assert.ok(appCompute > appScripts.indexOf('webgpu.js') && appCompute < appScripts.indexOf('main.js'), 'production GPU erosion helper loads before app boot');
  const html = fs.readFileSync(path.join(dir, 'webgpu-smoke.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.ok(srcs.length >= 12, 'page loads sim + harness scripts');
  for (const src of srcs) assert.ok(fs.existsSync(path.resolve(dir, src)), 'script exists: ' + src);
  const order = ['sim.js', 'webgpu.js', 'harness/env.js', 'harness/harness.js', 'harness/webgpu.js', 'harness/particles-wgsl.js', 'harness/particles-wgsl-cloth.js', 'harness/particles.js', 'harness/heightmap.js', 'erosion-compute.js'];
  let last = -1;
  for (const name of order) {
    const i = srcs.findIndex((s2) => s2.endsWith(name));
    assert.ok(i > last, name + ' loads in order');
    last = i;
  }
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  new vm.Script(inline[0]);
  const suiteScripts = srcs.filter((s2) => s2.startsWith('harness/suite'));
  assert.ok(suiteScripts.length >= 6, 'smoke page splits its suites into their own classic scripts');
  for (const src of suiteScripts) {
    const source = fs.readFileSync(path.resolve(dir, src), 'utf8');
    new vm.Script(source, { filename: src });
    assert.ok(source.split('\n').length <= 600, src + ' stays within the file-size guidance');
    assert.match(source, /^\/\/ owns: /, src + ' declares what it owns');
  }
  const pageSource = suiteScripts.map((s2) => fs.readFileSync(path.resolve(dir, s2), 'utf8')).join('\n') + '\n' + inline[0];
  assert.match(pageSource, /WGSL_HTEX/, 'terrain oracle uses the production shader');
  assert.match(pageSource, /TIMESTAMP_DRAW_REPEATS\s*=\s*128/, 'GPU timing uses a heavy repeated-draw workload');
  assert.match(pageSource, /ParticleStage\.create/, 'particle suite drives the GPU stage');
  assert.match(pageSource, /advanceRiverParticles/, 'particle suite compares against the CPU stage');
  assert.match(pageSource, /drawRepeats/, 'renderer applies the workload multiplier within the timed pass');
  assert.match(pageSource, /HeightmapCompute\.generate/, 'P2 GPU heightmap compute is exercised by the browser suite');
  assert.match(pageSource, /heightmapSize[^\n]*1024/, 'default P2 compute benchmark targets a 1024-square map');
  assert.match(pageSource, /GPU seeded heightmap agrees with CPU reference/, 'GPU generation is compared against MAP.generate');
  assert.match(pageSource, /GPU heightmap output remains resident/, 'browser suite checks the output buffer can be retained on-device');
  assert.match(pageSource, /ErosionCompute\.applyBrushBatch/, 'P2 GPU erosion is exercised as a batched end-to-end task');
  assert.match(pageSource, /32-edit erosion \+ wet-bed smoothing matches CPU terrain \+ ledger/, 'GPU batch validates final terrain and accumulated ledger');
  assert.match(pageSource, /GPU transaction replays production particle sediment \+ bed smoothing/, 'terrain suite includes a real particle-to-GPU transaction gate');
  assert.match(pageSource, /EROSION\.exchangeParticle\(/, 'browser gate exercises production sediment exchange');
  assert.match(pageSource, /smoothRiverBed\(cpuBrushLedger/, 'the integrated workload includes CPU wet-bed smoothing oracle');
  assert.match(pageSource, /ErosionCompute\.applyBrushBatch\([\s\S]*?smoothing\)/, 'GPU batch includes wet-bed diffusion and talus slumping');
  assert.match(pageSource, /production renderer consumes resident GPU height buffer/, 'production renderer is tested with a direct GPU buffer bind');
  assert.match(pageSource, /renderer replays particle terrain to resident GPU mirror/, 'production renderer replay is checked against the CPU map');
  const rendererSource = fs.readFileSync(path.join(dir, 'webgpu.js'), 'utf8');
  assert.match(rendererSource, /buffer: \{ type: 'read-only-storage' \}/, 'production terrain pipeline reads height storage buffers');
  assert.match(rendererSource, /map\.gpuHeightmap/, 'renderer accepts a version-matched resident map buffer');
  assert.match(rendererSource, /EROSION\.beginGpuCapture/, 'renderer arms CPU brush capture after syncing terrain');
  assert.match(rendererSource, /readback: false/, 'production replay remains GPU-resident without per-frame map readback');
  assert.match(pageSource, /hasLiveGas|lab/, 'suites cover the lab scene');
});
