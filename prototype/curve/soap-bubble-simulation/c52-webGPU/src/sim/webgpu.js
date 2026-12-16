// owns: WebGPU port of render.js — pipelines, WGSL, tessellated draw list
// edit for: stroke/circle tessellation, draw order, shader uniforms, MSAA

import { haloWidth, isErosionScene, isRiverScene } from "./Sim";
import { edgeFill } from "./banks";
import { ensureTerrainCanvas } from "./render";

const TWO_PI = Math.PI * 2;
const GRADIENT_ARROW_STRIDE = 6;
const SED_BAND_CUTS = [-1, 0.35, 0.65, 1.0, Infinity];
const SED_BAND_FILLS = [col("#86e4ff"), col("#d8f6ff"), col("#f6dc9b"), col("#ffb65c")];
const BANK_BAND_CUTS = [-1, 0.25, 0.6, 1.0, Infinity];
const BANK_BAND_STROKES = [
    col("rgba(220,242,255,0.82)"),
    col("rgba(248,236,196,0.92)"),
    col("rgba(252,196,92,0.96)"),
    col("rgba(242,118,52,1.00)"),
];
const BANK_BAND_WIDTHS = [1.5, 2.1, 2.7, 3.4];
const BG_INNER = [13 / 255, 20 / 255, 34 / 255, 1];
const BG_OUTER = [7 / 255, 10 / 255, 18 / 255, 1];

/** parse #rgb / #rrggbb / rgb() / rgba() into [r, g, b, a] bytes */
function col(css) {
    if (css[0] === "#") {
        let h = css.slice(1);
        if (h.length === 3)
            h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
        return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 255];
    }
    const nums = css.match(/[\d.]+/g) || [0, 0, 0, 1];
    const a = nums.length > 3 ? Number(nums[3]) : 1;
    return [Math.round(Number(nums[0])), Math.round(Number(nums[1])), Math.round(Number(nums[2])), Math.round(a * 255)];
}
/** hsla(hue°, sat%, light%, alpha) → [r, g, b, a bytes] */
function hsla(h, s, l, a) {
    h = (((h % 360) + 360) % 360) / 360;
    s /= 100;
    l /= 100;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
        if (t < 0)
            t += 1;
        if (t > 1)
            t -= 1;
        if (t < 1 / 6)
            return p + (q - p) * 6 * t;
        if (t < 1 / 2)
            return q;
        if (t < 2 / 3)
            return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255), Math.round(a * 255)];
}
const A = (a) => Math.round(a * 255);
const circleSegs = (r) => Math.max(10, Math.min(72, Math.ceil(r * 2.2) + 6));

