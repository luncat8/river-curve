// owns: interleaved CPU vertex buffers, color conversion, rounded-rect outline and ear-clipping triangulation
// edit for: stroke/circle tessellation, vertex layout, loop triangulation

const MESH = {
	TWO_PI: Math.PI * 2,
	CORNER_ANGLES: [
		-Math.PI / 2, 0,
		0, Math.PI / 2,
		Math.PI / 2, Math.PI,
		Math.PI, Math.PI * 1.5,
	],

	circleSegs(r) {
		const n = Math.ceil(r * 2.2) + 6;
		return n < 10 ? 10 : n > 72 ? 72 : n;
	},

	hueChannel(p, q, t) {
		if (t < 0) t += 1;
		if (t > 1) t -= 1;
		if (t < 1 / 6) return p + (q - p) * 6 * t;
		if (t < 1 / 2) return q;
		if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
		return p;
	},

	hsla(h, s, l, a, out) {
		h = (((h % 360) + 360) % 360) / 360;
		s *= 0.01;
		l *= 0.01;
		const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
		const p = 2 * l - q;
		out[0] = Math.round(MESH.hueChannel(p, q, h + 1 / 3) * 255);
		out[1] = Math.round(MESH.hueChannel(p, q, h) * 255);
		out[2] = Math.round(MESH.hueChannel(p, q, h - 1 / 3) * 255);
		out[3] = Math.round(a * 255);
		return out;
	},

	// writes [x0, y0, ...] into out (needs at least (segs + 1) * 8 floats) and returns vertex count
	roundedRect(x0, y0, x1, y1, r, segs, out) {
		r = Math.max(0, Math.min(r, (x1 - x0) * 0.5, (y1 - y0) * 0.5));
		if (r <= 0.01) {
			out[0] = x0; out[1] = y0;
			out[2] = x1; out[3] = y0;
			out[4] = x1; out[5] = y1;
			out[6] = x0; out[7] = y1;
			return 4;
		}
		const cxs0 = x1 - r;
		const cxs1 = x0 + r;
		const cys0 = y0 + r;
		const cys1 = y1 - r;
		const ang = MESH.CORNER_ANGLES;
		let k = 0;
		for (let c = 0; c < 4; c++) {
			const cx = c < 2 ? cxs0 : cxs1;
			const cy = c === 0 || c === 3 ? cys0 : cys1;
			const a0 = ang[c * 2];
			const span = ang[c * 2 + 1] - a0;
			for (let i = 0; i <= segs; i++) {
				const a = a0 + span * (i / segs);
				out[k++] = cx + Math.cos(a) * r;
				out[k++] = cy + Math.sin(a) * r;
			}
		}
		return k >> 1;
	},

	// strictly inside: points on an edge do not block an ear
	pointInTri(px, py, ax, ay, bx, by, cx, cy) {
		const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
		const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
		const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
		return (d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0);
	},

	createTriScratch() {
		return { pts: [], idx: [], out: [] };
	},

	countContained(pts, idx, i0, i1, i2, ax, ay, bx, by, cx, cy, stopAt) {
		let count = 0;
		for (let t = 0; t < idx.length; t++) {
			const j = idx[t];
			if (j === i0 || j === i1 || j === i2) continue;
			if (MESH.pointInTri(pts[j * 3], pts[j * 3 + 1], ax, ay, bx, by, cx, cy)) {
				count++;
				if (count >= stopAt) return count;
			}
		}
		return count;
	},

	// ear-clip a simple loop of node indices into out as flat [i0, i1, i2, ...]
	triangulateLoop(loop, nx, ny, scratch) {
		const pts = scratch.pts;
		const idx = scratch.idx;
		const out = scratch.out;
		pts.length = 0;
		for (let i = 0; i < loop.length; i++) {
			const id = loop[i];
			const x = nx[id];
			const y = ny[id];
			const len = pts.length;
			if (len >= 3 && Math.abs(pts[len - 3] - x) < 1e-9 && Math.abs(pts[len - 2] - y) < 1e-9) continue;
			pts.push(x, y, id);
		}
		if (pts.length >= 6) {
			const last = pts.length - 3;
			if (Math.abs(pts[0] - pts[last]) < 1e-9 && Math.abs(pts[1] - pts[last + 1]) < 1e-9) pts.length = last;
		}
		const m = pts.length / 3;
		if (m < 3) return;
		let area = 0;
		for (let i = 0; i < m; i++) {
			const j = (i + 1) % m;
			area += pts[i * 3] * pts[j * 3 + 1] - pts[j * 3] * pts[i * 3 + 1];
		}
		idx.length = 0;
		if (area < 0) {
			for (let i = m - 1; i >= 0; i--) idx.push(i);
		} else {
			for (let i = 0; i < m; i++) idx.push(i);
		}
		let guard = 0;
		while (idx.length > 3 && guard++ < 4096) {
			const len = idx.length;
			let bestK = -1;
			let bestC = Infinity;
			for (let k = 0; k < len; k++) {
				const i0 = idx[(k + len - 1) % len];
				const i1 = idx[k];
				const i2 = idx[(k + 1) % len];
				const ax = pts[i0 * 3];
				const ay = pts[i0 * 3 + 1];
				const bx = pts[i1 * 3];
				const by = pts[i1 * 3 + 1];
				const cx = pts[i2 * 3];
				const cy = pts[i2 * 3 + 1];
				if ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax) <= 1e-12) continue;
				const contained = MESH.countContained(pts, idx, i0, i1, i2, ax, ay, bx, by, cx, cy, bestC);
				if (contained < bestC) {
					bestC = contained;
					bestK = k;
					if (contained === 0) break;
				}
			}
			if (bestK < 0) {
				const root = pts[idx[0] * 3 + 2];
				for (let k = 1; k + 1 < len; k++) out.push(root, pts[idx[k] * 3 + 2], pts[idx[k + 1] * 3 + 2]);
				return;
			}
			const i0 = idx[(bestK + len - 1) % len];
			const i1 = idx[bestK];
			const i2 = idx[(bestK + 1) % len];
			out.push(pts[i0 * 3 + 2], pts[i1 * 3 + 2], pts[i2 * 3 + 2]);
			idx.splice(bestK, 1);
		}
		if (idx.length === 3) out.push(pts[idx[0] * 3 + 2], pts[idx[1] * 3 + 2], pts[idx[2] * 3 + 2]);
	},

	triangulateGroups(groups, nx, ny, target, scratch) {
		target.length = groups.length;
		const out = scratch.out;
		for (let g = 0; g < groups.length; g++) {
			out.length = 0;
			const loops = groups[g].loops;
			for (let l = 0; l < loops.length; l++) MESH.triangulateLoop(loops[l], nx, ny, scratch);
			target[g] = Int32Array.from(out);
		}
		return target;
	},

	// stride 12 = pos f32x2 + color unorm8x4; stride 20 = pos f32x2 + uv f32x2 + color unorm8x4
	Buffer: class MeshBuffer {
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

		need(verts) {
			const want = (this.n + verts) * this.stride;
			if (want <= this.buf.byteLength) return;
			let cap = Math.max(this.buf.byteLength, 1 << 16);
			while (cap < want) cap *= 2;
			const next = new ArrayBuffer(cap);
			new Uint8Array(next).set(new Uint8Array(this.buf, 0, this.n * this.stride));
			this.buf = next;
			this.f32 = new Float32Array(next);
			this.u8 = new Uint8Array(next);
		}

		vert(x, y, c) {
			this.need(1);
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
			this.need(1);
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
			const segs = MESH.circleSegs(r);
			const step = MESH.TWO_PI / segs;
			let px = cx + r;
			let py = cy;
			for (let i = 1; i <= segs; i++) {
				const a = i * step;
				const qx = cx + Math.cos(a) * r;
				const qy = cy + Math.sin(a) * r;
				this.tri(cx, cy, px, py, qx, qy, c);
				px = qx;
				py = qy;
			}
		}

		ringArc(cx, cy, r0, r1, a0, a1, cIn, cOut, minSegs) {
			const span = Math.abs(a1 - a0);
			const segs = Math.max(minSegs || 2, Math.ceil((span * Math.max(r0, r1)) / 3));
			const step = (a1 - a0) / segs;
			for (let i = 0; i < segs; i++) {
				const b0 = a0 + i * step;
				const b1 = b0 + step;
				const cos0 = Math.cos(b0);
				const sin0 = Math.sin(b0);
				const cos1 = Math.cos(b1);
				const sin1 = Math.sin(b1);
				const i0x = cx + cos0 * r0;
				const i0y = cy + sin0 * r0;
				const o0x = cx + cos0 * r1;
				const o0y = cy + sin0 * r1;
				const o1x = cx + cos1 * r1;
				const o1y = cy + sin1 * r1;
				this.vert(i0x, i0y, cIn);
				this.vert(o0x, o0y, cOut);
				this.vert(o1x, o1y, cOut);
				this.vert(i0x, i0y, cIn);
				this.vert(o1x, o1y, cOut);
				this.vert(cx + cos1 * r0, cy + sin1 * r0, cIn);
			}
		}

		strokeRing(cx, cy, r, w, c) {
			const hw = w * 0.5;
			this.ringArc(cx, cy, Math.max(0.1, r - hw), r + hw, 0, MESH.TWO_PI, c, c, MESH.circleSegs(r));
		}

		dashedRing(cx, cy, r, w, c, on, off) {
			const circ = MESH.TWO_PI * r;
			if (!(circ > 0)) return;
			const hw = w * 0.5;
			const invR = 1 / r;
			let s = 0;
			while (s < circ - 1e-6) {
				const e = Math.min(s + on, circ);
				this.ringArc(cx, cy, Math.max(0.1, r - hw), r + hw, s * invR, e * invR, c, c, Math.max(2, Math.ceil((e - s) / 3)));
				s = e + off;
			}
		}

		strokeSeg(x0, y0, x1, y1, w, c, round) {
			const dx = x1 - x0;
			const dy = y1 - y0;
			const len = Math.hypot(dx, dy);
			if (!(len > 1e-9)) {
				if (round) this.circle(x0, y0, w * 0.5, c);
				return;
			}
			const inv = 1 / len;
			const hw = w * 0.5;
			const px = -dy * inv * hw;
			const py = dx * inv * hw;
			this.quad(x0 + px, y0 + py, x1 + px, y1 + py, x1 - px, y1 - py, x0 - px, y0 - py, c);
			if (round) {
				this.halfCap(x0, y0, -dx * inv, -dy * inv, hw, c);
				this.halfCap(x1, y1, dx * inv, dy * inv, hw, c);
			}
		}

		halfCap(x, y, ux, uy, r, c) {
			const segs = Math.max(6, Math.ceil(r * 1.6) + 4);
			const base = Math.atan2(uy, ux) - Math.PI * 0.5;
			const step = Math.PI / segs;
			let px = x + Math.cos(base) * r;
			let py = y + Math.sin(base) * r;
			for (let i = 1; i <= segs; i++) {
				const a = base + i * step;
				const qx = x + Math.cos(a) * r;
				const qy = y + Math.sin(a) * r;
				this.tri(x, y, px, py, qx, qy, c);
				px = qx;
				py = qy;
			}
		}

		fan(cx, cy, pts, count, c) {
			for (let i = 0; i < count; i++) {
				const j = (i + 1) % count;
				this.tri(cx, cy, pts[i * 2], pts[i * 2 + 1], pts[j * 2], pts[j * 2 + 1], c);
			}
		}

		fanUV(cx, cy, pts, count, x0, y0, invW, invH, c) {
			const cu = (cx - x0) * invW;
			const cv = (cy - y0) * invH;
			for (let i = 0; i < count; i++) {
				const j = (i + 1) % count;
				const ax = pts[i * 2];
				const ay = pts[i * 2 + 1];
				const bx = pts[j * 2];
				const by = pts[j * 2 + 1];
				this.vertUV(cx, cy, cu, cv, c);
				this.vertUV(ax, ay, (ax - x0) * invW, (ay - y0) * invH, c);
				this.vertUV(bx, by, (bx - x0) * invW, (by - y0) * invH, c);
			}
		}
	},

	createBuffer(stride) {
		return new MESH.Buffer(stride);
	},
};

if (typeof module !== 'undefined') module.exports = MESH;
