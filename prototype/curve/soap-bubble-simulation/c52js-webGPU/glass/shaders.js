// owns: shared WGSL lighting/material library and render shaders for sky, terrain, mercury water, ribbons, live glass and gallery
// edit for: uniform struct layout, sky gradient, Fresnel/Beer-Lambert/thin-film/dispersion math, terrain ramps

const GLASS_SHADERS = {
	UNIFORM_FLOATS: 80,
	UNIFORM_BYTES: 320,

	// every uniform member is mat4x4<f32> or vec4<f32> so std140/WGSL alignment stays strictly 16-byte aligned
	COMMON: `
struct GlassU {
	viewProj : mat4x4<f32>,
	invViewProj : mat4x4<f32>,
	camPos : vec4<f32>,
	viewport : vec4<f32>,
	sunDir : vec4<f32>,
	glassA : vec4<f32>,
	glassB : vec4<f32>,
	waterA : vec4<f32>,
	terrainA : vec4<f32>,
	terrainB : vec4<f32>,
	sceneA : vec4<f32>,
	galleryA : vec4<f32>,
	passA : vec4<f32>,
	padA : vec4<f32>,
}

fn safeNorm(v : vec3<f32>) -> vec3<f32> {
	return v * inverseSqrt(max(dot(v, v), 1e-12));
}

fn fresnelSchlick(cosTheta : f32, f0 : f32) -> f32 {
	let c = clamp(1.0 - clamp(cosTheta, 0.0, 1.0), 0.0, 1.0);
	let c2 = c * c;
	return f0 + (1.0 - f0) * (c2 * c2 * c);
}

fn dielectricF0(ior : f32) -> f32 {
	let r = (ior - 1.0) / max(ior + 1.0, 1e-4);
	return r * r;
}

fn sunLobe(V : vec3<f32>, N : vec3<f32>, L : vec3<f32>, exponent : f32, intensity : f32) -> f32 {
	let H = safeNorm(V + L);
	let ndh = max(dot(N, H), 0.0);
	return pow(max(ndh, 1e-6), exponent) * intensity * select(0.0, 1.0, dot(N, L) > 0.0);
}

fn hemiAmbient(N : vec3<f32>) -> vec3<f32> {
	let t = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
	return mix(vec3<f32>(0.09, 0.11, 0.15), vec3<f32>(0.36, 0.44, 0.56), t);
}

fn evalSky(rd : vec3<f32>, sun : vec3<f32>, sunInt : f32, neutral : f32) -> vec3<f32> {
	let d = safeNorm(rd);
	let up = clamp(d.y, -1.0, 1.0);
	var col : vec3<f32>;
	if (neutral > 0.5) {
		let g = select(0.18 + 0.10 * clamp(1.0 + up, 0.0, 1.0), mix(0.46, 0.88, pow(max(up, 1e-6), 0.65)), up >= 0.0);
		col = vec3<f32>(g, g, g);
		let sDot = max(dot(d, sun), 0.0);
		let disc = smoothstep(0.996, 0.9992, sDot) * 2.2 * sunInt;
		let halo = pow(max(sDot, 1e-6), 36.0) * 0.35 * sunInt;
		return col + vec3<f32>(disc + halo);
	}
	let horizon = vec3<f32>(0.24, 0.32, 0.44);
	let zenith = vec3<f32>(0.04, 0.08, 0.16);
	let nadir = vec3<f32>(0.03, 0.04, 0.07);
	if (up >= 0.0) {
		col = mix(horizon, zenith, pow(max(up, 1e-6), 0.55));
	} else {
		col = mix(horizon * 0.65, nadir, pow(max(-up, 1e-6), 0.5));
	}
	let band = exp(-clamp(abs(up - 0.12) * 14.0, 0.0, 20.0)) * 0.14;
	col += vec3<f32>(0.72, 0.84, 1.0) * band;
	let sDot = max(dot(d, sun), 0.0);
	let halo = pow(max(sDot, 1e-6), 28.0) * 0.42 * sunInt;
	let disc = smoothstep(0.9965, 0.9992, sDot) * 2.8 * sunInt;
	col += vec3<f32>(1.0, 0.94, 0.84) * (halo + disc);
	return col;
}

fn thinFilmPalette(opd : f32, phase : f32) -> vec3<f32> {
	let tau = 6.28318530718;
	return 0.5 + 0.5 * cos(tau * (opd * vec3<f32>(1.0, 0.82, 0.66) + phase));
}

fn glassSigma(hue : f32, neutral : f32) -> vec3<f32> {
	if (neutral > 0.5) {
		return vec3<f32>(1.0, 1.0, 1.0);
	}
	let tau = 6.28318530718;
	let tint = 0.5 + 0.5 * cos(tau * (hue * 0.35 + vec3<f32>(0.0, 0.33, 0.67)));
	return vec3<f32>(0.42, 0.18, 0.10) + tint * 0.14;
}

fn fullTriPos(vid : u32) -> vec2<f32> {
	let x = f32((vid << 1u) & 2u) * 2.0 - 1.0;
	let y = f32(vid & 2u) * 2.0 - 1.0;
	return vec2<f32>(x, y);
}

fn rayDirFromNdc(invVP : mat4x4<f32>, ndc : vec2<f32>) -> vec3<f32> {
	let p0 = invVP * vec4<f32>(ndc, 0.0, 1.0);
	let p1 = invVP * vec4<f32>(ndc, 1.0, 1.0);
	let w0 = select(1.0, p0.w, abs(p0.w) > 1e-8);
	let w1 = select(1.0, p1.w, abs(p1.w) > 1e-8);
	return safeNorm(p1.xyz / w1 - p0.xyz / w0);
}

fn safeRefract(I : vec3<f32>, N : vec3<f32>, eta : f32) -> vec4<f32> {
	let cosi = clamp(-dot(I, N), 0.0, 1.0);
	let k = 1.0 - eta * eta * max(1.0 - cosi * cosi, 0.0);
	if (k < 0.0) {
		return vec4<f32>(safeNorm(reflect(I, N)), 0.0);
	}
	return vec4<f32>(safeNorm(eta * I + (eta * cosi - sqrt(k)) * N), 1.0);
}

fn clampFinite(c : vec3<f32>) -> vec3<f32> {
	return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}
`,

	sky() {
		return GLASS_SHADERS.COMMON + `
@group(0) @binding(0) var<uniform> u : GlassU;

struct SkyVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) ndc : vec2<f32>,
}

@vertex fn vs_sky(@builtin(vertex_index) vid : u32) -> SkyVO {
	var o : SkyVO;
	let p = fullTriPos(vid);
	o.pos = vec4<f32>(p, 0.99999, 1.0);
	o.ndc = p;
	return o;
}

@fragment fn fs_sky(i : SkyVO) -> @location(0) vec4<f32> {
	let rd = rayDirFromNdc(u.invViewProj, i.ndc);
	let sun = safeNorm(u.sunDir.xyz);
	let col = evalSky(rd, sun, u.sunDir.w, u.glassB.w);
	return vec4<f32>(clampFinite(col), 1.0);
}
`;
	},

	terrain() {
		return GLASS_SHADERS.COMMON + `
@group(0) @binding(0) var<uniform> u : GlassU;
@group(0) @binding(1) var<storage, read> hValues : array<f32>;
@group(0) @binding(2) var<storage, read> h0Values : array<f32>;

struct TerrVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) world : vec3<f32>,
	@location(1) normal : vec3<f32>,
	@location(2) uv : vec2<f32>,
}

fn hAt(c : vec2<i32>) -> f32 {
	let m = vec2<i32>(i32(u.terrainA.y) - 1, i32(u.terrainA.z) - 1);
	let q = clamp(c, vec2<i32>(0), m);
	return hValues[u32(q.x + q.y * i32(u.terrainA.y))];
}

fn groundAt(c : vec2<i32>) -> f32 {
	let last = max(u.terrainA.z - 1.0, 1.0);
	return hAt(c) + u.terrainA.w * (1.0 - 2.0 * f32(c.y) / last);
}

fn terrainRamp(t : f32) -> vec3<f32> {
	let v = clamp(t, 0.0, 1.0);
	var col = mix(vec3<f32>(16.0, 26.0, 36.0), vec3<f32>(26.0, 52.0, 62.0), clamp(v / 0.10, 0.0, 1.0));
	col = mix(col, vec3<f32>(46.0, 84.0, 68.0), clamp((v - 0.10) / 0.15, 0.0, 1.0));
	col = mix(col, vec3<f32>(104.0, 118.0, 76.0), clamp((v - 0.25) / 0.20, 0.0, 1.0));
	col = mix(col, vec3<f32>(154.0, 146.0, 112.0), clamp((v - 0.45) / 0.20, 0.0, 1.0));
	col = mix(col, vec3<f32>(196.0, 186.0, 170.0), clamp((v - 0.65) / 0.17, 0.0, 1.0));
	col = mix(col, vec3<f32>(246.0, 248.0, 250.0), clamp((v - 0.82) / 0.18, 0.0, 1.0));
	return col;
}

fn slopeRamp(t : f32) -> vec3<f32> {
	let v = clamp(t, 0.0, 1.0);
	var col = mix(vec3<f32>(14.0, 24.0, 34.0), vec3<f32>(30.0, 74.0, 96.0), clamp(v / 0.30, 0.0, 1.0));
	col = mix(col, vec3<f32>(66.0, 128.0, 104.0), clamp((v - 0.30) / 0.25, 0.0, 1.0));
	col = mix(col, vec3<f32>(150.0, 160.0, 96.0), clamp((v - 0.55) / 0.23, 0.0, 1.0));
	col = mix(col, vec3<f32>(236.0, 214.0, 128.0), clamp((v - 0.78) / 0.22, 0.0, 1.0));
	return col;
}

fn deltaRamp(t : f32) -> vec3<f32> {
	let v = clamp(t, 0.0, 1.0);
	var col = mix(vec3<f32>(22.0, 122.0, 186.0), vec3<f32>(48.0, 172.0, 206.0), clamp(v / 0.25, 0.0, 1.0));
	col = mix(col, vec3<f32>(24.0, 30.0, 42.0), clamp((v - 0.25) / 0.25, 0.0, 1.0));
	col = mix(col, vec3<f32>(206.0, 148.0, 68.0), clamp((v - 0.50) / 0.25, 0.0, 1.0));
	col = mix(col, vec3<f32>(248.0, 212.0, 128.0), clamp((v - 0.75) / 0.25, 0.0, 1.0));
	return col;
}

@vertex fn vs_terrain(
	@location(0) p : vec3<f32>,
	@location(1) n : vec3<f32>,
	@location(2) uv : vec2<f32>,
) -> TerrVO {
	var o : TerrVO;
	o.pos = u.viewProj * vec4<f32>(p, 1.0);
	o.world = p;
	o.normal = n;
	o.uv = uv;
	return o;
}

@fragment fn fs_terrain(i : TerrVO) -> @location(0) vec4<f32> {
	let fw = fwidth(i.world.xz);
	let N = safeNorm(i.normal);
	let L = safeNorm(u.sunDir.xyz);
	let sunInt = u.sunDir.w;
	let ndl = max(dot(N, L), 0.0);
	let light = hemiAmbient(N) + vec3<f32>(0.92, 0.89, 0.84) * (ndl * 0.78 * sunInt);

	if (u.terrainB.y > 0.5) {
		let rel = (i.world.xz - u.sceneA.xy) / max(u.sceneA.zw, vec2<f32>(1.0));
		let r = clamp(length(rel) * 0.85, 0.0, 1.0);
		var base = mix(vec3<f32>(0.075, 0.115, 0.185), vec3<f32>(0.032, 0.048, 0.082), r);
		let gStep = 36.0;
		let coord = i.world.xz / gStep;
		let grid = abs(fract(coord - 0.5) - 0.5) / max(fw / gStep, vec2<f32>(1e-4));
		let gridLine = 1.0 - min(min(grid.x, grid.y), 1.0);
		let majorCoord = i.world.xz / (gStep * 4.0);
		let mGrid = abs(fract(majorCoord - 0.5) - 0.5) / max(fw / (gStep * 4.0), vec2<f32>(1e-4));
		let mLine = 1.0 - min(min(mGrid.x, mGrid.y), 1.0);
		base = mix(base, vec3<f32>(0.18, 0.27, 0.40), gridLine * 0.42);
		base = mix(base, vec3<f32>(0.34, 0.48, 0.66), mLine * 0.55);
		return vec4<f32>(clampFinite(base * light), 1.0);
	}

	let nx = i32(max(u.terrainA.y, 1.0));
	let ny = i32(max(u.terrainA.z, 1.0));
	var cell = vec2<i32>(i32(i.uv.x * f32(nx)), i32(i.uv.y * f32(ny)));
	cell = clamp(cell, vec2<i32>(0), vec2<i32>(nx - 1, ny - 1));
	let h = hAt(cell);
	let h0 = h0Values[u32(cell.x + cell.y * nx)];
	let lt = vec2<i32>(max(cell.x - 1, 0), cell.y);
	let rt = vec2<i32>(min(cell.x + 1, nx - 1), cell.y);
	let up = vec2<i32>(cell.x, max(cell.y - 1, 0));
	let dn = vec2<i32>(cell.x, min(cell.y + 1, ny - 1));
	let invDx = select(1.0, 0.5, cell.x > 0 && cell.x < nx - 1);
	let invDy = select(1.0, 0.5, cell.y > 0 && cell.y < ny - 1);
	let mode = i32(u.terrainA.x + 0.5);
	let isEro = u.terrainB.x > 0.5;
	var col : vec3<f32>;
	if (mode == 2) {
		col = deltaRamp(0.5 + (h - h0) * (1.0 / 0.08));
	} else if (mode == 3) {
		let gx = (groundAt(rt) - groundAt(lt)) * invDx;
		let gy = (groundAt(dn) - groundAt(up)) * invDy;
		col = slopeRamp(sqrt(max(gx * gx + gy * gy, 0.0)) / 0.004);
	} else {
		var t : f32;
		if (mode == 1) {
			let base = -u.terrainA.w - select(0.0, 0.025, isEro);
			t = (groundAt(cell) - base) / (0.15 + 2.0 * u.terrainA.w + select(0.0, 0.025, isEro));
		} else if (isEro) {
			t = (h + 0.025) / 0.16;
		} else {
			t = h / 0.15;
		}
		col = terrainRamp(t);
		let cut = groundAt(cell) - i.world.y / max(u.terrainB.z, 1e-6);
		if (cut > 0.0003) {
			let wetness = clamp(cut / 0.02, 0.0, 1.0);
			col = mix(col, mix(vec3<f32>(38.0, 44.0, 46.0), vec3<f32>(18.0, 24.0, 28.0), wetness), 0.55 + 0.35 * wetness);
		}
		if (isEro) {
			let hx = (hAt(rt) - hAt(lt)) * invDx;
			let hy = (hAt(dn) - hAt(up)) * invDy;
			let gMag = sqrt(max(hx * hx + hy * hy, 0.0));
			if (gMag > 0.0005) {
				let phase = fract(h / 0.02);
				let dist = min(phase, 1.0 - phase);
				let lineW = min(0.18, (gMag / 0.02) * 0.75);
				if (dist < lineW) {
					col *= 0.88 + 0.12 * (dist / max(lineW, 1e-4));
				}
			}
			let dh = h - h0;
			if (dh > 0.002) {
				let a = min(0.32, (dh - 0.002) * 14.0);
				col += (vec3<f32>(244.0, 206.0, 132.0) - col) * a;
			} else if (dh < -0.002) {
				let a = min(0.28, (-dh - 0.002) * 6.5);
				col += (vec3<f32>(22.0, 58.0, 88.0) - col) * a;
			}
		}
	}
	return vec4<f32>(clampFinite((col / 255.0) * light), 1.0);
}
`;
	},

	solid() {
		return GLASS_SHADERS.COMMON + `
@group(0) @binding(0) var<uniform> u : GlassU;

struct SolidVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) world : vec3<f32>,
	@location(1) normal : vec3<f32>,
	@location(2) attr : vec2<f32>,
}

@vertex fn vs_solid(
	@location(0) p : vec3<f32>,
	@location(1) n : vec3<f32>,
	@location(2) attr : vec2<f32>,
) -> SolidVO {
	var o : SolidVO;
	o.pos = u.viewProj * vec4<f32>(p, 1.0);
	o.world = p;
	o.normal = n;
	o.attr = attr;
	return o;
}

@fragment fn fs_solid(i : SolidVO) -> @location(0) vec4<f32> {
	let N = safeNorm(i.normal);
	let L = safeNorm(u.sunDir.xyz);
	let V = safeNorm(u.camPos.xyz - i.world);
	let kind = i32(i.attr.x + 0.5);
	let load = clamp(i.attr.y, 0.0, 1.0);
	var albedo : vec3<f32>;
	var spec : f32 = 0.0;
	if (kind == 1) {
		albedo = vec3<f32>(0.50, 0.58, 0.68);
		spec = sunLobe(V, N, L, 48.0, u.sunDir.w) * 0.45;
	} else if (kind == 2) {
		let clean = vec3<f32>(0.86, 0.94, 0.99);
		let mid = vec3<f32>(0.97, 0.86, 0.56);
		let heavy = vec3<f32>(0.95, 0.48, 0.22);
		albedo = mix(mix(clean, mid, clamp(load * 2.0, 0.0, 1.0)), heavy, clamp(load * 2.0 - 1.0, 0.0, 1.0));
		spec = sunLobe(V, N, L, 64.0, u.sunDir.w) * 0.4;
	} else if (kind == 3) {
		albedo = mix(vec3<f32>(0.96, 0.72, 0.42), vec3<f32>(1.0, 0.80, 0.48), load);
		spec = sunLobe(V, N, L, 40.0, u.sunDir.w) * 0.35;
	} else if (kind == 4) {
		albedo = mix(vec3<f32>(0.68, 0.86, 0.96), vec3<f32>(0.98, 0.78, 0.44), load);
		spec = sunLobe(V, N, L, 96.0, u.sunDir.w) * 0.65;
	} else {
		albedo = vec3<f32>(0.82, 0.91, 0.99);
		spec = sunLobe(V, N, L, 72.0, u.sunDir.w) * 0.5;
	}
	let ndl = max(dot(N, L), 0.0);
	let col = albedo * (hemiAmbient(N) + vec3<f32>(0.85) * (ndl * 0.75 * u.sunDir.w)) + vec3<f32>(spec);
	return vec4<f32>(clampFinite(col), 1.0);
}
`;
	},

	water() {
		return GLASS_SHADERS.COMMON + `
@group(0) @binding(0) var<uniform> u : GlassU;

struct WaterVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) world : vec3<f32>,
	@location(1) normal : vec3<f32>,
	@location(2) info : vec4<f32>,
}

@vertex fn vs_water(
	@location(0) p : vec3<f32>,
	@location(1) n : vec3<f32>,
	@location(2) info : vec4<f32>,
) -> WaterVO {
	var o : WaterVO;
	o.pos = u.viewProj * vec4<f32>(p, 1.0);
	o.world = p;
	o.normal = n;
	o.info = info;
	return o;
}

@fragment fn fs_water(i : WaterVO) -> @location(0) vec4<f32> {
	// still surface: no wave animation, the shape of the pool comes from the carved bed
	let depth = max(i.info.x, 0.0);
	let dist = i.info.y;
	let isSkirt = dist < 0.75;
	let N = safeNorm(i.normal);
	let V = safeNorm(u.camPos.xyz - i.world);
	let L = safeNorm(u.sunDir.xyz);
	let ndv = clamp(dot(N, V), 0.0, 1.0);

	let f0 = max(dielectricF0(u.waterA.x), clamp(u.waterA.y, 0.55, 0.85));
	let F = fresnelSchlick(ndv, f0);
	let refl = evalSky(reflect(-V, N), L, u.sunDir.w, u.glassB.w) * vec3<f32>(0.84, 0.90, 0.97);

	// Beer-Lambert over the pool depth: shallow water shows the bed, deep water goes near black
	let trans = exp(-clamp(depth * 34.0 * max(u.waterA.z, 0.0), 0.0, 26.0));
	let body = mix(vec3<f32>(0.016, 0.019, 0.024), vec3<f32>(0.30, 0.34, 0.38), trans);
	let graze = pow(max(1.0 - ndv, 1e-6), 3.0);
	let rimDark = 1.0 - 0.45 * pow(max(1.0 - ndv, 1e-6), 2.4);

	let mW = max(u.waterA.w, 0.25);
	let mRaw = select(clamp(1.0 - max(dist - 1.0, 0.0) / mW, 0.0, 1.0), 0.85, isSkirt);
	let meniscus = mRaw * mRaw * (3.0 - 2.0 * mRaw);
	let spec = sunLobe(V, N, L, 240.0, u.sunDir.w) * (0.9 + 0.5 * meniscus);

	var col = mix(body, refl * (0.42 + 0.58 * trans), F) * rimDark;
	col += refl * graze * 0.16 * trans;
	col += vec3<f32>(0.24, 0.29, 0.36) * meniscus * (0.5 + 0.5 * u.sunDir.w);
	col += vec3<f32>(0.95, 0.97, 1.0) * spec;
	if (isSkirt) {
		col *= 0.58;
	}
	return vec4<f32>(clampFinite(col), 1.0);
}
`;
	},

	liveGlass() {
		return GLASS_SHADERS.COMMON + `
@group(0) @binding(0) var<uniform> u : GlassU;
@group(1) @binding(0) var sceneTex : texture_2d<f32>;
@group(1) @binding(1) var sceneSamp : sampler;
@group(1) @binding(2) var depthTex : texture_depth_multisampled_2d;
@group(1) @binding(3) var<storage, read> reliefH : array<f32>;
@group(1) @binding(4) var<storage, read> reliefInfo : array<vec4<f32>>;

struct GlassVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) world : vec3<f32>,
	@location(1) normal : vec3<f32>,
	@location(2) attr : vec4<f32>,
}

fn bsplineWeights(t : f32) -> vec4<f32> {
	let t2 = t * t;
	let t3 = t2 * t;
	return vec4<f32>(
		(1.0 - 3.0 * t + 3.0 * t2 - t3) * (1.0 / 6.0),
		(4.0 - 6.0 * t2 + 3.0 * t3) * (1.0 / 6.0),
		(1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3) * (1.0 / 6.0),
		t3 * (1.0 / 6.0),
	);
}

fn bsplineDerivs(t : f32) -> vec4<f32> {
	let t2 = t * t;
	let omt = 1.0 - t;
	return vec4<f32>(
		-0.5 * omt * omt,
		1.5 * t2 - 2.0 * t,
		-1.5 * t2 + t + 0.5,
		0.5 * t2,
	);
}

// per-pixel C2 uniform cubic B-spline height and gradient over the ghost-padded Poisson relief grid
fn sampleRelief(slotIdx : u32, xz : vec2<f32>, gridN : u32) -> vec3<f32> {
	let rbox = reliefInfo[slotIdx * 2u];
	let gF = f32(gridN);
	let uv = clamp((xz - rbox.xy) * rbox.zw, vec2<f32>(1.0), vec2<f32>(gF - 2.0001));
	let c0 = u32(uv.x);
	let r0 = u32(uv.y);
	let fx = uv.x - f32(c0);
	let fy = uv.y - f32(r0);
	let wx = bsplineWeights(fx);
	let wy = bsplineWeights(fy);
	let dxw = bsplineDerivs(fx);
	let dyw = bsplineDerivs(fy);
	let origin = slotIdx * gridN * gridN + (r0 - 1u) * gridN + (c0 - 1u);
	let p1 = origin + gridN;
	let p2 = p1 + gridN;
	let p3 = p2 + gridN;
	let v0 = vec4<f32>(reliefH[origin], reliefH[origin + 1u], reliefH[origin + 2u], reliefH[origin + 3u]);
	let v1 = vec4<f32>(reliefH[p1], reliefH[p1 + 1u], reliefH[p1 + 2u], reliefH[p1 + 3u]);
	let v2 = vec4<f32>(reliefH[p2], reliefH[p2 + 1u], reliefH[p2 + 2u], reliefH[p2 + 3u]);
	let v3 = vec4<f32>(reliefH[p3], reliefH[p3 + 1u], reliefH[p3 + 2u], reliefH[p3 + 3u]);
	let rowVal = vec4<f32>(dot(wx, v0), dot(wx, v1), dot(wx, v2), dot(wx, v3));
	let rowDx = vec4<f32>(dot(dxw, v0), dot(dxw, v1), dot(dxw, v2), dot(dxw, v3));
	let hVal = dot(wy, rowVal);
	let dhdx = dot(wy, rowDx) * rbox.z;
	let dhdz = dot(dyw, rowVal) * rbox.w;
	return vec3<f32>(max(hVal, 0.0), dhdx, dhdz);
}

fn buildGlassVO(p : vec3<f32>, n : vec3<f32>, attr : vec4<f32>, shellFactor : f32) -> GlassVO {
	var o : GlassVO;
	let wp = vec3<f32>(p.x, p.y + attr.x * shellFactor, p.z);
	o.pos = u.viewProj * vec4<f32>(wp, 1.0);
	o.world = wp;
	o.normal = safeNorm(vec3<f32>(n.x * shellFactor, max(n.y, 1e-4), n.z * shellFactor));
	o.attr = attr;
	return o;
}

@vertex fn vs_glass_outer(
	@location(0) p : vec3<f32>,
	@location(1) n : vec3<f32>,
	@location(2) attr : vec4<f32>,
) -> GlassVO {
	return buildGlassVO(p, n, attr, 1.0);
}

@vertex fn vs_glass_inner(
	@location(0) p : vec3<f32>,
	@location(1) n : vec3<f32>,
	@location(2) attr : vec4<f32>,
) -> GlassVO {
	let wall = clamp(u.glassA.y, 0.0, 0.85);
	return buildGlassVO(p, n, attr, max(1.0 - wall, 0.05));
}

fn sampleSafeScene(uvBase : vec2<f32>, uvOff : vec2<f32>, fragDepth : f32) -> vec3<f32> {
	let uv = clamp(uvOff, vec2<f32>(0.001), vec2<f32>(0.999));
	let dim = vec2<i32>(max(i32(u.viewport.x), 1), max(i32(u.viewport.y), 1));
	let coord = clamp(vec2<i32>(uv * u.viewport.xy), vec2<i32>(0), dim - vec2<i32>(1));
	let sd = textureLoad(depthTex, coord, 0);
	let pick = select(uv, uvBase, sd < fragDepth - 0.0008);
	return textureSampleLevel(sceneTex, sceneSamp, pick, 0.0).rgb;
}

fn refractUV(world : vec3<f32>, rd : vec3<f32>, Nout : vec3<f32>, wall : f32, ior : f32, dist : f32, uvBase : vec2<f32>) -> vec2<f32> {
	let etaIn = 1.0 / max(ior, 1.0);
	let r1 = safeRefract(rd, Nout, etaIn);
	// inner concentric shell has smaller radius (1 - wall), so its normal is steeper at the same horizontal offset
	let Nin = safeNorm(vec3<f32>(Nout.x, Nout.y * max(1.0 - wall, 0.15), Nout.z));
	let r2 = safeRefract(r1.xyz, Nin, max(ior, 1.0));
	let dir = select(r1.xyz, r2.xyz, r2.w > 0.5);
	let hitPt = world + dir * dist;
	let clip = u.viewProj * vec4<f32>(hitPt, 1.0);
	if (abs(clip.w) <= 1e-6) {
		return uvBase;
	}
	let uv = vec2<f32>(clip.x / clip.w * 0.5 + 0.5, 0.5 - clip.y / clip.w * 0.5);
	let edge = min(min(uvBase.x, 1.0 - uvBase.x), min(uvBase.y, 1.0 - uvBase.y));
	let fade = smoothstep(0.0, 0.06, edge);
	let delta = clamp(uv - uvBase, vec2<f32>(-0.18), vec2<f32>(0.18)) * fade;
	return uvBase + delta;
}

fn shadeLive(i : GlassVO, isFront : bool, isOuter : bool) -> vec4<f32> {
	let wall = clamp(u.glassA.y, 0.0, 0.85);
	let uvBase = clamp(i.pos.xy * u.viewport.zw, vec2<f32>(0.0), vec2<f32>(1.0));
	if (wall <= 1e-5) {
		return vec4<f32>(textureSampleLevel(sceneTex, sceneSamp, uvBase, 0.0).rgb, 1.0);
	}
	let wallFade = smoothstep(0.0, 0.002, wall);
	let ior = max(u.glassA.x, 1.0);
	let density = max(u.glassA.z, 0.0);
	let iridAmt = clamp(u.glassA.w, 0.0, 1.5);
	let disp = clamp(u.glassB.x, 0.0, 1.5);
	let neutral = u.glassB.w;
	let rEff = max(i.attr.y, 8.0);
	let slotIdx = u32(max(i.attr.z + 0.5, 0.0));
	let hue = i.attr.w;
	let gridN = u32(max(u.passA.x + 0.5, 0.0));
	let slotCount = u32(max(u.passA.y + 0.5, 0.0));
	let shellFactor = select(max(1.0 - wall, 0.05), 1.0, isOuter);

	var h = max(i.attr.x, 0.0);
	var pressure = 1.0;
	var surfN = i.normal;
	if (slotIdx < slotCount && gridN >= 5u) {
		let sr = sampleRelief(slotIdx, i.world.xz, gridN);
		h = sr.x;
		surfN = safeNorm(vec3<f32>(-sr.y * shellFactor, 1.0, -sr.z * shellFactor));
		pressure = reliefInfo[slotIdx * 2u + 1u].x;
	}

	let rd = safeNorm(i.world - u.camPos.xyz);
	let V = -rd;
	let N = safeNorm(select(-surfN, surfN, isFront));
	let ndv = clamp(dot(N, V), 0.0, 1.0);
	let L = safeNorm(u.sunDir.xyz);

	let f0 = dielectricF0(ior);
	let F = fresnelSchlick(ndv, f0) * wallFade * select(0.55, 1.0, isOuter);
	let chordNorm = (wall * (0.45 + 0.55 * (h / rEff))) / max(ndv, 0.16);
	let sigma = glassSigma(hue, neutral);
	let trans = exp(-clamp(sigma * density * chordNorm * 1.4, vec3<f32>(0.0), vec3<f32>(12.0)));

	let refrDist = max(h * 1.4, rEff * 0.45) * select(0.5, 1.0, isOuter);
	var bg : vec3<f32>;
	if (disp <= 1e-4) {
		let uvR = refractUV(i.world, rd, N, wall, ior, refrDist, uvBase);
		bg = sampleSafeScene(uvBase, uvR, i.pos.z);
	} else {
		let dIor = disp * 0.08;
		let uvR = refractUV(i.world, rd, N, wall, max(1.0, ior - dIor), refrDist, uvBase);
		let uvG = refractUV(i.world, rd, N, wall, ior, refrDist, uvBase);
		let uvB = refractUV(i.world, rd, N, wall, ior + dIor, refrDist, uvBase);
		bg = vec3<f32>(
			sampleSafeScene(uvBase, uvR, i.pos.z).r,
			sampleSafeScene(uvBase, uvG, i.pos.z).g,
			sampleSafeScene(uvBase, uvB, i.pos.z).b,
		);
	}

	let refl = evalSky(reflect(rd, N), L, u.sunDir.w, neutral);
	let spec = sunLobe(V, N, L, select(96.0, 220.0, isOuter), u.sunDir.w) * wallFade * select(0.35, 1.05, isOuter);
	let opd = 2.0 * ior * wall * 14.0 * max(ndv, 0.15) + (h / rEff) * 1.6;
	let irid = thinFilmPalette(opd, hue * 0.65 + pressure * 0.25) * iridAmt * wallFade * select(0.25, 0.65, isOuter);
	let rimGlow = pow(max(1.0 - ndv, 1e-6), 3.0) * wallFade * select(0.18, 0.42, isOuter);
	let rimTint = select(vec3<f32>(0.78, 0.90, 1.0), vec3<f32>(1.0), neutral > 0.5);

	let col = bg * trans * (1.0 - F) + refl * F + irid * (F + rimGlow * 0.35) + rimTint * rimGlow * 0.22 + vec3<f32>(spec);
	return vec4<f32>(clampFinite(col), 1.0);
}

@fragment fn fs_glass_outer(i : GlassVO, @builtin(front_facing) isFront : bool) -> @location(0) vec4<f32> {
	return shadeLive(i, isFront, true);
}

@fragment fn fs_glass_inner(i : GlassVO, @builtin(front_facing) isFront : bool) -> @location(0) vec4<f32> {
	return shadeLive(i, isFront, false);
}
`;
	},

	gallery() {
		return GLASS_SHADERS.COMMON + `
struct Shell {
	sphere : vec4<f32>,
	props : vec4<f32>,
}

@group(0) @binding(0) var<uniform> u : GlassU;
@group(0) @binding(1) var<storage, read> shells : array<Shell>;

struct GalVO {
	@builtin(position) pos : vec4<f32>,
	@location(0) ndc : vec2<f32>,
}

@vertex fn vs_gallery(@builtin(vertex_index) vid : u32) -> GalVO {
	var o : GalVO;
	let p = fullTriPos(vid);
	o.pos = vec4<f32>(p, 0.0, 1.0);
	o.ndc = p;
	return o;
}

fn evalBackdrop(ro : vec3<f32>, rd : vec3<f32>, sun : vec3<f32>, sunInt : f32, neutral : f32) -> vec3<f32> {
	let mode = i32(u.galleryA.x + 0.5);
	if (mode == 1) {
		let side = select(0.15, 0.88, rd.x >= u.galleryA.y);
		return vec3<f32>(side);
	}
	if (mode == 2) {
		let v = clamp(u.galleryA.y, 0.0, 1.0);
		return vec3<f32>(v);
	}
	if (mode == 3) {
		let g = clamp(u.galleryA.y, 0.0, 1.0);
		let s = clamp(0.5 + rd.x * 2.5, 0.0, 1.0);
		return vec3<f32>(mix(g * 0.2, g, s));
	}
	let floorY = u.galleryA.z;
	if (rd.y < -1e-4) {
		let t = (floorY - ro.y) / rd.y;
		if (t > 0.0 && t < 120.0) {
			let hit = ro + rd * t;
			let c = floor(hit.xz * 1.25);
			let chk = abs((c.x + c.y) - 2.0 * floor((c.x + c.y) * 0.5));
			let fade = exp(-clamp(t * 0.055, 0.0, 10.0));
			var tile : vec3<f32>;
			if (neutral > 0.5) {
				tile = mix(vec3<f32>(0.16), vec3<f32>(0.34), chk);
			} else {
				tile = mix(vec3<f32>(0.06, 0.09, 0.14), vec3<f32>(0.16, 0.22, 0.31), chk);
			}
			let sky = evalSky(rd, sun, sunInt, neutral);
			return mix(sky, tile * (0.65 + 0.35 * sunInt), fade);
		}
	}
	return evalSky(rd, sun, sunInt, neutral);
}

fn hitSphereNear(ro : vec3<f32>, rd : vec3<f32>, c : vec3<f32>, r : f32, tMin : f32) -> f32 {
	let oc = ro - c;
	let b = dot(oc, rd);
	let cc = dot(oc, oc) - r * r;
	let disc = b * b - cc;
	if (disc < 0.0) {
		return -1.0;
	}
	let sd = sqrt(disc);
	let t0 = -b - sd;
	if (t0 > tMin) {
		return t0;
	}
	let t1 = -b + sd;
	if (t1 > tMin) {
		return t1;
	}
	return -1.0;
}

struct TraceOut {
	col : vec3<f32>,
	hits : i32,
}

fn traceGallery(ro0 : vec3<f32>, rd0 : vec3<f32>, ior : f32) -> TraceOut {
	let wallBase = clamp(u.glassA.y, 0.0, 0.85);
	let density = max(u.glassA.z, 0.0);
	let iridAmt = clamp(u.glassA.w, 0.0, 1.5);
	let maxLayers = clamp(i32(u.glassB.y + 0.5), 0, 16);
	let count = min(u32(max(i32(u.glassB.z + 0.5), 0)), 64u);
	let neutral = u.glassB.w;
	let sun = safeNorm(u.sunDir.xyz);
	let sunInt = u.sunDir.w;

	var ro = ro0;
	var rd = rd0;
	var throughput = vec3<f32>(1.0);
	var accum = vec3<f32>(0.0);
	var inGlass = false;
	var glassHue = 0.0;
	var glassDens = 1.0;
	var hits : i32 = 0;

	if (wallBase > 1e-5 && maxLayers > 0 && count > 0u) {
		for (var crossing : i32 = 0; crossing < 16; crossing += 1) {
			if (crossing >= maxLayers) {
				break;
			}
			var bestT = 1e20;
			var bestIdx : u32 = 0u;
			var bestInner = false;
			for (var s : u32 = 0u; s < 64u; s += 1u) {
				if (s >= count) {
					break;
				}
				let sh = shells[s];
				let rOut = sh.sphere.w;
				let sWall = clamp(wallBase * sh.props.x, 0.0, 0.85);
				if (rOut <= 1e-4 || sWall <= 1e-5) {
					continue;
				}
				let tOut = hitSphereNear(ro, rd, sh.sphere.xyz, rOut, 1e-4);
				if (tOut > 0.0 && tOut < bestT) {
					bestT = tOut;
					bestIdx = s;
					bestInner = false;
				}
				let rIn = rOut * (1.0 - sWall);
				if (rIn > 1e-4) {
					let tIn = hitSphereNear(ro, rd, sh.sphere.xyz, rIn, 1e-4);
					if (tIn > 0.0 && tIn < bestT) {
						bestT = tIn;
						bestIdx = s;
						bestInner = true;
					}
				}
			}
			if (bestT >= 1e19) {
				break;
			}
			hits += 1;
			let sh = shells[bestIdx];
			let sWall = clamp(wallBase * sh.props.x, 0.0, 0.85);
			let wallFade = smoothstep(0.0, 0.002, sWall);
			let hitPos = ro + rd * bestT;
			let rad = safeNorm(hitPos - sh.sphere.xyz);
			// outward-from-glass normal: +rad on outer wall, -rad on inner cavity wall
			let glassOut = select(rad, -rad, bestInner);
			let entering = dot(rd, glassOut) < 0.0;
			let nFace = select(-glassOut, glassOut, entering);

			if (inGlass) {
				let sigma = glassSigma(glassHue, neutral);
				throughput *= exp(-clamp(sigma * density * glassDens * bestT, vec3<f32>(0.0), vec3<f32>(20.0)));
			}

			let cosi = clamp(-dot(rd, nFace), 0.0, 1.0);
			let f0 = dielectricF0(ior);
			let F = fresnelSchlick(cosi, f0) * wallFade;
			let eta = select(ior, 1.0 / max(ior, 1.0), entering);
			let refRes = safeRefract(rd, nFace, eta);
			let refracted = refRes.w > 0.5;
			let reflDir = safeNorm(reflect(rd, nFace));

			if (entering) {
				let reflCol = evalSky(reflDir, sun, sunInt, neutral);
				let spec = sunLobe(-rd, nFace, sun, 260.0, sunInt) * wallFade;
				let opd = 2.0 * ior * sWall * 18.0 * max(cosi, 0.15) + sh.props.y * 2.0;
				let irid = thinFilmPalette(opd, sh.props.y) * iridAmt * wallFade * 0.55;
				accum += throughput * (reflCol * F + irid * F + vec3<f32>(spec));
				throughput *= (1.0 - F);
				if (refracted) {
					rd = refRes.xyz;
					ro = hitPos - nFace * 2e-4;
					inGlass = true;
					glassHue = sh.props.y;
					glassDens = max(sh.props.z, 0.0);
				} else {
					rd = reflDir;
					ro = hitPos + nFace * 2e-4;
				}
			} else if (refracted) {
				let spec = sunLobe(-rd, nFace, sun, 180.0, sunInt) * wallFade * 0.3;
				let opd = 2.0 * ior * sWall * 18.0 * max(cosi, 0.15) + sh.props.y * 2.0;
				let irid = thinFilmPalette(opd, sh.props.y) * iridAmt * wallFade * 0.25;
				accum += throughput * (irid * F + vec3<f32>(spec));
				throughput *= (1.0 - F * 0.35);
				rd = refRes.xyz;
				ro = hitPos - nFace * 2e-4;
				inGlass = false;
			} else {
				rd = reflDir;
				ro = hitPos + nFace * 2e-4;
			}
			if (max(throughput.r, max(throughput.g, throughput.b)) < 1e-3) {
				break;
			}
		}
	}

	let bg = evalBackdrop(ro, rd, sun, sunInt, neutral);
	var out : TraceOut;
	out.col = accum + throughput * bg;
	out.hits = hits;
	return out;
}

@fragment fn fs_gallery(i : GalVO) -> @location(0) vec4<f32> {
	let ro = u.camPos.xyz;
	let rd = rayDirFromNdc(u.invViewProj, i.ndc);
	let ior = max(u.glassA.x, 1.0);
	let disp = clamp(u.glassB.x, 0.0, 1.5);
	let mid = traceGallery(ro, rd, ior);
	var col = mid.col;
	if (disp > 1e-4 && mid.hits > 0 && clamp(u.glassA.y, 0.0, 0.85) > 1e-5) {
		let dIor = disp * 0.06;
		let rTr = traceGallery(ro, rd, max(1.0, ior - dIor));
		let bTr = traceGallery(ro, rd, ior + dIor);
		col = vec3<f32>(rTr.col.r, mid.col.g, bTr.col.b);
	}
	return vec4<f32>(clampFinite(col), 1.0);
}
`;
	},
};

if (typeof window !== 'undefined') window.GLASS_SHADERS = GLASS_SHADERS;
if (typeof module !== 'undefined') module.exports = GLASS_SHADERS;
