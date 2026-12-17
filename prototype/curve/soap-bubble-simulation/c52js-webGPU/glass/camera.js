// owns: perspective orbit camera, RH view/projection math, rayToGround and pointer/wheel drag controls
// edit for: default three-quarter framing, pitch/zoom clamps, orbit sensitivity, unprojection

const GLASS_CAMERA = {
	FOV: (42 * Math.PI) / 180,
	MIN_PITCH: 0.08,
	MAX_PITCH: 1.48,
	DEFAULT_YAW: 0.42,
	DEFAULT_PITCH: 0.72,
	GALLERY_YAW: 0.28,
	GALLERY_PITCH: 0.30,

	clamp(v, a, b) {
		return v < a ? a : v > b ? b : v;
	},

	create() {
		return {
			tx: 0, ty: 0, tz: 0,
			yaw: GLASS_CAMERA.DEFAULT_YAW,
			pitch: GLASS_CAMERA.DEFAULT_PITCH,
			dist: 1000,
			minDist: 40,
			maxDist: 6000,
			fov: GLASS_CAMERA.FOV,
			near: 1,
			far: 12000,
			defTx: 0, defTy: 0, defTz: 0,
			defYaw: GLASS_CAMERA.DEFAULT_YAW,
			defPitch: GLASS_CAMERA.DEFAULT_PITCH,
			defDist: 1000,
			eye: new Float32Array(3),
			view: new Float32Array(16),
			proj: new Float32Array(16),
			viewProj: new Float32Array(16),
			invViewProj: new Float32Array(16),
			aspect: 1,
			dirty: true,
			rayScratch: { ox: 0, oy: 0, oz: 0, dx: 0, dy: 0, dz: 0 },
		};
	},

	frameBox(cam, cx, cy, targetY, hx, hy) {
		const rad = Math.max(Math.hypot(hx, hy), 60);
		const dist = rad * 1.95;
		cam.defTx = cam.tx = cx;
		cam.defTy = cam.ty = targetY;
		cam.defTz = cam.tz = cy;
		cam.defYaw = cam.yaw = GLASS_CAMERA.DEFAULT_YAW;
		cam.defPitch = cam.pitch = GLASS_CAMERA.DEFAULT_PITCH;
		cam.defDist = cam.dist = dist;
		cam.minDist = Math.max(rad * 0.22, 20);
		cam.maxDist = rad * 6.5;
		cam.near = Math.max(rad * 0.004, 0.5);
		cam.far = rad * 18;
		cam.dirty = true;
	},

	frameGallery(cam, count) {
		const dist = count >= 32 ? 6.8 : count >= 4 ? 5.6 : 4.3;
		cam.defTx = cam.tx = 0;
		cam.defTy = cam.ty = 0;
		cam.defTz = cam.tz = 0;
		cam.defYaw = cam.yaw = GLASS_CAMERA.GALLERY_YAW;
		cam.defPitch = cam.pitch = GLASS_CAMERA.GALLERY_PITCH;
		cam.defDist = cam.dist = dist;
		cam.minDist = 1.8;
		cam.maxDist = 24;
		cam.near = 0.05;
		cam.far = 160;
		cam.dirty = true;
	},

	reset(cam) {
		cam.tx = cam.defTx;
		cam.ty = cam.defTy;
		cam.tz = cam.defTz;
		cam.yaw = cam.defYaw;
		cam.pitch = cam.defPitch;
		cam.dist = cam.defDist;
		cam.dirty = true;
	},

	setOrbit(cam, yaw, pitch, dist) {
		if (yaw !== undefined) cam.yaw = yaw;
		if (pitch !== undefined) cam.pitch = GLASS_CAMERA.clamp(pitch, GLASS_CAMERA.MIN_PITCH, GLASS_CAMERA.MAX_PITCH);
		if (dist !== undefined) cam.dist = GLASS_CAMERA.clamp(dist, cam.minDist, cam.maxDist);
		cam.dirty = true;
	},

	mul4(a, b, out) {
		for (let c = 0; c < 4; c++) {
			const c4 = c * 4;
			const b0 = b[c4];
			const b1 = b[c4 + 1];
			const b2 = b[c4 + 2];
			const b3 = b[c4 + 3];
			out[c4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
			out[c4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
			out[c4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
			out[c4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
		}
	},

	invert4(m, out) {
		const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
		const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
		const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
		const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
		const b00 = a00 * a11 - a01 * a10;
		const b01 = a00 * a12 - a02 * a10;
		const b02 = a00 * a13 - a03 * a10;
		const b03 = a01 * a12 - a02 * a11;
		const b04 = a01 * a13 - a03 * a11;
		const b05 = a02 * a13 - a03 * a12;
		const b06 = a20 * a31 - a21 * a30;
		const b07 = a20 * a32 - a22 * a30;
		const b08 = a20 * a33 - a23 * a30;
		const b09 = a21 * a32 - a22 * a31;
		const b10 = a21 * a33 - a23 * a31;
		const b11 = a22 * a33 - a23 * a32;
		let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
		if (Math.abs(det) < 1e-18) return false;
		det = 1 / det;
		out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
		out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
		out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
		out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
		out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
		out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
		out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
		out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
		out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
		out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
		out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
		out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
		out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
		out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
		out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
		out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
		return true;
	},

	update(cam, aspect) {
		const a = aspect > 0 ? aspect : 1;
		if (!cam.dirty && Math.abs(cam.aspect - a) < 1e-9) return;
		cam.aspect = a;
		cam.pitch = GLASS_CAMERA.clamp(cam.pitch, GLASS_CAMERA.MIN_PITCH, GLASS_CAMERA.MAX_PITCH);
		const cp = Math.cos(cam.pitch);
		const sp = Math.sin(cam.pitch);
		const sy = Math.sin(cam.yaw);
		const cy = Math.cos(cam.yaw);
		const ex = cam.tx + cam.dist * cp * sy;
		const ey = cam.ty + cam.dist * sp;
		const ez = cam.tz + cam.dist * cp * cy;
		cam.eye[0] = ex;
		cam.eye[1] = ey;
		cam.eye[2] = ez;

		let fx = cam.tx - ex;
		let fy = cam.ty - ey;
		let fz = cam.tz - ez;
		const fl = Math.hypot(fx, fy, fz) || 1;
		fx /= fl; fy /= fl; fz /= fl;

		let rx = -fz;
		let rz = fx;
		const rl = Math.hypot(rx, rz) || 1;
		rx /= rl; rz /= rl;

		const ux = -rz * fy;
		const uy = rz * fx - rx * fz;
		const uz = rx * fy;

		const v = cam.view;
		v[0] = rx; v[1] = ux; v[2] = -fx; v[3] = 0;
		v[4] = 0; v[5] = uy; v[6] = -fy; v[7] = 0;
		v[8] = rz; v[9] = uz; v[10] = -fz; v[11] = 0;
		v[12] = -(rx * ex + rz * ez);
		v[13] = -(ux * ex + uy * ey + uz * ez);
		v[14] = fx * ex + fy * ey + fz * ez;
		v[15] = 1;

		// WebGPU right-handed perspective mapping z in [-near, -far] to NDC [0, 1]
		const t = 1 / Math.tan(cam.fov * 0.5);
		const nf = 1 / (cam.near - cam.far);
		const p = cam.proj;
		p[0] = t / a; p[1] = 0; p[2] = 0; p[3] = 0;
		p[4] = 0; p[5] = t; p[6] = 0; p[7] = 0;
		p[8] = 0; p[9] = 0; p[10] = cam.far * nf; p[11] = -1;
		p[12] = 0; p[13] = 0; p[14] = cam.far * cam.near * nf; p[15] = 0;

		GLASS_CAMERA.mul4(p, v, cam.viewProj);
		GLASS_CAMERA.invert4(cam.viewProj, cam.invViewProj);
		cam.dirty = false;
	},

	rayFromPixel(cam, px, py, width, height, out) {
		const w = width > 0 ? width : 1;
		const h = height > 0 ? height : 1;
		GLASS_CAMERA.update(cam, w / h);
		const nx = (px / w) * 2 - 1;
		const ny = 1 - (py / h) * 2;
		const m = cam.invViewProj;
		const x0 = m[0] * nx + m[4] * ny + m[12];
		const y0 = m[1] * nx + m[5] * ny + m[13];
		const z0 = m[2] * nx + m[6] * ny + m[14];
		const w0 = m[3] * nx + m[7] * ny + m[15] || 1;
		const x1 = m[0] * nx + m[4] * ny + m[8] + m[12];
		const y1 = m[1] * nx + m[5] * ny + m[9] + m[13];
		const z1 = m[2] * nx + m[6] * ny + m[10] + m[14];
		const w1 = m[3] * nx + m[7] * ny + m[11] + m[15] || 1;
		let dx = x1 / w1 - x0 / w0;
		let dy = y1 / w1 - y0 / w0;
		let dz = z1 / w1 - z0 / w0;
		const dl = Math.hypot(dx, dy, dz) || 1;
		out.ox = cam.eye[0];
		out.oy = cam.eye[1];
		out.oz = cam.eye[2];
		out.dx = dx / dl;
		out.dy = dy / dl;
		out.dz = dz / dl;
		return out;
	},

	rayToGround(cam, px, py, width, height, planeY, out) {
		const yPlane = planeY || 0;
		const ray = GLASS_CAMERA.rayFromPixel(cam, px, py, width, height, cam.rayScratch);
		if (Math.abs(ray.dy) <= 1e-8) return null;
		const t = (yPlane - ray.oy) / ray.dy;
		if (t < 0 || !Number.isFinite(t)) return null;
		out.x = ray.ox + ray.dx * t;
		out.y = ray.oz + ray.dz * t;
		out.t = t;
		return out;
	},

	attach(cam, canvas, onChange, canOrbit) {
		let dragging = false;
		let activeId = -1;
		let lastX = 0;
		let lastY = 0;

		function onDown(e) {
			if (e.button !== 0 && e.button !== 1) return;
			if (canOrbit && !canOrbit(e)) return;
			dragging = true;
			activeId = e.pointerId;
			lastX = e.clientX;
			lastY = e.clientY;
			if (typeof canvas.setPointerCapture === 'function') canvas.setPointerCapture(e.pointerId);
		}

		function onMove(e) {
			if (!dragging || (activeId !== -1 && e.pointerId !== activeId)) return;
			const dx = e.clientX - lastX;
			const dy = e.clientY - lastY;
			lastX = e.clientX;
			lastY = e.clientY;
			cam.yaw -= dx * 0.0065;
			cam.pitch = GLASS_CAMERA.clamp(cam.pitch + dy * 0.0055, GLASS_CAMERA.MIN_PITCH, GLASS_CAMERA.MAX_PITCH);
			cam.dirty = true;
			if (onChange) onChange();
		}

		function onUp(e) {
			if (!dragging) return;
			if (activeId !== -1 && e && e.pointerId !== undefined && e.pointerId !== activeId) return;
			dragging = false;
			activeId = -1;
		}

		function onWheel(e) {
			if (canOrbit && !canOrbit(e)) return;
			if (typeof e.preventDefault === 'function') e.preventDefault();
			const factor = Math.exp(e.deltaY * 0.0012);
			cam.dist = GLASS_CAMERA.clamp(cam.dist * factor, cam.minDist, cam.maxDist);
			cam.dirty = true;
			if (onChange) onChange();
		}

		canvas.addEventListener('pointerdown', onDown);
		canvas.addEventListener('pointermove', onMove);
		canvas.addEventListener('pointerup', onUp);
		canvas.addEventListener('pointercancel', onUp);
		canvas.addEventListener('wheel', onWheel, { passive: false });

		return function detach() {
			if (typeof canvas.removeEventListener !== 'function') return;
			canvas.removeEventListener('pointerdown', onDown);
			canvas.removeEventListener('pointermove', onMove);
			canvas.removeEventListener('pointerup', onUp);
			canvas.removeEventListener('pointercancel', onUp);
			canvas.removeEventListener('wheel', onWheel);
		};
	},
};

if (typeof window !== 'undefined') window.GLASS_CAMERA = GLASS_CAMERA;
if (typeof module !== 'undefined') module.exports = GLASS_CAMERA;