// ------------------------------------------------------------------ meshes
/** interleaved vertex mesh: stride 12 (pos f32x2 + color unorm8x4) or 20 (+uv) */
class Mesh {
    constructor(stride) {
        this.stride = stride;
        this.n = 0;
        this.buf = new ArrayBuffer(0);
        this.f32 = new Float32Array(0);
        this.u8 = new Uint8Array(0);
        this.gpuBuf = null;
    }
    reset() {
        this.n = 0;
    }
    get bytes() {
        return this.n * this.stride;
    }
    _need(verts) {
        const need = (this.n + verts) * this.stride;
        if (need <= this.buf.byteLength)
            return;
        let cap = Math.max(this.buf.byteLength, 1 << 16);
        while (cap < need)
            cap *= 2;
        const nb = new ArrayBuffer(cap);
        new Uint8Array(nb).set(new Uint8Array(this.buf, 0, this.n * this.stride));
        this.buf = nb;
        this.f32 = new Float32Array(nb);
        this.u8 = new Uint8Array(nb);
    }
    vert(x, y, c) {
        this._need(1);
        const o = this.n * this.stride;
        const q = o >> 2;
        this.f32[q] = x;
        this.f32[q + 1] = y;
        this.u8[o + 8] = c[0];
        this.u8[o + 9] = c[1];
        this.u8[o + 10] = c[2];
        this.u8[o + 11] = c[3];
        this.n++;
    }
    vertUV(x, y, u, v, c) {
        this._need(1);
        const o = this.n * this.stride;
        const q = o >> 2;
        this.f32[q] = x;
        this.f32[q + 1] = y;
        this.f32[q + 2] = u;
        this.f32[q + 3] = v;
        this.u8[o + 16] = c[0];
        this.u8[o + 17] = c[1];
        this.u8[o + 18] = c[2];
        this.u8[o + 19] = c[3];
        this.n++;
    }
    tri(x0, y0, x1, y1, x2, y2, c) {
        this.vert(x0, y0, c);
        this.vert(x1, y1, c);
        this.vert(x2, y2, c);
    }
    quad(x0, y0, x1, y1, x2, y2, x3, y3, c) {
        this.tri(x0, y0, x1, y1, x2, y2, c);
        this.tri(x0, y0, x2, y2, x3, y3, c);
    }
    circle(cx, cy, r, c) {
        const segs = circleSegs(r);
        for (let i = 0; i < segs; i++) {
            const a0 = (i / segs) * TWO_PI;
            const a1 = ((i + 1) / segs) * TWO_PI;
            this.tri(cx, cy, cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, c);
        }
    }
    /** annulus sector from angle a0 to a1 (radians), inner color cIn, outer color cOut */
    ringArc(cx, cy, r0, r1, a0, a1, cIn, cOut, minSegs = 2) {
        const span = Math.abs(a1 - a0);
        const segs = Math.max(minSegs, Math.ceil(span * Math.max(r0, r1) / 3));
        for (let i = 0; i < segs; i++) {
            const b0 = a0 + (a1 - a0) * (i / segs);
            const b1 = a0 + (a1 - a0) * ((i + 1) / segs);
            const c0 = Math.cos(b0), s0 = Math.sin(b0);
            const c1 = Math.cos(b1), s1 = Math.sin(b1);
            const i0x = cx + c0 * r0, i0y = cy + s0 * r0;
            const o0x = cx + c0 * r1, o0y = cy + s0 * r1;
            const i1x = cx + c1 * r0, i1y = cy + s1 * r0;
            const o1x = cx + c1 * r1, o1y = cy + s1 * r1;
            this.vert(i0x, i0y, cIn);
            this.vert(o0x, o0y, cOut);
            this.vert(o1x, o1y, cOut);
            this.vert(i0x, i0y, cIn);
            this.vert(o1x, o1y, cOut);
            this.vert(i1x, i1y, cIn);
        }
    }
    /** full stroked circle (uniform color) */
    strokeRing(cx, cy, r, w, c) {
        const hw = w / 2;
        const segs = circleSegs(r);
        this.ringArc(cx, cy, Math.max(0.1, r - hw), r + hw, 0, TWO_PI, c, c, segs);
    }
    /** dashed ring: alternating on/off arcs of arc-length on, off */
    dashedRing(cx, cy, r, w, c, on, off) {
        const circ = TWO_PI * r;
        if (!(circ > 0))
            return;
        const hw = w / 2;
        let s = 0;
        while (s < circ - 1e-6) {
            const e = Math.min(s + on, circ);
            this.ringArc(cx, cy, Math.max(0.1, r - hw), r + hw, s / r, e / r, c, c, Math.max(2, Math.ceil((e - s) / 3)));
            s = e + off;
        }
    }
    /** butt-capped segment stroke; round adds half-disc caps facing the segment direction */
    strokeSeg(x0, y0, x1, y1, w, c, round) {
        const dx = x1 - x0;
        const dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (!(len > 1e-9)) {
            if (round)
                this.circle(x0, y0, w / 2, c);
            return;
        }
        const hw = w / 2;
        const px = (-dy / len) * hw;
        const py = (dx / len) * hw;
        this.quad(x0 + px, y0 + py, x1 + px, y1 + py, x1 - px, y1 - py, x0 - px, y0 - py, c);
        if (round) {
            this.halfCap(x0, y0, -dx / len, -dy / len, hw, c);
            this.halfCap(x1, y1, dx / len, dy / len, hw, c);
        }
    }
    /** half disc at (x, y) facing direction (ux, uy) — round line cap without overlapping the quad */
    halfCap(x, y, ux, uy, r, c) {
        const segs = Math.max(6, Math.ceil(r * 1.6) + 4);
        const base = Math.atan2(uy, ux) - Math.PI / 2;
        for (let i = 0; i < segs; i++) {
            const a0 = base + Math.PI * (i / segs);
            const a1 = base + Math.PI * ((i + 1) / segs);
            this.tri(x, y, x + Math.cos(a0) * r, y + Math.sin(a0) * r, x + Math.cos(a1) * r, y + Math.sin(a1) * r, c);
        }
    }
    /** convex polygon fan (flat color) */
    fan(cx, cy, pts, c) {
        const n = pts.length >> 1;
        for (let i = 0; i < n; i++) {
            const j = (i + 1) % n;
            this.tri(cx, cy, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], c);
        }
    }
}

// ------------------------------------------------------------------ shapes
function roundedRectPoints(x0, y0, x1, y1, r, segs = 8) {
    r = Math.max(0, Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2));
    if (r <= 0.01)
        return new Float64Array([x0, y0, x1, y0, x1, y1, x0, y1]);
    const pts = [];
    const corners = [
        [x1 - r, y0 + r, -Math.PI / 2, 0],
        [x1 - r, y1 - r, 0, Math.PI / 2],
        [x0 + r, y1 - r, Math.PI / 2, Math.PI],
        [x0 + r, y0 + r, Math.PI, Math.PI * 1.5],
    ];
    for (const [cx, cy, a0, a1] of corners) {
        for (let i = 0; i <= segs; i++) {
            const a = a0 + (a1 - a0) * (i / segs);
            pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        }
    }
    return Float64Array.from(pts);
}
function roundedRectCenter(x0, y0, x1, y1) {
    return [(x0 + x1) / 2, (y0 + y1) / 2];
}

