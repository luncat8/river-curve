'use strict';

(function () {
	/* WebGPU allows at most 8 storage buffers per shader stage on the guaranteed tier, so
	   the SoA fields are packed into a few interleaved blocks rather than one buffer per
	   field: particles (pos, vel, prev, meta), nodes (pos, acc, flags), edges (a, b, flags)
	   and one grid block per grid (start, cursor, items). */
	var CORE_WGSL = `
struct Params {
	dt : f32, gScale : f32, alpha : f32, bounce : f32,
	maxSpeed : f32, spacingK : f32, spacingRange : f32, band : f32,
	wallPush : f32, impactGain : f32, brushR : f32, brushX : f32,
	brushY : f32, x0 : f32, y0 : f32, boxW : f32,
	boxH : f32, cellSize : f32, invCell : f32, corner : f32,
	cols : u32, rows : u32, cells : u32, nP : u32,
	nN : u32, nE : u32, mapW : u32, mapH : u32,
	spanX : f32, spanY : f32, originX : f32, originY : f32,
	nF : u32, fOffBase : u32, fEdgeBase : u32, nOffBase : u32,
	nEdgeBase : u32, ks : f32, kt : f32, kp : f32,
	creep : f32, aMin : f32, pMax : f32, shrink : f32,
	spawnX : f32, spawnY : f32, spawnHalfW : f32, kb : f32,
	kdyn : f32, kkink : f32, kinkC0 : f32, vMax : f32,
	friction : f32, returnSpeed : f32, maxStep : f32, liveGas : f32,
	isRiver : f32, pad0 : f32, pad1 : f32, pad2 : f32,
}
@group(0) @binding(0) var<uniform> P : Params;
@group(0) @binding(1) var<storage, read_write> pb : array<f32>;
@group(0) @binding(2) var<storage, read_write> pn : array<f32>;
@group(0) @binding(3) var<storage, read_write> pe : array<f32>;
@group(0) @binding(4) var<storage, read> ground : array<f32>;
@group(0) @binding(5) var<storage, read_write> pg : array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> eg : array<atomic<u32>>;
@group(0) @binding(7) var<storage, read_write> pf : array<f32>;
@group(0) @binding(8) var<storage, read> csr : array<u32>;

const PS : u32 = 10u;
const NS : u32 = 12u;
const ES : u32 = 8u;
const FS : u32 = 6u;

fn pPos(i : u32) -> vec2<f32> { return vec2<f32>(pb[i * PS], pb[i * PS + 1u]); }
fn pSetPos(i : u32, v : vec2<f32>) { pb[i * PS] = v.x; pb[i * PS + 1u] = v.y; }
fn pVel(i : u32) -> vec2<f32> { return vec2<f32>(pb[i * PS + 2u], pb[i * PS + 3u]); }
fn pSetVel(i : u32, v : vec2<f32>) { pb[i * PS + 2u] = v.x; pb[i * PS + 3u] = v.y; }
fn pRadius(i : u32) -> f32 { return pb[i * PS + 6u]; }
fn pMobility(i : u32) -> f32 { return pb[i * PS + 7u]; }
fn nPos(i : u32) -> vec2<f32> { return vec2<f32>(pn[i * NS], pn[i * NS + 1u]); }
fn nFlags(i : u32) -> u32 { return u32(pn[i * NS + 4u]); }
fn nVel(i : u32) -> vec2<f32> { return vec2<f32>(pn[i * NS + 5u], pn[i * NS + 6u]); }
fn nSetVel(i : u32, v : vec2<f32>) { pn[i * NS + 5u] = v.x; pn[i * NS + 6u] = v.y; }
fn nSetPos(i : u32, v : vec2<f32>) { pn[i * NS] = v.x; pn[i * NS + 1u] = v.y; }
fn boxC() -> vec2<f32> { return vec2<f32>(P.x0 + P.boxW * 0.5, P.y0 + P.boxH * 0.5); }
fn nSpring(i : u32) -> vec2<f32> { return vec2<f32>(pn[i * NS + 7u], pn[i * NS + 8u]); }
fn nSetSpring(i : u32, v : vec2<f32>) { pn[i * NS + 7u] = v.x; pn[i * NS + 8u] = v.y; }
fn nLap(i : u32) -> vec2<f32> { return vec2<f32>(pn[i * NS + 9u], pn[i * NS + 10u]); }
fn nSetLap(i : u32, v : vec2<f32>) { pn[i * NS + 9u] = v.x; pn[i * NS + 10u] = v.y; }
fn eRest(e : u32) -> f32 { return pe[e * ES + 5u]; }
fn eL(e : u32) -> i32 { return i32(pe[e * ES + 3u]); }
fn eR(e : u32) -> i32 { return i32(pe[e * ES + 4u]); }
fn fGas(f : u32) -> f32 { return pf[f * FS]; }
fn fArea(f : u32) -> f32 { return pf[f * FS + 1u]; }
fn fP(f : u32) -> f32 { return pf[f * FS + 2u]; }
fn fRiver(f : u32) -> f32 { return pf[f * FS + 3u]; }
fn fAlive(f : u32) -> bool { return pf[f * FS + 4u] > 0.5; }
fn nodeDeg(i : u32) -> u32 { return csr[P.nOffBase + i + 1u] - csr[P.nOffBase + i]; }
fn nodeEdge(i : u32, k : u32) -> u32 { return csr[P.nEdgeBase + csr[P.nOffBase + i] + k]; }
fn otherEnd(e : u32, i : u32) -> u32 {
	let a = u32(pe[e * ES]);
	return select(a, u32(pe[e * ES + 1u]), a == i);
}
fn eA(e : u32) -> vec2<f32> { return nPos(u32(pe[e * ES])); }
fn eB(e : u32) -> vec2<f32> { return nPos(u32(pe[e * ES + 1u])); }
fn eFlags(e : u32) -> u32 { return u32(pe[e * ES + 2u]); }
// grid block layout: start[cells] · count[cells] · cursor[cells] · items[slots].
// Runtime-sized arrays cannot be passed to functions, so each kernel indexes its own grid.

fn cellOf(p : vec2<f32>) -> vec2<i32> {
	return vec2<i32>(floor((p - vec2<f32>(P.x0, P.y0)) * P.invCell));
}
fn cellIdx(c : vec2<i32>) -> u32 {
	let cx = clamp(c.x, 0, i32(P.cols) - 1);
	let cy = clamp(c.y, 0, i32(P.rows) - 1);
	return u32(cy) * P.cols + u32(cx);
}
fn inside(c : vec2<i32>) -> bool {
	return c.x >= 0 && c.y >= 0 && c.x < i32(P.cols) && c.y < i32(P.rows);
}
fn cellSample(cx : f32, cy : f32) -> f32 {
	let x = clamp(cx, 0.0, f32(P.mapW - 1u));
	let y = clamp(cy, 0.0, f32(P.mapH - 1u));
	let x0 = u32(floor(x));
	let y0 = u32(floor(y));
	let x1 = min(x0 + 1u, P.mapW - 1u);
	let y1 = min(y0 + 1u, P.mapH - 1u);
	let fx = x - f32(x0);
	let fy = y - f32(y0);
	let a = ground[x0 + y0 * P.mapW];
	let b = ground[x1 + y0 * P.mapW];
	let c = ground[x0 + y1 * P.mapW];
	let d = ground[x1 + y1 * P.mapW];
	return mix(mix(a, b, fx), mix(c, d, fx), fy);
}
fn groundGrad(p : vec2<f32>) -> vec2<f32> {
	let mx = ((p.x - P.originX) / P.spanX) * f32(P.mapW - 1u);
	let my = ((p.y - P.originY) / P.spanY) * f32(P.mapH - 1u);
	let sx = clamp(mx, 0.5, f32(P.mapW) - 1.5);
	let sy = clamp(my, 0.5, f32(P.mapH) - 1.5);
	let gx = cellSample(sx + 0.5, sy) - cellSample(sx - 0.5, sy);
	let gy = cellSample(sx, sy + 0.5) - cellSample(sx, sy - 0.5);
	return vec2<f32>(gx, gy);
}
// signed distance to the rounded box plus the outward normal, matching SIM.Sim.proj
fn boxProj(p : vec2<f32>) -> vec3<f32> {
	let q = p - vec2<f32>(P.x0 + P.boxW * 0.5, P.y0 + P.boxH * 0.5);
	let r = P.corner;
	let ix = P.boxW * 0.5 - r;
	let iy = P.boxH * 0.5 - r;
	let kx = clamp(q.x, -ix, ix);
	let ky = clamp(q.y, -iy, iy);
	let d = q - vec2<f32>(kx, ky);
	let dl = length(d);
	if (dl > 1e-9) {
		return vec3<f32>(dl - r, d.x / dl, d.y / dl);
	}
	let ax = ix - abs(q.x);
	let ay = iy - abs(q.y);
	if (ax < ay) {
		return vec3<f32>(-(ax + r), select(-1.0, 1.0, q.x >= 0.0), 0.0);
	}
	return vec3<f32>(-(ay + r), 0.0, select(-1.0, 1.0, q.y >= 0.0));
}
fn inGrid(c : vec2<i32>) -> bool {
	return inside(c);
}
fn edgeCellRange(a : vec2<f32>, b : vec2<f32>) -> vec4<i32> {
	let lo = max(cellOf(min(a, b) - vec2<f32>(4.0, 4.0)), vec2<i32>(0, 0));
	let hi = min(cellOf(max(a, b) + vec2<f32>(4.0, 4.0)), vec2<i32>(i32(P.cols) - 1, i32(P.rows) - 1));
	return vec4<i32>(lo.x, lo.y, hi.x, hi.y);
}

@compute @workgroup_size(64)
fn pCount(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nP) { return; }
	let c = cellOf(pPos(i));
	if (!inGrid(c)) { return; }
	atomicAdd(&pg[P.cells + cellIdx(c)], 1u);
}

@compute @workgroup_size(64)
fn eCount(@builtin(global_invocation_id) gid : vec3<u32>) {
	let e = gid.x;
	if (e >= P.nE) { return; }
	if ((eFlags(e) & 3u) != 1u) { return; }
	let r = edgeCellRange(eA(e), eB(e));
	if (r.x > r.z || r.y > r.w) { return; }
	for (var y = r.y; y <= r.w; y = y + 1) {
		for (var x = r.x; x <= r.z; x = x + 1) {
			atomicAdd(&eg[P.cells + cellIdx(vec2<i32>(x, y))], 1u);
		}
	}
}

// one invocation walks the grid once: exact prefix sums with no workgroup memory, so a
// 4096-cell grid never approaches the 16 KiB workgroup-storage floor
@compute @workgroup_size(1)
fn gridScan(@builtin(global_invocation_id) gid : vec3<u32>) {
	if (gid.x != 0u) { return; }
	var running = 0u;
	for (var i = 0u; i < P.cells; i = i + 1u) {
		let n = atomicLoad(&pg[P.cells + i]);
		atomicStore(&pg[i], running);
		atomicStore(&pg[2u * P.cells + i], running);
		running = running + n;
	}
	running = 0u;
	for (var j = 0u; j < P.cells; j = j + 1u) {
		let m = atomicLoad(&eg[P.cells + j]);
		atomicStore(&eg[j], running);
		atomicStore(&eg[2u * P.cells + j], running);
		running = running + m;
	}
}

@compute @workgroup_size(64)
fn pScatter(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nP) { return; }
	let c = cellOf(pPos(i));
	if (!inGrid(c)) { return; }
	let cell = cellIdx(c);
	let slot = atomicAdd(&pg[2u * P.cells + cell], 1u);
	atomicStore(&pg[3u * P.cells + slot], i);
}

@compute @workgroup_size(64)
fn eScatter(@builtin(global_invocation_id) gid : vec3<u32>) {
	let e = gid.x;
	if (e >= P.nE) { return; }
	if ((eFlags(e) & 3u) != 1u) { return; }
	let r = edgeCellRange(eA(e), eB(e));
	if (r.x > r.z || r.y > r.w) { return; }
	for (var y = r.y; y <= r.w; y = y + 1) {
		for (var x = r.x; x <= r.z; x = x + 1) {
			let cell = cellIdx(vec2<i32>(x, y));
			let slot = atomicAdd(&eg[2u * P.cells + cell], 1u);
			atomicStore(&eg[3u * P.cells + slot], e);
		}
	}
}

@compute @workgroup_size(64)
fn pAdvance(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nP) { return; }
	let radius = pRadius(i);
	let pos = pPos(i);
	pb[i * PS + 4u] = pos.x;
	pb[i * PS + 5u] = pos.y;
	var vel = pVel(i);
	let aim = -groundGrad(pos) * P.gScale;
	vel = vel + (aim - vel) * P.alpha;
	let sp2 = dot(vel, vel);
	if (sp2 > P.maxSpeed * P.maxSpeed) { vel = vel * (P.maxSpeed / sqrt(sp2)); }
	var p = pos + vel * P.dt;
	if (P.brushR > 0.5) {
		let d = p - vec2<f32>(P.brushX, P.brushY);
		let minD = P.brushR + radius + 0.5;
		let dl = length(d);
		if (dl < minD && dl > 1e-4) {
			let n = d / dl;
			p = vec2<f32>(P.brushX, P.brushY) + n * minD;
			let vn = dot(vel, n);
			if (vn < 0.0) { vel = vel - (1.0 + P.bounce) * vn * n; }
		}
	}
	if (p.x < P.x0 + radius + 0.5) {
		p.x = P.x0 + radius + 0.5;
		if (vel.x < 0.0) { vel.x = -vel.x * P.bounce; }
	} else if (p.x > P.x0 + P.boxW - radius - 0.5) {
		p.x = P.x0 + P.boxW - radius - 0.5;
		if (vel.x > 0.0) { vel.x = -vel.x * P.bounce; }
	}
	if (p.y < P.y0 + radius + 0.5) {
		p.y = P.y0 + radius + 0.5;
		if (vel.y < 0.0) { vel.y = -vel.y * P.bounce; }
	}
	if (p.y > P.y0 + P.boxH - P.corner) {
		let q = boxProj(p);
		if (q.x > -(radius + 1.5)) {
			let n = vec2<f32>(q.y, q.z);
			p = p - n * (q.x + radius + 1.5);
			let vn = dot(vel, n);
			if (vn > 0.0) { vel = vel - (1.0 + P.bounce) * vn * n; }
		}
	}
	pSetPos(i, p);
	pSetVel(i, vel);
}

// soft pairwise spacing; one gather per particle reproduces the CPU i<j loop exactly,
// because each pair contributes equal magnitude with opposite signs to its two ends
@compute @workgroup_size(64)
fn pSpacing(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nP) { return; }
	if (!(P.spacingK > 0.0) || P.nP < 2u) { return; }
	let pi = pPos(i);
	let c = cellOf(pi);
	if (!inGrid(c)) { return; }
	let range = P.spacingRange;
	let range2 = range * range;
	var acc = vec2<f32>(0.0, 0.0);
	for (var cy = c.y - 1; cy <= c.y + 1; cy = cy + 1) {
		for (var cx = c.x - 1; cx <= c.x + 1; cx = cx + 1) {
			let cc = vec2<i32>(cx, cy);
			if (!inGrid(cc)) { continue; }
			let cell = cellIdx(cc);
			let start = atomicLoad(&pg[cell]);
			let end = start + atomicLoad(&pg[P.cells + cell]);
			for (var s = start; s < end; s = s + 1u) {
				let j = atomicLoad(&pg[3u * P.cells + s]);
				if (j == i) { continue; }
				let d = pPos(j) - pi;
				let d2 = dot(d, d);
				if (d2 >= range2 || d2 < 1e-9) { continue; }
				let dl = sqrt(d2);
				acc = acc - d * (P.spacingK * (1.0 - dl / range) / dl);
			}
		}
	}
	pSetVel(i, pVel(i) + acc);
}

// nearest non-wall film edge within (radius + 0.2), pushed out along the side the particle
// came from; dispatched three times so each pass sees the previous correction
@compute @workgroup_size(64)
fn pFilm(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nP) { return; }
	let radius = pRadius(i) + 0.2;
	let pos = pPos(i);
	let prev = vec2<f32>(pb[i * PS + 4u], pb[i * PS + 5u]);
	let c = cellOf(pos);
	if (!inGrid(c)) { return; }
	var best = -1;
	var bestPt = vec2<f32>(0.0, 0.0);
	var bestD2 = radius * radius;
	for (var cy = c.y - 1; cy <= c.y + 1; cy = cy + 1) {
		for (var cx = c.x - 1; cx <= c.x + 1; cx = cx + 1) {
			let cc = vec2<i32>(cx, cy);
			if (!inGrid(cc)) { continue; }
			let cell = cellIdx(cc);
			let start = atomicLoad(&eg[cell]);
			let end = start + atomicLoad(&eg[P.cells + cell]);
			for (var s = start; s < end; s = s + 1u) {
				let e = atomicLoad(&eg[3u * P.cells + s]);
				let a = eA(e);
				let d = eB(e) - a;
				let len2 = dot(d, d);
				if (len2 < 1e-9) { continue; }
				let t = clamp(dot(pos - a, d) / len2, 0.0, 1.0);
				let q = a + d * t;
				let o = pos - q;
				let d2 = dot(o, o);
				if (d2 < bestD2) {
					bestD2 = d2;
					best = i32(e);
					bestPt = q;
				}
			}
		}
	}
	if (best < 0) { return; }
	let e = u32(best);
	let a = eA(e);
	let d = eB(e) - a;
	let len = length(d);
	if (len < 1e-9) { return; }
	var side = 0.0;
	let cross = d.x * (prev.y - a.y) - d.y * (prev.x - a.x);
	if (abs(cross) > 1e-6) {
		side = select(-1.0, 1.0, cross > 0.0);
	} else {
		let vel = pVel(i);
		side = select(-1.0, 1.0, vel.x * (-d.y / len) + vel.y * (d.x / len) <= 0.0);
	}
	let normal = vec2<f32>(-d.y / len * side, d.x / len * side);
	var p = pos;
	var vel = pVel(i);
	let separation = dot(pos - bestPt, normal);
	if (separation < radius) {
		p = p + normal * (radius - separation + 0.05);
	}
	let normalSpeed = dot(vel, normal);
	if (normalSpeed < 0.0) {
		vel = vel - (1.86 * normalSpeed) * normal;
	}
	pSetPos(i, p);
	pSetVel(i, vel);
}

// applyRiverParticleForces as a per-node gather over the particle grid
@compute @workgroup_size(64)
fn nPush(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	let f = nFlags(i);
	if ((f & 1u) == 0u || (f & 2u) != 0u || (f & 4u) != 0u || !(P.wallPush > 0.0) || P.nP == 0u) {
		pn[i * NS + 2u] = 0.0;
		pn[i * NS + 3u] = 0.0;
		return;
	}
	let np = nPos(i);
	let c = cellOf(np);
	if (!inGrid(c)) {
		pn[i * NS + 2u] = 0.0;
		pn[i * NS + 3u] = 0.0;
		return;
	}
	let invBand = 1.0 / P.band;
	var acc = vec2<f32>(0.0, 0.0);
	for (var cy = c.y - 1; cy <= c.y + 1; cy = cy + 1) {
		for (var cx = c.x - 1; cx <= c.x + 1; cx = cx + 1) {
			let cc = vec2<i32>(cx, cy);
			if (!inGrid(cc)) { continue; }
			let cell = cellIdx(cc);
			let start = atomicLoad(&pg[cell]);
			let end = start + atomicLoad(&pg[P.cells + cell]);
			for (var s = start; s < end; s = s + 1u) {
				let q = atomicLoad(&pg[3u * P.cells + s]);
				let pr = pRadius(q);
				let reach = pr + P.band;
				var d = np - pPos(q);
				if (abs(d.x) >= reach || abs(d.y) >= reach) { continue; }
				let d2 = dot(d, d);
				if (d2 >= reach * reach) { continue; }
				var dl = sqrt(d2);
				if (dl < 1e-6) {
					d = vec2<f32>(0.0, 1.0);
					dl = 1.0;
				}
				let dir = d / dl;
				let w = select(1.0, 1.0 - (dl - pr) * invBand, dl > pr);
				let w2 = w * w;
				let approach = dot(dir, pVel(q));
				let push = P.wallPush + max(approach, 0.0) * P.impactGain;
				acc = acc + dir * (push * w2 * pMobility(q));
			}
		}
	}
	pn[i * NS + 2u] = acc.x;
	pn[i * NS + 3u] = acc.y;
}

`;

	if (typeof module !== 'undefined' && module.exports) module.exports = CORE_WGSL;
	if (typeof window !== 'undefined') window.PARTICLE_STAGE_WGSL_CORE = CORE_WGSL;
})();
