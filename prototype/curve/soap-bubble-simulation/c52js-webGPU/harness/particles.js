'use strict';

(function () {
	var WORKGROUP = 64;
	var MAX_CELLS = 4096;

	var STAGE_WGSL = typeof module !== 'undefined' && module.exports
		? require('./particles-wgsl-cloth.js')
		: (typeof window !== 'undefined' ? window.PARTICLE_STAGE_WGSL : '');

	/* P3a: the particle half of the coupled substep as gather-only WebGPU compute.
	   Nothing here writes two outputs from one invocation, because WGSL core has no
	   float atomics; every scatter in sim.js is reformulated as a per-target gather
	   (SPACING over particles, FILM for film contact, PUSH over nodes). Uint atomics
	   are used only for the grid counting sort, which makes candidate order stable. */

	function makeBuffer(device, bytes, usage, label) {
		return device.createBuffer({ size: Math.max(16, Math.ceil(bytes / 16) * 16), usage: usage, label: label });
	}

	function nextPow2(n) {
		var v = 16;
		while (v < n) v <<= 1;
		return v;
	}

	function createStage(device, options) {
		options = options || {};
		var G = GPUBufferUsage;
		var caps = { nP: 0, nN: 0, nE: 0, cells: 0 };
		var buffers = {};
		var bindGroup = null;
		var bindGroupLayout = null;
		var pipelineLayout = null;
		var pipelines = {};
		var settings = null;
		var paramsData = new ArrayBuffer(240);
		var paramsF = new Float32Array(paramsData);
		var paramsU = new Uint32Array(paramsData);

		function disposeBuffers() {
			for (var key in buffers) {
				if (buffers[key] && buffers[key].destroy) buffers[key].destroy();
			}
			buffers = {};
			bindGroup = null;
		}

		function ensurePipelines() {
			if (pipelineLayout) return;
			var S = GPUShaderStage.COMPUTE;
			var entries = [
				{ binding: 0, visibility: S, buffer: { type: 'uniform' } },
				{ binding: 1, visibility: S, buffer: { type: 'storage' } },
				{ binding: 2, visibility: S, buffer: { type: 'storage' } },
				{ binding: 3, visibility: S, buffer: { type: 'storage' } },
				{ binding: 4, visibility: S, buffer: { type: 'read-only-storage' } },
				{ binding: 5, visibility: S, buffer: { type: 'storage' } },
				{ binding: 6, visibility: S, buffer: { type: 'storage' } },
				{ binding: 7, visibility: S, buffer: { type: 'storage' } },
				{ binding: 8, visibility: S, buffer: { type: 'read-only-storage' } },
			];
			bindGroupLayout = device.createBindGroupLayout({ entries: entries, label: 'particle-stage' });
			pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout], label: 'particle-stage' });
			var module = device.createShaderModule({ code: STAGE_WGSL, label: 'particle-stage' });
			var names = ['pCount', 'eCount', 'gridScan', 'pScatter', 'eScatter', 'pAdvance', 'pSpacing', 'pFilm', 'nPush',
				'fPressure', 'eCreep', 'kSprings', 'kShrink', 'kLap', 'kBend', 'kIntegrate', 'kSeparate'];
			for (var k = 0; k < names.length; k++) {
				pipelines[names[k]] = device.createComputePipeline({
					layout: pipelineLayout,
					compute: { module: module, entryPoint: names[k] },
					label: 'particle-stage-' + names[k],
				});
			}
			buffers.params = makeBuffer(device, 240, G.UNIFORM | G.COPY_DST, 'particle-params');
		}

		function ensureCapacity(nP, nN, nE, nF, cells) {
			var want = { nP: nextPow2(nP + 1), nN: nextPow2(nN + 1), nE: nextPow2(nE + 1), nF: nextPow2(nF + 1), cells: cells };
			if (want.nP === caps.nP && want.nN === caps.nN && want.nE === caps.nE
				&& want.nF === caps.nF && want.cells === caps.cells) return;
			disposeBuffers();
			caps = want;
			var F = G.STORAGE | G.COPY_DST;
			buffers.params = makeBuffer(device, 240, G.UNIFORM | G.COPY_DST, 'particle-params');
			buffers.pb = makeBuffer(device, caps.nP * 40, F | G.COPY_SRC, 'ps-particles');
			buffers.pn = makeBuffer(device, caps.nN * 48, F | G.COPY_SRC, 'ps-nodes');
			buffers.pe = makeBuffer(device, caps.nE * 32, F | G.COPY_SRC, 'ps-edges');
			buffers.pf = makeBuffer(device, caps.nF * 24, F | G.COPY_SRC, 'ps-faces');
			buffers.csr = makeBuffer(device, (caps.nF + 1 + 2 * caps.nE + caps.nN + 1 + 2 * caps.nE) * 4, F, 'ps-csr');
			buffers.pg = makeBuffer(device, (3 * caps.cells + caps.nP) * 4, F | G.COPY_SRC, 'ps-pgrid');
			buffers.eg = makeBuffer(device, (3 * caps.cells + caps.nE * 4) * 4, F | G.COPY_SRC, 'ps-egrid');
		}

		function ensureGround(sim) {
			var cells = sim.map.nx * sim.map.ny;
			if (buffers.ground && buffers.groundCellCount === cells) return;
			if (buffers.ground) buffers.ground.destroy();
			buffers.ground = makeBuffer(device, cells * 4, G.STORAGE | G.COPY_DST, 'ps-ground');
			buffers.groundCellCount = cells;
			bindGroup = null;
		}

		function buildBindGroup() {
			if (bindGroup) return;
			var order = ['params', 'pb', 'pn', 'pe', 'ground', 'pg', 'eg', 'pf', 'csr'];
			var entries = [];
			for (var i = 0; i < order.length; i++) entries.push({ binding: i, resource: { buffer: buffers[order[i]] } });
			bindGroup = device.createBindGroup({ layout: bindGroupLayout, entries: entries, label: 'particle-stage' });
		}

		function bindAll(pass) {
			pass.setBindGroup(0, bindGroup);
		}

		function stageLayout(sim) {
			var boxW = 2 * sim.hx;
			var boxH = 2 * sim.hy;
			var cell = 32;
			var cols = Math.ceil(boxW / cell);
			var rows = Math.ceil(boxH / cell);
			while (cols * rows > MAX_CELLS) {
				cell *= 2;
				cols = Math.ceil(boxW / cell);
				rows = Math.ceil(boxH / cell);
			}
			return { cells: cols * rows, cols: cols, rows: rows, cell: cell, boxW: boxW, boxH: boxH };
		}

		function writeGround(sim) {
			var groundData = new Float32Array(sim.map.nx * sim.map.ny);
			for (var g = 0; g < groundData.length; g++) groundData[g] = MAP.ground(sim.map, g);
			device.queue.writeBuffer(buffers.ground, 0, groundData);
		}

		// every per-substep buffer: particles, nodes, edges, faces and the two CSRs. Cheap enough
		// to run between substeps, unlike the ground mirror, which only prepare() rewrites.
		function uploadState(sim, opts) {
			opts = opts || {};
			var nP = sim.particles.length;
			var nN = sim.nx.length;
			var nE = sim.ea.length;
			var nF = sim.falive.length;
			var layout = stageLayout(sim);
			var cells = layout.cells;
			ensureCapacity(nP, nN, nE, nF, cells);
			ensureGround(sim);
			buildBindGroup();

			var pb = new Float32Array(caps.nP * 10);
			for (var i = 0; i < nP; i++) {
				var p = sim.particles[i];
				var o = i * 10;
				pb[o] = p.x;
				pb[o + 1] = p.y;
				pb[o + 2] = p.vx;
				pb[o + 3] = p.vy;
				pb[o + 4] = p.x;
				pb[o + 5] = p.y;
				pb[o + 6] = p.radius;
				pb[o + 7] = opts.mobility ? opts.mobility(p) : 1;
				pb[o + 8] = p.bend || 0;
				pb[o + 9] = p.born || 0;
			}
			device.queue.writeBuffer(buffers.pb, 0, pb.subarray(0, nP * 10));

			var pn = new Float32Array(caps.nN * 12);
			for (var n = 0; n < nN; n++) {
				var no = n * 12;
				pn[no] = sim.nx[n];
				pn[no + 1] = sim.ny[n];
				pn[no + 4] = (sim.nalive[n] ? 1 : 0) | (sim.nwall[n] ? 2 : 0) | (sim.npinned[n] ? 4 : 0);
			}
			device.queue.writeBuffer(buffers.pn, 0, pn.subarray(0, nN * 12));

			var pe = new Float32Array(caps.nE * 8);
			for (var e = 0; e < nE; e++) {
				var eo = e * 8;
				pe[eo] = sim.ea[e];
				pe[eo + 1] = sim.eb[e];
				pe[eo + 2] = sim.ealive[e] ? (sim.ewall[e] ? 3 : 1) : 0;
				pe[eo + 3] = sim.eL[e];
				pe[eo + 4] = sim.eR[e];
				pe[eo + 5] = sim.erest[e];
			}
			device.queue.writeBuffer(buffers.pe, 0, pe.subarray(0, nE * 8));

			var pf = new Float32Array(caps.nF * 6);
			for (var f = 0; f < nF; f++) {
				var fo = f * 6;
				pf[fo] = sim.fgas[f];
				pf[fo + 1] = sim.farea[f];
				pf[fo + 2] = sim.fP[f];
				pf[fo + 3] = sim.friver[f];
				pf[fo + 4] = sim.falive[f] ? 1 : 0;
			}
			device.queue.writeBuffer(buffers.pf, 0, pf.subarray(0, nF * 6));

			var fOffBase = 0;
			var fEdgeBase = caps.nF + 1;
			var nOffBase = fEdgeBase + 2 * caps.nE;
			var nEdgeBase = nOffBase + caps.nN + 1;
			var csr = new Uint32Array(caps.nF + 1 + 2 * caps.nE + caps.nN + 1 + 2 * caps.nE);
			var counts = new Uint32Array(caps.nF + 1);
			for (var ce = 0; ce < nE; ce++) {
				if (!sim.ealive[ce]) continue;
				if (sim.eL[ce] >= 0) counts[sim.eL[ce]]++;
				if (sim.eR[ce] >= 0) counts[sim.eR[ce]]++;
			}
			var running = 0;
			for (var cf = 0; cf < caps.nF; cf++) {
				csr[fOffBase + cf] = running;
				running += cf < nF ? counts[cf] : 0;
			}
			csr[fOffBase + caps.nF] = running;
			var cursor = new Uint32Array(caps.nF);
			for (var cf2 = 0; cf2 < nF; cf2++) cursor[cf2] = csr[fOffBase + cf2];
			for (var fe = 0; fe < nE; fe++) {
				if (!sim.ealive[fe]) continue;
				if (sim.eL[fe] >= 0) csr[fEdgeBase + cursor[sim.eL[fe]]++] = fe;
				if (sim.eR[fe] >= 0) csr[fEdgeBase + cursor[sim.eR[fe]]++] = fe;
			}
			running = 0;
			for (var cn = 0; cn < caps.nN; cn++) {
				csr[nOffBase + cn] = running;
				running += cn < nN ? sim.adj[cn].length : 0;
			}
			csr[nOffBase + caps.nN] = running;
			var ncur = 0;
			for (var cn2 = 0; cn2 < nN; cn2++) {
				var list = sim.adj[cn2];
				for (var ck = 0; ck < list.length; ck++) csr[nEdgeBase + ncur + ck] = list[ck];
				ncur += list.length;
			}
			device.queue.writeBuffer(buffers.csr, 0, csr);

			var P = sim.params;
			settings = {
				nP: nP, nN: nN, nE: nE, cells: cells, cols: layout.cols, rows: layout.rows, cellSize: layout.cell,
				x0: sim.cx - sim.hx, y0: sim.cy - sim.hy, boxW: layout.boxW, boxH: layout.boxH,
				corner: sim.corner, spanX: 2 * sim.hx, spanY: 2 * sim.hy,
				originX: sim.cx - sim.hx, originY: sim.cy - sim.hy,
				mapW: sim.map.nx, mapH: sim.map.ny,
				gScale: P.riverGravity * SIM.RIVER_SLOPE_SCALE,
				inertia: P.inertia,
				nF: nF, fOffBase: fOffBase, fEdgeBase: fEdgeBase, nOffBase: nOffBase, nEdgeBase: nEdgeBase,
				ks: P.elasticity, kt: P.tension, kp: SIM.KP, creep: 0,
				shrink: P.shrinkSpeed, friction: P.friction, returnSpeed: P.returnSpeed,
				spawnX: sim.riverSpawnX, spawnY: sim.riverCrownY + 6,
				spawnHalfW: sim.riverSpawnHalfW || 0,
				bounce: P.bounce, maxSpeed: P.maxSpeed,
				spacingK: P.particleSpread, spacingRange: SIM.RIVER_SPREAD_RANGE,
				band: SIM.RIVER_PUSH_BAND, wallPush: P.wallPush, impactGain: SIM.RIVER_IMPACT_GAIN,
			};
			return { particles: nP, nodes: nN, edges: nE, faces: nF, cells: cells, cellSize: layout.cell };
		}

		function prepare(sim, opts) {
			opts = opts || {};
			if (!device || !device.createComputePipeline) throw new Error('particle stage requires a WebGPU compute device');
			if (!sim || !sim.particles) throw new Error('particle stage needs a SIM.Sim instance');
			ensurePipelines();
			var info = uploadState(sim, opts);
			writeGround(sim);
			return info;
		}

		function writeParams(dt, sim) {
			var s = settings;
			var br = sim && sim.brush ? sim.brush : { x: 0, y: 0, r: 0 };
			paramsF[0] = dt;
			paramsF[1] = s.gScale;
			paramsF[2] = s.inertia > 1e-4 ? 1 - Math.exp(-dt / s.inertia) : 1;
			paramsF[3] = s.bounce;
			paramsF[4] = s.maxSpeed;
			paramsF[5] = s.spacingK * dt;
			paramsF[6] = s.spacingRange;
			paramsF[7] = s.band;
			paramsF[8] = s.wallPush;
			paramsF[9] = s.impactGain;
			paramsF[10] = br.r;
			paramsF[11] = br.x;
			paramsF[12] = br.y;
			paramsF[13] = s.x0;
			paramsF[14] = s.y0;
			paramsF[15] = s.boxW;
			paramsF[16] = s.boxH;
			paramsF[17] = s.cellSize;
			paramsF[18] = 1 / s.cellSize;
			paramsF[19] = s.corner;
			paramsU[20] = s.cols;
			paramsU[21] = s.rows;
			paramsU[22] = s.cells;
			paramsU[23] = s.nP;
			paramsU[24] = s.nN;
			paramsU[25] = s.nE;
			paramsU[26] = s.mapW;
			paramsU[27] = s.mapH;
			paramsF[28] = s.spanX;
			paramsF[29] = s.spanY;
			paramsF[30] = s.originX;
			paramsF[31] = s.originY;
			paramsU[32] = s.nF;
			paramsU[33] = s.fOffBase;
			paramsU[34] = s.fEdgeBase;
			paramsU[35] = s.nOffBase;
			paramsU[36] = s.nEdgeBase;
			paramsF[37] = s.ks;
			paramsF[38] = s.kt;
			paramsF[39] = s.kp;
			paramsF[40] = 1 - Math.exp(-dt / SIM.TAU_CREEP);
			paramsF[41] = SIM.A_MIN;
			paramsF[42] = SIM.PMAX;
			paramsF[43] = s.shrink;
			paramsF[44] = s.spawnX;
			paramsF[45] = s.spawnY;
			paramsF[46] = s.spawnHalfW;
			paramsF[47] = SIM.KB;
			paramsF[48] = SIM.K_DYN;
			paramsF[49] = SIM.K_KINK;
			paramsF[50] = SIM.KINK_C0;
			paramsF[51] = SIM.V_MAX;
			paramsF[52] = s.friction;
			paramsF[53] = s.returnSpeed;
			paramsF[54] = 3;
			paramsF[55] = SIM.hasLiveGas(sim.scene) ? 1 : 0;
			paramsF[56] = SIM.isRiverScene(sim.scene) ? 1 : 0;
		}

		function beginPass(encoder, timer) {
			return encoder.beginComputePass({ timestampWrites: timer ? timer.writes : undefined });
		}

		function runGrid(pass) {
			pass.setPipeline(pipelines.pCount);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
			pass.setPipeline(pipelines.eCount);
			pass.dispatchWorkgroups(Math.ceil(settings.nE / WORKGROUP));
			pass.setPipeline(pipelines.gridScan);
			pass.dispatchWorkgroups(1);
			pass.setPipeline(pipelines.pScatter);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
			pass.setPipeline(pipelines.eScatter);
			pass.dispatchWorkgroups(Math.ceil(settings.nE / WORKGROUP));
		}

		function runSpacing(pass) {
			pass.setPipeline(pipelines.pSpacing);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
		}

		function runFilm(pass) {
			pass.setPipeline(pipelines.pFilm);
			for (var k = 0; k < 3; k++) pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
		}

		function runPush(pass) {
			pass.setPipeline(pipelines.nPush);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
		}

		function beginSubstep(dt, sim) {
			if (!settings) throw new Error('particle stage step() before prepare()');
			writeParams(dt, sim);
			device.queue.writeBuffer(buffers.params, 0, paramsData);
			var encoder = device.createCommandEncoder({ label: 'particle-stage' });
			var countBytes = caps.cells * 4;
			encoder.clearBuffer(buffers.pg, countBytes, countBytes);
			encoder.clearBuffer(buffers.eg, countBytes, countBytes);
			return encoder;
		}

		function step(dt, sim, timer) {
			var encoder = beginSubstep(dt, sim);
			// one pass: a single timestamp then covers the whole substep including the grid
			// build, and dispatch-to-dispatch ordering supplies the barriers the grid needs
			var pass = beginPass(encoder, timer);
			bindAll(pass);
			runGrid(pass);
			pass.setPipeline(pipelines.pAdvance);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
			runSpacing(pass);
			runFilm(pass);
			runPush(pass);
			pass.end();
			device.queue.submit([encoder.finish()]);
		}

		// cloth + gas force chain: pressure, springs (pre-creep rest), creep, shrink, laplacian,
		// bending. Positions are read only here; integrate is the next slice.
		function clothStep(dt, sim, timer) {
			var encoder = beginSubstep(dt, sim);
			var pass = beginPass(encoder, timer);
			bindAll(pass);
			pass.setPipeline(pipelines.fPressure);
			pass.dispatchWorkgroups(Math.ceil(settings.nF / WORKGROUP));
			pass.setPipeline(pipelines.kSprings);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.eCreep);
			pass.dispatchWorkgroups(Math.ceil(settings.nE / WORKGROUP));
			pass.setPipeline(pipelines.kShrink);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kLap);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kBend);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.end();
			device.queue.submit([encoder.finish()]);
		}

		// --- backend plumbing: one state round-trip per frame, CPU keeps the topology ---

		var stateTargets = null;
		function stateBuffersFor() {
			if (stateTargets && stateTargets.nP === caps.nP && stateTargets.nN === caps.nN
				&& stateTargets.nE === caps.nE && stateTargets.nF === caps.nF) return stateTargets;
			disposeStateBuffers();
			stateTargets = {
				nP: caps.nP, nN: caps.nN, nE: caps.nE, nF: caps.nF,
				pb: makeBuffer(device, caps.nP * 40, G.MAP_READ | G.COPY_DST, 'ps-state-particles'),
				pn: makeBuffer(device, caps.nN * 48, G.MAP_READ | G.COPY_DST, 'ps-state-nodes'),
				pe: makeBuffer(device, caps.nE * 32, G.MAP_READ | G.COPY_DST, 'ps-state-edges'),
				pf: makeBuffer(device, caps.nF * 24, G.MAP_READ | G.COPY_DST, 'ps-state-faces'),
			};
			return stateTargets;
		}
		function disposeStateBuffers() {
			if (!stateTargets) return;
			var keys = ['pb', 'pn', 'pe', 'pf'];
			for (var k = 0; k < keys.length; k++) stateTargets[keys[k]].destroy();
			stateTargets = null;
		}

		// one readback per frame: particle and node state, plastic rest lengths and face areas
		async function readState() {
			if (!settings) throw new Error('particle stage readState() before prepare()');
			var t = stateBuffersFor();
			var nP = settings.nP, nN = settings.nN, nE = settings.nE, nF = settings.nF;
			var enc = device.createCommandEncoder({ label: 'ps-state' });
			enc.copyBufferToBuffer(buffers.pb, 0, t.pb, 0, nP * 40);
			enc.copyBufferToBuffer(buffers.pn, 0, t.pn, 0, nN * 48);
			enc.copyBufferToBuffer(buffers.pe, 0, t.pe, 0, nE * 32);
			enc.copyBufferToBuffer(buffers.pf, 0, t.pf, 0, nF * 24);
			device.queue.submit([enc.finish()]);
			await Promise.all([
				t.pb.mapAsync(GPUMapMode.READ), t.pn.mapAsync(GPUMapMode.READ),
				t.pe.mapAsync(GPUMapMode.READ), t.pf.mapAsync(GPUMapMode.READ),
			]);
			var out = {
				nP: nP, nN: nN, nE: nE, nF: nF,
				pb: new Float32Array(t.pb.getMappedRange(), 0, nP * 10).slice(),
				pn: new Float32Array(t.pn.getMappedRange(), 0, nN * 12).slice(),
				pe: new Float32Array(t.pe.getMappedRange(), 0, nE * 8).slice(),
				pf: new Float32Array(t.pf.getMappedRange(), 0, nF * 6).slice(),
			};
			t.pb.unmap();
			t.pn.unmap();
			t.pe.unmap();
			t.pf.unmap();
			return out;
		}

		function syncToSim(sim, st) {
			var i, p;
			for (i = 0; i < st.nP && i < sim.particles.length; i++) {
				p = sim.particles[i];
				p.x = st.pb[i * 10];
				p.y = st.pb[i * 10 + 1];
				p.vx = st.pb[i * 10 + 2];
				p.vy = st.pb[i * 10 + 3];
			}
			for (i = 0; i < st.nN && i < sim.nx.length; i++) {
				sim.nx[i] = st.pn[i * 12];
				sim.ny[i] = st.pn[i * 12 + 1];
			}
			for (i = 0; i < st.nE && i < sim.erest.length; i++) sim.erest[i] = st.pe[i * 8 + 5];
			for (i = 0; i < st.nF && i < sim.falive.length; i++) {
				sim.farea[i] = st.pf[i * 6 + 1];
				sim.fP[i] = st.pf[i * 6 + 2];
			}
		}

		// A whole frame with the substeps on the GPU and the sim still owning the frame loop:
		// substep, resolveCrossings and housekeeping are deferred to after the readback so the
		// CPU upkeep sees the state the GPU produced. Particle spawning runs once per frame with
		// the frame's substep dt, which is the one approximation of this boundary.
		var frameStats = { upload: 0, submit: 0, readback: 0, upkeep: 0 };
		function frameProfile() {
			var out = { upload: frameStats.upload, submit: frameStats.submit, readback: frameStats.readback, upkeep: frameStats.upkeep };
			frameStats = { upload: 0, submit: 0, readback: 0, upkeep: 0 };
			return out;
		}

		async function runFrame(sim, el) {
			if (!settings) throw new Error('particle stage runFrame() before prepare()');
			var tUp = performance.now();
			var origSubstep = sim.substep;
			var origResolve = sim.resolveCrossings;
			var origHouse = sim.housekeeping;
			var spawned = false;
			uploadState(sim);
			sim.substep = function (dt) {
				if (!spawned) {
					spawned = true;
					// one spawn per frame at the frame's elapsed time keeps the same particles/second
					if (SIM.isRiverScene(sim.scene)) {
						sim.spawnRiverParticles(el);
						uploadState(sim);
					}
				}
				fullStep(dt, sim);
			};
			sim.resolveCrossings = function () {};
			sim.housekeeping = function () {};
			try {
				sim.frame(el);
			} finally {
				sim.substep = origSubstep;
				sim.resolveCrossings = origResolve;
				sim.housekeeping = origHouse;
			}
			frameStats.upload += performance.now() - tUp;
			frameStats.submit += performance.now() - tUp - frameStats.upload;
			var tRead = performance.now();
			var st = await readState();
			frameStats.readback += performance.now() - tRead;
			var tUp2 = performance.now();
			syncToSim(sim, st);
			// particle hygiene rides the sim's own advance with dt = 0: the motion term vanishes
			// and the drain, wall, face and recycle checks still run on the synced state
			if (SIM.isRiverScene(sim.scene)) {
				sim.advanceRiverParticles(0, true, SIM.isErosionScene(sim.scene), el, false);
			}
			sim.collide();
			sim.remesh();
			origResolve.call(sim);
			if (sim.dirty) sim.rebuildFaces();
			origHouse.call(sim, el);
			frameStats.upkeep += performance.now() - tUp2;
			return st;
		}

		function fullStep(dt, sim, timer) {
			var encoder = beginSubstep(dt, sim);
			var pass = beginPass(encoder, timer);
			bindAll(pass);
			runGrid(pass);
			pass.setPipeline(pipelines.pAdvance);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
			runSpacing(pass);
			runFilm(pass);
			runPush(pass);
			pass.setPipeline(pipelines.fPressure);
			pass.dispatchWorkgroups(Math.ceil(settings.nF / WORKGROUP));
			pass.setPipeline(pipelines.kSprings);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.eCreep);
			pass.dispatchWorkgroups(Math.ceil(settings.nE / WORKGROUP));
			pass.setPipeline(pipelines.kShrink);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kLap);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kBend);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kIntegrate);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.setPipeline(pipelines.kSeparate);
			pass.dispatchWorkgroups(Math.ceil(settings.nN / WORKGROUP));
			pass.end();
			device.queue.submit([encoder.finish()]);
		}

		// same work split over one pass per stage so each gets its own timestamp; the extra
		// pass boundaries cost time, so this is a profile view, not the substep cost
		function profile(dt, sim, timers) {
			timers = timers || {};
			var encoder = beginSubstep(dt, sim);
			var pass = beginPass(encoder, timers.grid);
			bindAll(pass);
			runGrid(pass);
			pass.end();
			pass = beginPass(encoder, timers.advance);
			bindAll(pass);
			pass.setPipeline(pipelines.pAdvance);
			pass.dispatchWorkgroups(Math.ceil(settings.nP / WORKGROUP));
			pass.end();
			pass = beginPass(encoder, timers.spacing);
			bindAll(pass);
			runSpacing(pass);
			pass.end();
			pass = beginPass(encoder, timers.film);
			bindAll(pass);
			runFilm(pass);
			pass.end();
			pass = beginPass(encoder, timers.push);
			bindAll(pass);
			runPush(pass);
			pass.end();
			device.queue.submit([encoder.finish()]);
		}

		async function read() {
			if (!settings) throw new Error('particle stage read() before prepare()');
			var nP = settings.nP;
			var nN = settings.nN;
			var nF = settings.nF;
			var pos = makeBuffer(device, caps.nP * 40, G.MAP_READ | G.COPY_DST, 'ps-read-particles');
			var acc = makeBuffer(device, caps.nN * 48, G.MAP_READ | G.COPY_DST, 'ps-read-nodes');
			var face = makeBuffer(device, caps.nF * 24, G.MAP_READ | G.COPY_DST, 'ps-read-faces');
			var encoder = device.createCommandEncoder({ label: 'particle-stage-read' });
			encoder.copyBufferToBuffer(buffers.pb, 0, pos, 0, nP * 40);
			encoder.copyBufferToBuffer(buffers.pn, 0, acc, 0, nN * 48);
			encoder.copyBufferToBuffer(buffers.pf, 0, face, 0, nF * 24);
			device.queue.submit([encoder.finish()]);
			await Promise.all([pos.mapAsync(GPUMapMode.READ), acc.mapAsync(GPUMapMode.READ), face.mapAsync(GPUMapMode.READ)]);
			var rawP = new Float32Array(pos.getMappedRange(), 0, nP * 10).slice();
			var rawN = new Float32Array(acc.getMappedRange(), 0, nN * 12).slice();
			var rawF = new Float32Array(face.getMappedRange(), 0, nF * 6).slice();
			pos.unmap();
			acc.unmap();
			face.unmap();
			pos.destroy();
			acc.destroy();
			face.destroy();
			var outP = { pos: new Float32Array(nP * 2), vel: new Float32Array(nP * 2), prev: new Float32Array(nP * 2) };
			for (var i = 0; i < nP; i++) {
				outP.pos[i * 2] = rawP[i * 10];
				outP.pos[i * 2 + 1] = rawP[i * 10 + 1];
				outP.vel[i * 2] = rawP[i * 10 + 2];
				outP.vel[i * 2 + 1] = rawP[i * 10 + 3];
				outP.prev[i * 2] = rawP[i * 10 + 4];
				outP.prev[i * 2 + 1] = rawP[i * 10 + 5];
			}
			var outN = new Float32Array(nN * 2);
			var outVel = new Float32Array(nN * 2);
			var outSpring = new Float32Array(nN * 2);
			var outPos = new Float32Array(nN * 2);
			for (var n = 0; n < nN; n++) {
				outPos[n * 2] = rawN[n * 12];
				outPos[n * 2 + 1] = rawN[n * 12 + 1];
				outN[n * 2] = rawN[n * 12 + 2];
				outN[n * 2 + 1] = rawN[n * 12 + 3];
				outVel[n * 2] = rawN[n * 12 + 5];
				outVel[n * 2 + 1] = rawN[n * 12 + 6];
				outSpring[n * 2] = rawN[n * 12 + 7];
				outSpring[n * 2 + 1] = rawN[n * 12 + 8];
			}
			var faces = { gas: new Float32Array(nF), area: new Float32Array(nF), pressure: new Float32Array(nF), alive: new Float32Array(nF) };
			for (var fi = 0; fi < nF; fi++) {
				faces.gas[fi] = rawF[fi * 6];
				faces.area[fi] = rawF[fi * 6 + 1];
				faces.pressure[fi] = rawF[fi * 6 + 2];
				faces.alive[fi] = rawF[fi * 6 + 4];
			}
			return {
				pos: outP.pos, vel: outP.vel, prev: outP.prev, acc: outN,
				nodePos: outPos, nodeVel: outVel, nodeSpring: outSpring, faces: faces,
			};
		}

		function dispose() {
			disposeStateBuffers();
			disposeBuffers();
		}

		return {
			prepare: prepare, uploadState: uploadState, step: step, profile: profile, clothStep: clothStep,
			fullStep: fullStep, runFrame: runFrame, frameProfile: frameProfile, readState: readState, syncToSim: syncToSim,
			read: read, dispose: dispose, caps: caps,
		};
	}

	var ParticleStage = {
		create: createStage,
		shaders: { stage: STAGE_WGSL },
	};
	if (typeof module !== 'undefined' && module.exports) module.exports = ParticleStage;
	if (typeof window !== 'undefined') window.ParticleStage = ParticleStage;
})();