// ------------------------------------------------------------------ triangulation
function pointInTri(px, py, ax, ay, bx, by, cx, cy) {
    const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
    const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
    const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
    // strictly inside: same strict sign for all three (points on an edge do not block)
    return (d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0);
}
/** ear-clip a simple loop of node indices → flat [i0,i1,i2, ...] */
function triangulateLoop(loop, nx, ny) {
    const pts = [];
    const n = loop.length;
    for (let i = 0; i < n; i++) {
        const id = loop[i];
        const x = nx[id];
        const y = ny[id];
        if (pts.length >= 2) {
            const px = pts[pts.length - 2];
            const py = pts[pts.length - 1];
            if (Math.abs(px - x) < 1e-9 && Math.abs(py - y) < 1e-9)
                continue;
        }
        pts.push(x, y, id);
    }
    if (pts.length >= 6) {
        const x0 = pts[0], y0 = pts[1];
        const xe = pts[pts.length - 3], ye = pts[pts.length - 2];
        if (Math.abs(x0 - xe) < 1e-9 && Math.abs(y0 - ye) < 1e-9)
            pts.length -= 3;
    }
    const m = pts.length / 3;
    if (m < 3)
        return [];
    let area = 0;
    for (let i = 0; i < m; i++) {
        const j = (i + 1) % m;
        area += pts[i * 3] * pts[j * 3 + 1] - pts[j * 3] * pts[i * 3 + 1];
    }
    const idx = [];
    if (area < 0) {
        for (let i = m - 1; i >= 0; i--)
            idx.push(i);
    }
    else {
        for (let i = 0; i < m; i++)
            idx.push(i);
    }
    const out = [];
    let guard = 0;
    while (idx.length > 3 && guard++ < 4096) {
        let clipped = false;
        for (let k = 0; k < idx.length; k++) {
            const i0 = idx[(k + idx.length - 1) % idx.length];
            const i1 = idx[k];
            const i2 = idx[(k + 1) % idx.length];
            const ax = pts[i0 * 3], ay = pts[i0 * 3 + 1];
            const bx = pts[i1 * 3], by = pts[i1 * 3 + 1];
            const cx = pts[i2 * 3], cy = pts[i2 * 3 + 1];
            const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
            if (cross <= 1e-12)
                continue;
            let ear = true;
            for (let t = 0; t < idx.length; t++) {
                const j = idx[t];
                if (j === i0 || j === i1 || j === i2)
                    continue;
                if (pointInTri(pts[j * 3], pts[j * 3 + 1], ax, ay, bx, by, cx, cy)) {
                    ear = false;
                    break;
                }
            }
            if (!ear)
                continue;
            out.push(pts[i0 * 3 + 2], pts[i1 * 3 + 2], pts[i2 * 3 + 2]);
            idx.splice(k, 1);
            clipped = true;
            break;
        }
        if (!clipped) {
            // no clean ear (float noise): clip the convex vertex containing fewest others
            let bestK = -1;
            let bestC = Infinity;
            for (let k = 0; k < idx.length; k++) {
                const i0 = idx[(k + idx.length - 1) % idx.length];
                const i1 = idx[k];
                const i2 = idx[(k + 1) % idx.length];
                const ax = pts[i0 * 3], ay = pts[i0 * 3 + 1];
                const bx = pts[i1 * 3], by = pts[i1 * 3 + 1];
                const cx = pts[i2 * 3], cy = pts[i2 * 3 + 1];
                const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
                if (cross <= 1e-12)
                    continue;
                let contained = 0;
                for (let t = 0; t < idx.length; t++) {
                    const j = idx[t];
                    if (j === i0 || j === i1 || j === i2)
                        continue;
                    if (pointInTri(pts[j * 3], pts[j * 3 + 1], ax, ay, bx, by, cx, cy))
                        contained++;
                }
                if (contained < bestC) {
                    bestC = contained;
                    bestK = k;
                }
            }
            if (bestK >= 0) {
                const i0 = idx[(bestK + idx.length - 1) % idx.length];
                const i1 = idx[bestK];
                const i2 = idx[(bestK + 1) % idx.length];
                out.push(pts[i0 * 3 + 2], pts[i1 * 3 + 2], pts[i2 * 3 + 2]);
                idx.splice(bestK, 1);
                continue;
            }
            for (let k = 1; k + 1 < idx.length; k++)
                out.push(pts[idx[0] * 3 + 2], pts[idx[k] * 3 + 2], pts[idx[k + 1] * 3 + 2]);
            return Int32Array.from(out);
        }
    }
    if (idx.length === 3)
        out.push(pts[idx[0] * 3 + 2], pts[idx[1] * 3 + 2], pts[idx[2] * 3 + 2]);
    return Int32Array.from(out);
}
function triangulateGroups(groups, nx, ny) {
    const map = new Map();
    for (const g of groups)
        map.set(g, triangulateAll(g.loops, nx, ny));
    return map;
}
function triangulateAll(loops, nx, ny) {
    const out = [];
    for (const loop of loops) {
        const tris = triangulateLoop(loop, nx, ny);
        for (let i = 0; i < tris.length; i++)
            out.push(tris[i]);
    }
    return Int32Array.from(out);
}

// ------------------------------------------------------------------ WGSL
const WGSL_COLOR = /* wgsl */ `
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
`;

const WGSL_GRADIENT = /* wgsl */ `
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
`;

const WGSL_TEXTURE = /* wgsl */ `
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
`;

// ------------------------------------------------------------------ renderer
const COLOR_LAYOUT = {
    arrayStride: 12,
    attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x2" },
        { shaderLocation: 1, offset: 8, format: "unorm8x4" },
    ],
};
const TEX_LAYOUT = {
    arrayStride: 20,
    attributes: [
        { shaderLocation: 0, offset: 0, format: "float32x2" },
        { shaderLocation: 1, offset: 8, format: "float32x2" },
        { shaderLocation: 2, offset: 16, format: "unorm8x4" },
    ],
};
const SRC_OVER = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
    alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
};

export function createWebGPURenderer(canvas) {
    return new WebGPURenderer(canvas);
}

