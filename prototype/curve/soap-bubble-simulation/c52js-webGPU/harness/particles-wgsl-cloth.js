'use strict';

// owns: the cloth, gas and integrate kernels appended to the particle stage WGSL.
// edit for: pressure, springs, creep, shrink, bending, integrate or separation math.

(function () {
	var TAIL_WGSL = `
// ---- P3b: gas pressure, plastic creep, springs, river shrink, degree-2 bending ----
// All of these are per-target gathers over the CSRs, so no float atomics are needed;
// face area is a gather over the face's edges instead of a scatter from both sides.

@compute @workgroup_size(64)
fn fPressure(@builtin(global_invocation_id) gid : vec3<u32>) {
	let f = gid.x;
	// scenes without live gas never recompute pressure on the CPU, so the kernel stays out
	if (f >= P.nF || !(P.liveGas > 0.5)) { return; }
	let start = csr[P.fOffBase + f];
	let end = csr[P.fOffBase + f + 1u];
	var area = 0.0;
	for (var k = start; k < end; k = k + 1u) {
		let e = csr[P.fEdgeBase + k];
		if ((eFlags(e) & 1u) == 0u) { continue; }
		let a = eA(e);
		let b = eB(e);
		let c = 0.5 * (a.x * b.y - b.x * a.y);
		area = select(area - c, area + c, eL(e) == i32(f));
	}
	pf[f * FS + 1u] = area;
	// a dead face keeps its last pressure, exactly like the CPU pass: the edge loop reads
	// fP for any face slot >= 0, dead or not, so zeroing it here would fake a large delta
	if (fAlive(f)) {
		var p = fGas(f) / max(area, P.aMin);
		pf[f * FS + 2u] = min(p, P.pMax);
	}
}

@compute @workgroup_size(64)
fn eCreep(@builtin(global_invocation_id) gid : vec3<u32>) {
	let e = gid.x;
	if (e >= P.nE) { return; }
	if ((eFlags(e) & 3u) != 1u) { return; }
	let len = length(eB(e) - eA(e));
	if (len < 1e-9) { return; }
	let rest = eRest(e);
	pe[e * ES + 5u] = rest + (len - rest) * P.creep;
}

@compute @workgroup_size(64)
fn kSprings(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	if ((nFlags(i) & 1u) == 0u) {
		nSetVel(i, vec2<f32>(0.0, 0.0));
		nSetSpring(i, vec2<f32>(0.0, 0.0));
		return;
	}
	var vel = vec2<f32>(0.0, 0.0);
	var spring = vec2<f32>(0.0, 0.0);
	let deg = nodeDeg(i);
	for (var k = 0u; k < deg; k = k + 1u) {
		let e = nodeEdge(i, k);
		if ((eFlags(e) & 3u) != 1u) { continue; }
		let d = eB(e) - eA(e);
		let len = length(d);
		if (len < 1e-9) { continue; }
		let L = eL(e);
		let R = eR(e);
		if (L != R && P.liveGas > 0.5) {
			let pl = select(1.0, fP(u32(L)), L >= 0);
			let pr = select(1.0, fP(u32(R)), R >= 0);
			vel = vel + 0.5 * P.kp * (pl - pr) * vec2<f32>(d.y, -d.x);
		}
		let s = (P.ks * max(len - eRest(e), 0.0) + P.kt) / len;
		let fvec = s * d;
		spring = spring + select(-fvec, fvec, u32(pe[e * ES]) == i);
	}
	nSetVel(i, vel);
	nSetSpring(i, spring);
}

@compute @workgroup_size(64)
fn kShrink(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	if ((nFlags(i) & 7u) != 1u || !(P.shrink > 0.0) || !(P.isRiver > 0.5)) { return; }
	var acc = vec2<f32>(0.0, 0.0);
	let deg = nodeDeg(i);
	for (var k = 0u; k < deg; k = k + 1u) {
		let e = nodeEdge(i, k);
		if ((eFlags(e) & 3u) != 1u) { continue; }
		let L = eL(e);
		let R = eR(e);
		let rl = L >= 0 && fRiver(u32(L)) > 0.5;
		let rr = R >= 0 && fRiver(u32(R)) > 0.5;
		if (rl == rr) { continue; }
		let d = eB(e) - eA(e);
		let s = select(-1.0, 1.0, rl);
		acc = acc + vec2<f32>(-d.y * s, d.x * s);
	}
	let m = length(acc);
	if (!(m > 1e-6)) { return; }
	let np = nPos(i);
	let dx = np.x - P.spawnX;
	let dy = np.y - P.spawnY;
	let d2 = dx * dx + dy * dy;
	let protectR = max(18.0, P.spawnHalfW * 1.15);
	let taper = select(1.0, sqrt(d2) / protectR, d2 < protectR * protectR);
	nSetVel(i, nVel(i) + acc * ((P.shrink * taper) / m));
}

@compute @workgroup_size(64)
fn kLap(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	let f = nFlags(i);
	if ((f & 1u) == 0u || (f & 2u) != 0u || nodeDeg(i) != 2u) {
		nSetLap(i, vec2<f32>(0.0, 0.0));
		return;
	}
	let a = otherEnd(nodeEdge(i, 0u), i);
	let c = otherEnd(nodeEdge(i, 1u), i);
	nSetLap(i, 0.5 * (nPos(a) + nPos(c)) - nPos(i));
}

// bending, dynamic smoothing and the anti-kink term are one node-local sequence in the
// CPU pass, including the speed test that reads the partly updated velocity
@compute @workgroup_size(64)
fn kBend(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	let f = nFlags(i);
	if ((f & 1u) == 0u || (f & 2u) != 0u || nodeDeg(i) != 2u) { return; }
	let a = otherEnd(nodeEdge(i, 0u), i);
	let c = otherEnd(nodeEdge(i, 1u), i);
	let lap = nLap(i);
	let vel0 = nVel(i);
	// the gas-driven speed test reads the velocity *before* the bending term, like the CPU pass
	let sp2 = dot(vel0, vel0);
	var vel = vel0 + P.kb * (lap - 0.5 * (nLap(a) + nLap(c)));
	let pa = nPos(a);
	let pc = nPos(c);
	let tx = pc.x - pa.x;
	let ty = pc.y - pa.y;
	let t2 = tx * tx + ty * ty;
	if (t2 > 1e-9) {
		if (sp2 > 4.0) {
			let sp = min(sqrt(sp2), P.vMax);
			vel = vel + min((P.kdyn * sp * 2.0) / sqrt(t2), 90.0) * lap;
		}
		let sharp = (4.0 * dot(lap, lap)) / t2 - P.kinkC0;
		if (sharp > 0.0) {
			vel = vel + P.kkink * min(sharp, 1.0) * lap;
		}
	}
	nSetVel(i, vel);
}

// ---- P3b-2: integrate and separate, the tail of the CPU substep ----
// proj() is a pure rounded-rectangle distance: closest point on the border plus its
// outward normal, negative inside, exactly like the CPU helper it mirrors.

struct Proj {
	d : f32,
	p : vec2<f32>,
	n : vec2<f32>,
};

fn projOf(x : f32, y : f32) -> Proj {
	let c = boxC();
	let hx = P.boxW * 0.5;
	let hy = P.boxH * 0.5;
	let r = P.corner;
	let qx = x - c.x;
	let qy = y - c.y;
	let ix = hx - r;
	let iy = hy - r;
	let kx = clamp(qx, -ix, ix);
	let ky = clamp(qy, -iy, iy);
	let dx = qx - kx;
	let dy = qy - ky;
	let d = sqrt(dx * dx + dy * dy);
	var out : Proj;
	if (d > 1e-9) {
		let u = vec2<f32>(dx / d, dy / d);
		out.n = u;
		out.p = vec2<f32>(c.x + kx + u.x * r, c.y + ky + u.y * r);
		out.d = d - r;
		return out;
	}
	let ax = ix - abs(qx);
	let ay = iy - abs(qy);
	if (ax < ay) {
		let s = select(1.0, -1.0, qx < 0.0);
		out.n = vec2<f32>(s, 0.0);
		out.p = vec2<f32>(c.x + s * hx, y);
		out.d = -(ax + r);
		return out;
	}
	let s = select(1.0, -1.0, qy < 0.0);
	out.n = vec2<f32>(0.0, s);
	out.p = vec2<f32>(x, c.y + s * hy);
	out.d = -(ay + r);
	return out;
}

@compute @workgroup_size(64)
fn kIntegrate(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	let f = nFlags(i);
	if ((f & 1u) == 0u || (f & 4u) != 0u) { return; }
	let wall = (f & 2u) != 0u;
	if (wall && nodeDeg(i) < 3u) { return; }
	var e = nSpring(i);
	let em = length(e);
	if (em > P.returnSpeed) { e = e * (P.returnSpeed / em); }
	var v = nVel(i) + e;
	let m = length(v);
	if (m <= P.friction) {
		v = vec2<f32>(0.0, 0.0);
	} else {
		v = v * select((m - P.friction) / m, P.vMax / m, m - P.friction > P.vMax);
	}
	var d = (v + vec2<f32>(pn[i * NS + 2u], pn[i * NS + 3u])) * P.dt;
	let d2 = dot(d, d);
	if (d2 > P.maxStep * P.maxStep) { d = d * (P.maxStep / sqrt(d2)); }
	let np = nPos(i);
	if (!wall) {
		nSetPos(i, np + d);
		return;
	}
	let at = projOf(np.x, np.y);
	let t = vec2<f32>(-at.n.y, at.n.x);
	let s = dot(d, t);
	nSetPos(i, projOf(np.x + s * t.x, np.y + s * t.y).p);
}

@compute @workgroup_size(64)
fn kSeparate(@builtin(global_invocation_id) gid : vec3<u32>) {
	let i = gid.x;
	if (i >= P.nN) { return; }
	let f = nFlags(i);
	if ((f & 1u) == 0u || (f & 6u) != 0u) { return; }
	var pos = nPos(i);
	if (P.brushR > 0.5) {
		let bd = pos - vec2<f32>(P.brushX, P.brushY);
		let b2 = dot(bd, bd);
		if (b2 < P.brushR * P.brushR) {
			let b = sqrt(b2);
			pos = select(vec2<f32>(P.brushX + P.brushR, P.brushY), vec2<f32>(P.brushX, P.brushY) + bd * (P.brushR / b), b > 1e-6);
		}
	}
	for (var q = 0u; q < P.nP; q = q + 1u) {
		let pp = pPos(q);
		let minD = pRadius(q) + 0.2;
		let rel = pos - pp;
		let d2 = dot(rel, rel);
		if (d2 >= minD * minD) { continue; }
		let d = sqrt(d2);
		pos = select(vec2<f32>(pp.x, pp.y - minD), pp + rel * (minD / d), d > 1e-6);
	}
	let c = boxC();
	let inner = vec2<f32>(P.boxW * 0.5 - P.corner, P.boxH * 0.5 - P.corner);
	let q = pos - c;
	if (abs(q.x) > inner.x || abs(q.y) > inner.y) {
		let pr = projOf(pos.x, pos.y);
		if (pr.d > -0.5) { pos = pr.p - pr.n * 0.5; }
	}
	nSetPos(i, pos);
}
`;

	var core = typeof module !== 'undefined' && module.exports
		? require('./particles-wgsl.js')
		: (typeof window !== 'undefined' ? window.PARTICLE_STAGE_WGSL_CORE : '');
	var STAGE_WGSL = core + TAIL_WGSL;
	if (typeof module !== 'undefined' && module.exports) module.exports = STAGE_WGSL;
	if (typeof window !== 'undefined') window.PARTICLE_STAGE_WGSL = STAGE_WGSL;
})();
