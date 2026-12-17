'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Env = require('../harness/env.js');
const BrowserTest = require('../harness/harness.js');
const WebGPUHarness = require('../harness/webgpu.js');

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
  target.dispose();
});

test('WebGPU timestamp helper resolves a pass duration in milliseconds', async () => {
  global.GPUBufferUsage = { QUERY_RESOLVE: 1, COPY_SRC: 2, COPY_DST: 4, MAP_READ: 8 };
  global.GPUMapMode = { READ: 1 };
  const querySet = { destroy() {} };
  const readback = {
    async mapAsync() {},
    getMappedRange() {
      const data = new ArrayBuffer(16);
      const view = new DataView(data);
      view.setBigUint64(0, 2000000n, true);
      view.setBigUint64(8, 3500000n, true);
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


test('project smoke page wires production scripts in load order and its inline suites parse', () => {
  const fs = require('fs');
  const path = require('path');
  const vm = require('vm');
  const dir = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(dir, 'webgpu-smoke.html'), 'utf8');
  const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  assert.ok(srcs.length >= 12, 'page loads sim + harness scripts');
  for (const src of srcs) assert.ok(fs.existsSync(path.resolve(dir, src)), 'script exists: ' + src);
  const order = ['sim.js', 'webgpu.js', 'harness/env.js', 'harness/harness.js', 'harness/webgpu.js'];
  let last = -1;
  for (const name of order) {
    const i = srcs.findIndex((s2) => s2.endsWith(name));
    assert.ok(i > last, name + ' loads in order');
    last = i;
  }
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  new vm.Script(inline[0]);
  assert.match(inline[0], /WGSL_HTEX/, 'terrain oracle uses the production shader');
  assert.match(inline[0], /hasLiveGas|lab/, 'suites cover the lab scene');
});