class WebGPURenderer {
    constructor(canvas) {
        this.canvas = canvas;
        this.state = "pending";
        this.destroyed = false;
        this.loggedError = false;
        this.color = new Mesh(12);
        this.tex = new Mesh(20);
        this.cmds = [];
        this.u = new Float32Array(16);
        this.faceGroups = null;
        this.faceTris = new Map();
        this._tMap = null;
        this._tVer = -1;
        this._tView = "";
        this._tEro = null;
        this.cw = 0;
        this.ch = 0;
        this.ready = this._init();
    }
    async _init() {
        try {
            if (typeof navigator === "undefined" || !navigator.gpu)
                return this._fail("navigator.gpu missing");
            const adapter = await navigator.gpu.requestAdapter();
            if (!adapter)
                return this._fail("no adapter");
            const device = await adapter.requestDevice();
            const format = navigator.gpu.getPreferredCanvasFormat();
            const ctx = this.canvas.getContext("webgpu");
            if (!ctx)
                return this._fail("no webgpu context");
            if (this.destroyed)
                return false;
            ctx.configure({ device, format, alphaMode: "opaque" });
            const bglShared = device.createBindGroupLayout({
                entries: [{
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                        buffer: { type: "uniform" },
                    }],
            });
            const bglTex = device.createBindGroupLayout({
                entries: [
                    {
                        binding: 0,
                        visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT,
                        buffer: { type: "uniform" },
                    },
                    { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "float" } },
                    { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "filtering" } },
                ],
            });
            const modColor = device.createShaderModule({ code: WGSL_COLOR });
            const modGrad = device.createShaderModule({ code: WGSL_GRADIENT });
            const modTex = device.createShaderModule({ code: WGSL_TEXTURE });
            const depthStencil = {
                format: "depth24plus-stencil8",
                depthWriteEnabled: false,
                depthCompare: "always",
            };
            const msaa = { count: 4, alphaToCoverageEnabled: false };
            const mkColorTarget = (blend, writeMask) => ({ format, ...(blend ? { blend } : {}), writeMask });
            const mkPipe = (module, entryVS, entryFS, buffers, target, stencil) => device.createRenderPipeline({
                layout: device.createPipelineLayout({ bindGroupLayouts: [bglShared] }),
                vertex: { module, entryPoint: entryVS, buffers },
                fragment: { module, entryPoint: entryFS, targets: [target] },
                primitive: { topology: "triangle-list", cullMode: "none" },
                depthStencil: stencil
                    ? {
                        ...depthStencil,
                        stencilFront: stencil,
                        stencilBack: stencil,
                        stencilReadMask: 0xff,
                        stencilWriteMask: 0xff,
                    }
                    : depthStencil,
                multisample: msaa,
            });
            const keepFace = {
                compare: "always",
                failOp: "keep",
                depthFailOp: "keep",
                passOp: "keep",
            };
            const invertFace = {
                compare: "always",
                failOp: "invert",
                depthFailOp: "invert",
                passOp: "invert",
            };
            const testFace = {
                compare: "not-equal",
                failOp: "keep",
                depthFailOp: "keep",
                passOp: "keep",
            };
            this.pipes = {
                bg: mkPipe(modGrad, "vsg", "fsg", [COLOR_LAYOUT], mkColorTarget(SRC_OVER), keepFace),
                color: mkPipe(modColor, "vsc", "fsc", [COLOR_LAYOUT], mkColorTarget(SRC_OVER), keepFace),
                inv: mkPipe(modColor, "vsc", "fsc", [COLOR_LAYOUT], mkColorTarget(null, GPUColorWrite.NONE), invertFace),
                col: mkPipe(modColor, "vsc", "fsc", [COLOR_LAYOUT], mkColorTarget(SRC_OVER), testFace),
                tex: device.createRenderPipeline({
                    layout: device.createPipelineLayout({ bindGroupLayouts: [bglTex] }),
                    vertex: { module: modTex, entryPoint: "vtc", buffers: [TEX_LAYOUT] },
                    fragment: { module: modTex, entryPoint: "ftc", targets: [mkColorTarget(SRC_OVER)] },
                    primitive: { topology: "triangle-list", cullMode: "none" },
                    depthStencil: {
                        ...depthStencil,
                        stencilFront: keepFace,
                        stencilBack: keepFace,
                        stencilReadMask: 0xff,
                        stencilWriteMask: 0xff,
                    },
                    multisample: msaa,
                }),
            };
            this.ubuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
            this.bgShared = device.createBindGroup({
                layout: bglShared,
                entries: [{ binding: 0, resource: { buffer: this.ubuf } }],
            });
            this.sampler = device.createSampler({
                magFilter: "linear",
                minFilter: "linear",
                addressModeU: "clamp-to-edge",
                addressModeV: "clamp-to-edge",
            });
            if (this.destroyed)
                return false;
            this.bglTex = bglTex;
            this.device = device;
            this.ctx = ctx;
            this.format = format;
            this.state = "ready";
            return true;
        }
        catch (err) {
            return this._fail(String((err && err.message) || err));
        }
    }
    _fail(msg) {
        if (!this.destroyed)
            console.error("[webgpu] init failed:", msg);
        this.state = "failed";
        return false;
    }
    destroy() {
        this.destroyed = true;
        this.state = "failed";
        if (this.msaaTex) {
            this.msaaTex.destroy();
            this.msaaTex = null;
        }
        if (this.depthTex) {
            this.depthTex.destroy();
            this.depthTex = null;
        }
    }
    _resize(cw, ch) {
        this.cw = cw;
        this.ch = ch;
        const device = this.device;
        if (this.msaaTex)
            this.msaaTex.destroy();
        if (this.depthTex)
            this.depthTex.destroy();
        this.msaaTex = device.createTexture({
            size: [cw, ch],
            sampleCount: 4,
            format: this.format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
        this.depthTex = device.createTexture({
            size: [cw, ch],
            sampleCount: 4,
            format: "depth24plus-stencil8",
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
        });
        this.msaaView = this.msaaTex.createView();
        this.depthView = this.depthTex.createView();
        try {
            this.ctx.configure({ device, format: this.format, alphaMode: "opaque" });
        }
        catch (err) {
            console.error("[webgpu] reconfigure failed:", err);
        }
    }
    _ensureGpuMesh(mesh) {
        if (!mesh.gpuBuf || mesh.gpuBuf.size < mesh.bytes) {
            if (mesh.gpuBuf)
                mesh.gpuBuf.destroy();
            const size = Math.max(1 << 16, Math.ceil(mesh.bytes / (1 << 16)) * (1 << 16));
            mesh.gpuBuf = this.device.createBuffer({
                size,
                usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
            });
        }
        if (mesh.bytes > 0)
            this.device.queue.writeBuffer(mesh.gpuBuf, 0, mesh.u8, 0, mesh.bytes);
    }
    _ensureTerrainTexture(source, w, h) {
        const device = this.device;
        if (!this.terrainTex || this.terrainTex.width !== w || this.terrainTex.height !== h) {
            if (this.terrainTex)
                this.terrainTex.destroy();
            this.terrainTex = device.createTexture({
                size: [w, h],
                format: "rgba8unorm",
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
            this._tMap = null;
        }
        device.queue.copyExternalImageToTexture({ source }, { texture: this.terrainTex }, { width: w, height: h });
    }
    render(sim, view, opts) {
        if (this.state !== "ready" || this.destroyed)
            return;
        try {
            this._frame(sim, view, opts);
        }
        catch (err) {
            if (!this.loggedError) {
                this.loggedError = true;
                console.error("[webgpu] frame failed:", err);
            }
        }
    }
    _frame(sim, view, opts) {
        const cw = this.canvas.width;
        const ch = this.canvas.height;
        if (!(cw > 0 && ch > 0) || !(view.scale > 0))
            return;
        if (this.destroyed)
            return;
        if (cw !== this.cw || ch !== this.ch || !this.msaaTex)
            this._resize(cw, ch);
        this.color.reset();
        this.tex.reset();
        this.cmds.length = 0;
        this._build(sim, view, opts, cw, ch);
        if (this.cmds.length === 0)
            return;
        const device = this.device;
        device.queue.writeBuffer(this.ubuf, 0, this.u);
        this._ensureGpuMesh(this.color);
        this._ensureGpuMesh(this.tex);
        const encoder = device.createCommandEncoder();
        const pass = encoder.beginRenderPass({
            colorAttachments: [{
                    view: this.msaaView,
                    resolveTarget: this.ctx.getCurrentTexture().createView(),
                    clearValue: { r: 5 / 255, g: 7 / 255, b: 11 / 255, a: 1 },
                    loadOp: "clear",
                    storeOp: "discard",
                }],
            depthStencilAttachment: {
                view: this.depthView,
                depthLoadOp: "clear",
                depthStoreOp: "discard",
                stencilLoadOp: "clear",
                stencilStoreOp: "discard",
            },
        });
        let cur = null;
        for (const c of this.cmds) {
            if (c.p !== cur) {
                pass.setPipeline(this.pipes[c.p]);
                pass.setBindGroup(0, c.p === "tex" ? this.bgTex : this.bgShared);
                cur = c.p;
            }
            pass.setVertexBuffer(0, c.p === "tex" ? this.tex.gpuBuf : this.color.gpuBuf);
            pass.draw(c.n, 1, c.s, 0);
        }
        pass.end();
        device.queue.submit([encoder.finish()]);
    }
    _push(p, s, n) {
        if (n > 0)
            this.cmds.push({ p, s, n });
    }
    /**
     * Composite everything emitted into the color mesh since `start` as ONE operation:
     * invert stencil over that geometry, shade its bbox once where stencil != 0, invert back.
     * This matches canvas2d, where a single fill()/stroke() over many subpaths blends the
     * union exactly once (no double-compositing where shapes overlap).
     */
    _unionDraw(start, c) {
        const color = this.color;
        const n = color.n;
        if (n - start < 3)
            return;
        let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
        for (let i = start; i < n; i++) {
            const x = color.f32[i * 3];
            const y = color.f32[i * 3 + 1];
            if (x < minx) minx = x;
            if (x > maxx) maxx = x;
            if (y < miny) miny = y;
            if (y > maxy) maxy = y;
        }
        // 1px inflation keeps fragments whose centers sit exactly on the bbox edge covered
        minx -= 1;
        miny -= 1;
        maxx += 1;
        maxy += 1;
        const tCount = n - start;
        const qStart = color.n;
        color.quad(minx, miny, maxx, miny, maxx, maxy, minx, maxy, c);
        this._push("inv", start, tCount);
        this._push("col", qStart, color.n - qStart);
        this._push("inv", start, tCount);
    }
    _build(sim, view, opts, cw, ch) {
        const { scale, ox, oy, dpr } = view;
        const { nx, ny, nalive, nwall, npinned, adj, ea, eb, ealive, ewall } = sim;
        const isRiver = isRiverScene(sim.scene);
        const isErosion = isErosionScene(sim.scene);
        const isBanks = sim.scene === "banks";
        const mapView = opts.mapView || (isErosion ? "height" : "total");
        const lite = opts.lite;
        const color = this.color;
        const U = this.u;
        U[0] = dpr * scale;
        U[1] = dpr * ox;
        U[2] = dpr * oy;
        U[3] = cw;
        U[4] = ch;
        U[5] = sim.cx;
        U[6] = sim.cy * 0.8;
        U[7] = Math.max(sim.hx, sim.hy) * 1.1;
        U[8] = BG_INNER[0];
        U[9] = BG_INNER[1];
        U[10] = BG_INNER[2];
        U[11] = BG_INNER[3];
        U[12] = BG_OUTER[0];
        U[13] = BG_OUTER[1];
        U[14] = BG_OUTER[2];
        U[15] = BG_OUTER[3];
        // ---- background: radial gradient inside the rounded vessel (non-river scenes)
        if (!isRiver) {
            const x0 = sim.cx - sim.hx;
            const y0 = sim.cy - sim.hy;
            const x1 = sim.cx + sim.hx;
            const y1 = sim.cy + sim.hy;
            const pts = roundedRectPoints(x0, y0, x1, y1, sim.corner);
            const [mx, my] = roundedRectCenter(x0, y0, x1, y1);
            const start = color.n;
            color.fan(mx, my, pts, [255, 255, 255, 255]);
            this._push("bg", start, color.n - start);
        }
        // ---- terrain (river scenes, clipped to the rounded vessel)
        if (isRiver && sim.map && mapView !== "off") {
            const erosion = isErosion ? sim.erosion : null;
            const texCanvas = ensureTerrainCanvas(sim.map, sim.mapVersion, mapView, erosion, isErosion);
            const x0 = sim.cx - sim.hx;
            const y0 = sim.cy - sim.hy;
            const x1 = sim.cx + sim.hx;
            const y1 = sim.cy + sim.hy;
            const mode = mapView === "delta" && !erosion ? "total" : mapView;
            if (this._tMap !== sim.map || this._tVer !== sim.mapVersion || this._tView !== mode || this._tEro !== erosion || !this.terrainTex) {
                this._ensureTerrainTexture(texCanvas, sim.map.nx, sim.map.ny);
                this._tMap = sim.map;
                this._tVer = sim.mapVersion;
                this._tView = mode;
                this._tEro = erosion;
            }
            const pts = roundedRectPoints(x0, y0, x1, y1, sim.corner);
            const [mx, my] = roundedRectCenter(x0, y0, x1, y1);
            const bw = x1 - x0;
            const bh = y1 - y0;
            const uv = (x, y) => [(x - x0) / bw, (y - y0) / bh];
            const start = this.tex.n;
            const segs = pts.length >> 1;
            const [cu, cv] = uv(mx, my);
            for (let i = 0; i < segs; i++) {
                const j = (i + 1) % segs;
                const [u0, v0] = uv(pts[i * 2], pts[i * 2 + 1]);
                const [u1, v1] = uv(pts[j * 2], pts[j * 2 + 1]);
                this.tex.vertUV(mx, my, cu, cv, [255, 255, 255, 255]);
                this.tex.vertUV(pts[i * 2], pts[i * 2 + 1], u0, v0, [255, 255, 255, 255]);
                this.tex.vertUV(pts[j * 2], pts[j * 2 + 1], u1, v1, [255, 255, 255, 255]);
            }
            this._push("tex", start, this.tex.n - start);
            // dim glaze
            const glaze = mapView === "gradient" || mapView === "delta"
                ? [5, 8, 14, A(0.12)]
                : isErosion
                    ? [5, 8, 14, A(0.2)]
                    : [5, 8, 14, A(0.3)];
            const gStart = color.n;
            color.fan(mx, my, pts, glaze);
            this._push("color", gStart, color.n - gStart);
            // downhill arrows (gradient view, full quality)
            if (mapView === "gradient" && !lite)
                this._arrows(sim, x0, y0, bw, bh);
        }
        // ---- cells: translucent tint / thin-film interference with even-odd fill
        if (opts.fill)
            this._cells(sim, { isRiver, isErosion, mapView, hover: sim.hoverFace });
        // ---- films
        const nE = ea.length;
        // indexed by edge (4 floats per edge); dead/wall slots stay 0 and are skipped below
        const segs = new Array(nE * 4).fill(0);
        for (let e = 0; e < nE; e++) {
            if (!ealive[e] || ewall[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            segs[e * 4] = nx[a];
            segs[e * 4 + 1] = ny[a];
            segs[e * 4 + 2] = nx[b];
            segs[e * 4 + 3] = ny[b];
        }
        const strokeAll = (w, c, round) => {
            const start = color.n;
            for (let e = 0, i = 0; e < nE; e++, i += 4) {
                if (!ealive[e] || ewall[e])
                    continue;
                color.strokeSeg(segs[i], segs[i + 1], segs[i + 2], segs[i + 3], w, c, round);
            }
            this._unionDraw(start, c);
        };
        if (!lite) {
            if (isErosion)
                strokeAll(4.6, [6, 12, 20, A(0.42)], false);
            if (isRiver)
                strokeAll(6, [120, 210, 255, A(0.22)], false);
            else
                strokeAll(5, [140, 200, 255, A(0.1)], false);
        }
        if (isBanks) {
            if (!lite) {
                const start = color.n;
                for (let e = 0, i = 0; e < nE; e++, i += 4) {
                    if (!ealive[e] || ewall[e])
                        continue;
                    if (edgeFill(sim, e) <= 0.6)
                        continue;
                    color.strokeSeg(segs[i], segs[i + 1], segs[i + 2], segs[i + 3], 6.8, [255, 172, 72, A(0.34)], true);
                }
                this._unionDraw(start, [255, 172, 72, A(0.34)]);
            }
            for (let band = 0; band < 4; band++) {
                const lo = BANK_BAND_CUTS[band];
                const hi = BANK_BAND_CUTS[band + 1];
                const start = color.n;
                let i = 0;
                for (let e = 0; e < nE; e++, i += 4) {
                    if (!ealive[e] || ewall[e])
                        continue;
                    const fill = edgeFill(sim, e);
                    if (fill <= lo || fill > hi)
                        continue;
                    color.strokeSeg(segs[i], segs[i + 1], segs[i + 2], segs[i + 3], BANK_BAND_WIDTHS[band], BANK_BAND_STROKES[band], true);
                }
                this._unionDraw(start, BANK_BAND_STROKES[band]);
            }
        }
        else {
            strokeAll(isRiver ? 1.6 : 1.1, isRiver ? [236, 248, 255, A(0.88)] : [222, 238, 255, A(0.58)], false);
        }
        // ---- border
        const wallSegs = [];
        for (let e = 0; e < nE; e++) {
            if (!ealive[e] || !ewall[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            wallSegs.push(nx[a], ny[a], nx[b], ny[b]);
        }
        const strokeWalls = (w, c) => {
            const start = color.n;
            for (let i = 0; i < wallSegs.length; i += 4)
                color.strokeSeg(wallSegs[i], wallSegs[i + 1], wallSegs[i + 2], wallSegs[i + 3], w, c, false);
            this._unionDraw(start, c);
        };
        if (!lite)
            strokeWalls(7, [160, 205, 255, A(0.1)]);
        strokeWalls(1.5, [240, 246, 255, A(0.8)]);
        // ---- dots
        const nN = nx.length;
        if (opts.dots) {
            const wallDot = [240, 246, 255, A(0.75)];
            const freeDot = [244, 250, 255, 255];
            let start = color.n;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || !nwall[i] || adj[i].length >= 3)
                    continue;
                const x = nx[i];
                const y = ny[i];
                if (lite)
                    color.quad(x - 1, y - 1, x + 1, y - 1, x + 1, y + 1, x - 1, y + 1, wallDot);
                else
                    color.circle(x, y, 1.15, wallDot);
            }
            this._push("color", start, color.n - start);
            start = color.n;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || nwall[i] || adj[i].length >= 3)
                    continue;
                const x = nx[i];
                const y = ny[i];
                if (lite)
                    color.quad(x - 1.6, y - 1.6, x + 1.6, y - 1.6, x + 1.6, y + 1.6, x - 1.6, y + 1.6, freeDot);
                else
                    color.circle(x, y, 1.75, freeDot);
            }
            this._push("color", start, color.n - start);
        }
        // ---- junctions
        {
            const start = color.n;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || adj[i].length < 3)
                    continue;
                color.circle(nx[i], ny[i], 5.2, [255, 184, 107, A(0.16)]);
            }
            this._unionDraw(start, [255, 184, 107, A(0.16)]);
            const start2 = color.n;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || adj[i].length < 3)
                    continue;
                color.circle(nx[i], ny[i], 2.6, [255, 184, 107, 255]);
            }
            this._push("color", start2, color.n - start2);
        }
        // ---- fixed crown anchors + pinned nodes
        if (isRiver && !lite) {
            const start = color.n;
            color.circle(sim.riverSpawnX, sim.riverCrownY + 8, Math.max(8, sim.riverSpawnHalfW * 0.55), [255, 184, 107, A(0.1)]);
            this._push("color", start, color.n - start);
        }
        {
            const start = color.n;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || !npinned[i])
                    continue;
                color.strokeRing(nx[i], ny[i], 4.5, 1.2, [255, 184, 107, A(0.9)]);
                color.circle(nx[i], ny[i], 1.5, [255, 184, 107, 255]);
            }
            this._push("color", start, color.n - start);
        }
        // ---- particles
        if (isRiver)
            this._riverParticles(sim, { isErosion, lite });
        else
            this._freeParticles(sim, lite);
        // ---- brush / cursor
        this._brush(sim, opts);
    }
    _arrows(sim, x0, y0, bw, bh) {
        const map = sim.map;
        const nx = map.nx;
        const ny = map.ny;
        const sx = bw / nx;
        const sy = bh / ny;
        const len = Math.min(sx, sy) * 2.1;
        const c = [238, 246, 255, A(0.36)];
        const color = this.color;
        const start = color.n;
        for (let y = GRADIENT_ARROW_STRIDE / 2; y < ny; y += GRADIENT_ARROW_STRIDE) {
            for (let x = GRADIENT_ARROW_STRIDE / 2; x < nx; x += GRADIENT_ARROW_STRIDE) {
                const i = x + y * nx;
                const left = x > 0 ? i - 1 : i;
                const right = x < nx - 1 ? i + 1 : i;
                const up = y > 0 ? i - nx : i;
                const down = y < ny - 1 ? i + nx : i;
                const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
                const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
                const mag = Math.sqrt(gx * gx + gy * gy);
                if (!(mag > 1e-9))
                    continue;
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
        this._unionDraw(start, c);
    }
    _cells(sim, { isRiver, isErosion, mapView, hover }) {
        const { nx, ny } = sim;
        const color = this.color;
        const groups = sim.getFaceLoops();
        if (groups !== this.faceGroups) {
            this.faceGroups = groups;
            this.faceTris = triangulateGroups(groups, nx, ny);
        }
        for (const g of groups) {
            const f = g.face;
            const tris = this.faceTris.get(g);
            if (!tris || tris.length === 0)
                continue;
            let fill = null;
            if (isRiver) {
                const riverCell = sim.friver[f] === 1;
                if (!riverCell && f !== hover)
                    continue;
                if (riverCell) {
                    if (isErosion) {
                        fill = mapView === "delta"
                            ? (f === hover ? [62, 188, 248, A(0.22)] : [38, 162, 232, A(0.14)])
                            : (f === hover ? [56, 178, 240, A(0.36)] : [32, 150, 220, A(0.26)]);
                    }
                    else {
                        fill = f === hover ? [62, 188, 248, A(0.44)] : [38, 162, 232, A(0.34)];
                    }
                }
                else {
                    fill = f === hover ? [255, 255, 255, A(0.03)] : null;
                }
                if (!fill)
                    continue;
            }
            else {
                const hue = 172 + sim.fhue[f] * 158;
                const p = sim.fP[f];
                let a = 0.15 + (p - 1) * 0.7;
                if (a < 0.05)
                    a = 0.05;
                else if (a > 0.5)
                    a = 0.5;
                if (f === hover)
                    a += 0.07;
                fill = hsla(hue, 78, 62, a);
            }
            const tStart = color.n;
            for (let k = 0; k < tris.length; k += 3) {
                const i0 = tris[k];
                const i1 = tris[k + 1];
                const i2 = tris[k + 2];
                color.tri(nx[i0], ny[i0], nx[i1], ny[i1], nx[i2], ny[i2], fill);
            }
            // even-odd fill: invert stencil over loop triangles, shade where nonzero, invert back
            this._unionDraw(tStart, fill);
        }
    }
    _riverParticles(sim, { isErosion, lite }) {
        const parts = sim.particles;
        const nP = parts.length;
        const color = this.color;
        const invMax = 1 / Math.max(1, sim.params.maxSpeed);
        const invSed = 1 / Math.max(1e-6, sim.params.sedimentCapacity * 0.85);
        if (!lite && nP > 0) {
            if (isErosion) {
                for (let warm = 0; warm < 2; warm++) {
                    const c = warm === 0 ? [134, 228, 255, A(0.44)] : [255, 204, 118, A(0.52)];
                    const start = color.n;
                    for (let i = 0; i < nP; i++) {
                        const p = parts[i];
                        const isWarm = (p.sediment || 0) * invSed >= 0.65;
                        if (isWarm !== (warm === 1))
                            continue;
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
                    this._unionDraw(start, c);
                }
            }
            else {
                const c = [148, 232, 255, A(0.45)];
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
                    color.strokeSeg(p.x - tx, p.y - ty, p.x, p.y, 1.5, c, false);
                }
                this._unionDraw(start, c);
            }
            const glow = isErosion ? [96, 208, 255, A(0.14)] : [96, 208, 255, A(0.18)];
            const start = color.n;
            for (let i = 0; i < nP; i++) {
                const p = parts[i];
                color.circle(p.x, p.y, p.radius + 2.4, glow);
            }
            this._unionDraw(start, glow);
        }
        if (isErosion) {
            for (let band = 0; band < 4; band++) {
                const lo = SED_BAND_CUTS[band];
                const hi = SED_BAND_CUTS[band + 1];
                const c = SED_BAND_FILLS[band];
                const start = color.n;
                for (let i = 0; i < nP; i++) {
                    const p = parts[i];
                    const t = (p.sediment || 0) * invSed;
                    if (t <= lo || t > hi)
                        continue;
                    color.circle(p.x, p.y, p.radius, c);
                }
                this._push("color", start, color.n - start);
            }
        }
        else {
            const fills = [col("#7ad6ff"), col("#c6f2ff"), col("#f6fdff")];
            for (let band = 0; band < 3; band++) {
                const lo = band === 0 ? -1 : band === 1 ? 0.35 : 0.7;
                const hi = band === 0 ? 0.35 : band === 1 ? 0.7 : Infinity;
                const c = fills[band];
                const start = color.n;
                for (let i = 0; i < nP; i++) {
                    const p = parts[i];
                    const t = Math.hypot(p.vx, p.vy) * invMax;
                    if (t <= lo || t > hi)
                        continue;
                    color.circle(p.x, p.y, p.radius, c);
                }
                this._push("color", start, color.n - start);
            }
        }
    }
    _freeParticles(sim, lite) {
        const color = this.color;
        for (const particle of sim.particles) {
            const start = color.n;
            if (!lite)
                color.strokeSeg(particle.previousX, particle.previousY, particle.x, particle.y, 1.2, [126, 220, 255, A(0.42)], false);
            color.circle(particle.x, particle.y, particle.radius + 2.2, [110, 210, 255, A(0.18)]);
            color.circle(particle.x, particle.y, particle.radius, sim.params.gravity ? [255, 199, 130, 255] : [195, 242, 255, 255]);
            this._push("color", start, color.n - start);
        }
    }
    _brush(sim, opts) {
        const br = sim.brush;
        const isRiver = isRiverScene(sim.scene);
        const color = this.color;
        const mode = isRiver ? 0 : sim.gasMode;
        const tint = mode > 0 ? [255, 196, 120] : mode < 0 ? [255, 120, 160] : [255, 255, 255];
        if (br.r > 1) {
            const M = sim.params.magnet;
            const band = haloWidth(br.r);
            if (M !== 0) {
                const c = M > 0 ? [255, 205, 140] : [140, 205, 255];
                const inner = [...c, A(0.11 * Math.abs(M))];
                const outer = [...c, 0];
                const start = color.n;
                color.ringArc(br.x, br.y, br.r, br.r + band, 0, TWO_PI, inner, outer, circleSegs(br.r + band));
                this._push("color", start, color.n - start);
            }
            {
                const start = color.n;
                color.circle(br.x, br.y, br.r, [...tint, A(mode !== 0 ? 0.08 : 0.03)]);
                this._push("color", start, color.n - start);
            }
            {
                const start = color.n;
                color.strokeRing(br.x, br.y, br.r, 1.3, [...tint, A(0.85)]);
                this._push("color", start, color.n - start);
            }
            if (mode !== 0) {
                const pulse = (sim.time * 1.6) % 1;
                const rr = mode > 0 ? br.r * (0.25 + 0.75 * pulse) : br.r * (1 - 0.75 * pulse);
                const start = color.n;
                color.strokeRing(br.x, br.y, rr, 1, [...tint, A(0.55 * (1 - pulse))]);
                this._push("color", start, color.n - start);
            }
            {
                const start = color.n;
                color.strokeSeg(br.x - 4, br.y, br.x + 4, br.y, 1, [...tint, A(0.7)], false);
                if (mode >= 0)
                    color.strokeSeg(br.x, br.y - 4, br.x, br.y + 4, 1, [...tint, A(0.7)], false);
                this._push("color", start, color.n - start);
            }
        }
        else if (opts.cursorShown) {
            const start = color.n;
            color.dashedRing(opts.cursorX, opts.cursorY, sim.params.brushRadius, 1, [255, 255, 255, A(0.35)], 3, 5);
            this._push("color", start, color.n - start);
        }
    }
}
