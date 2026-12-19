// owns: wet faces from shore node ids and the junction Q/load flux
// edit for: face extraction, mouth chords, head-difference routing

const SHOREFACES = {
	// node id -> first port as index + 1 (0 = none); rebuilt from the boundary every step
	idHead: null,
	idCap: 0,
	portNext: null,
	portReach: null,
	portStation: null,
	usedIds: null,
	usedCount: 0,
	portCount: 0,
	portCap: 0,
	// one face per shared id; a port carries its mouth chord, measurement station and wet flag
	faceCount: 0,
	faceIds: null,
	portFace: null,
	portMouth: null,
	portX1: null,
	portY1: null,
	portX2: null,
	portY2: null,
	portWet: null,
	portHead: null,
	order: null,
	// per-reach dip budget: what a donor can give before a station would floor at zero
	dipLeft: null,
	result: { faces: 0, q: 0 },

	ensure(idBound, portBound) {
		if (this.idCap < idBound) {
			const cap = Math.max(1024, idBound);
			this.idHead = new Int32Array(cap);
			this.usedIds = new Int32Array(cap);
			this.faceIds = new Int32Array(cap);
			this.idCap = cap;
		}
		if (this.portCap < portBound) {
			const cap = Math.max(256, portBound);
			this.portNext = new Int32Array(cap);
			this.portReach = new Int32Array(cap);
			this.portStation = new Int32Array(cap);
			this.portMouth = new Int32Array(cap);
			this.portFace = new Int32Array(cap);
			this.portWet = new Int32Array(cap);
			this.portX1 = new Float64Array(cap);
			this.portY1 = new Float64Array(cap);
			this.portX2 = new Float64Array(cap);
			this.portY2 = new Float64Array(cap);
			this.portHead = new Float64Array(cap);
			this.order = new Int32Array(cap);
			this.portCap = cap;
		}
	},

	// rebuild the id -> port adjacency from the boundary arrays: a shared id is a junction,
	// and every port is a mouth the face chord can be measured on
	extract(reaches, idBound, tol) {
		let stations = 0;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (reach.idL && reach.samples && reach.samples.length > 1) stations += reach.idL.length;
		}
		this.ensure(idBound, stations * 2 + 4);
		for (let k = 0; k < this.usedCount; k++) this.idHead[this.usedIds[k]] = 0;
		this.usedCount = 0;
		this.portCount = 0;
		this.faceCount = 0;
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (!reach.idL || !reach.idR || !reach.samples || reach.samples.length < 2) continue;
			this.scanSide(reach, r, reach.idL);
			this.scanSide(reach, r, reach.idR);
		}
		for (let k = 0; k < this.usedCount; k++) {
			const id = this.usedIds[k];
			let count = 0;
			for (let p = this.idHead[id]; p; p = this.portNext[p - 1]) count++;
			if (count < 2) continue;
			const face = this.faceCount++;
			this.faceIds[face] = id;
			for (let p = this.idHead[id]; p; p = this.portNext[p - 1]) {
				const at = p - 1;
				this.portFace[at] = face;
				this.measure(reaches[this.portReach[at]], at, tol);
			}
		}
		return this.faceCount;
	},

	// one port per (reach, station): a station whose two banks carry the same id is one mouth
	scanSide(reach, r, ids) {
		const n = ids.length;
		for (let i = 0; i < n; i++) {
			const id = ids[i];
			if (id < 0) continue;
			let seen = false;
			for (let p = this.idHead[id]; p && !seen; p = this.portNext[p - 1]) {
				const at = p - 1;
				seen = this.portReach[at] === r && this.portStation[at] === i;
			}
			if (seen) continue;
			const first = this.idHead[id] === 0;
			const at = this.portCount++;
			this.portReach[at] = r;
			this.portStation[at] = i;
			this.portFace[at] = -1;
			this.portNext[at] = first ? 0 : this.idHead[id];
			this.idHead[id] = at + 1;
			if (first) this.usedIds[this.usedCount++] = id;
		}
	},

	// the mouth chord is the paired shore positions; a station dragged into the snap zone
	// has a collapsed chord, so step away from it until the section measures real width
	measure(reach, at, tol) {
		const i = this.portStation[at];
		const n = reach.samples.length;
		let mouth = i;
		let len = this.chord(reach, i);
		for (let d = 1; d <= 2 && len <= tol; d++) {
			const fwd = i + d;
			if (fwd < n) {
				const c = this.chord(reach, fwd);
				if (c > tol) { mouth = fwd; len = c; break; }
			}
			const back = i - d;
			if (back >= 0) {
				const c = this.chord(reach, back);
				if (c > tol) { mouth = back; len = c; break; }
			}
		}
		this.portMouth[at] = mouth;
		this.portX1[at] = reach.leftX[mouth];
		this.portY1[at] = reach.leftY[mouth];
		this.portX2[at] = reach.rightX[mouth];
		this.portY2[at] = reach.rightY[mouth];
		this.portWet[at] = reach.samples[mouth].w > 0 ? 1 : 0;
	},

	chord(reach, i) {
		return Math.hypot(reach.leftX[i] - reach.rightX[i], reach.leftY[i] - reach.rightY[i]);
	},

	// positive-head junction flux: donor and receiver share Q through series conductance,
	// capped by what the donor carries, and the face's in-transit load crosses with its share
	route(reaches, minLen) {
		const out = this.result;
		out.faces = this.faceCount;
		out.q = 0;
		if (!this.faceCount) return out;
		if (!this.dipLeft || this.dipLeft.length < reaches.length) this.dipLeft = new Float64Array(reaches.length);
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (reach.routeDips) reach.routeDips.length = 0;
			const samples = reach.samples;
			let min = Infinity;
			for (let i = 0; i < samples.length; i++) {
				const q = samples[i].qBase;
				if (q >= 0 && q < min) min = q;
			}
			this.dipLeft[r] = min < Infinity ? min : 0;
		}
		for (let f = 0; f < this.faceCount; f++) {
			let m = 0;
			for (let p = this.idHead[this.faceIds[f]]; p; p = this.portNext[p - 1]) {
				const at = p - 1;
				this.order[m++] = at;
				this.portHead[at] = reaches[this.portReach[at]].samples[this.portMouth[at]].wl;
			}
			if (m < 2) continue;
			for (let a = 1; a < m; a++) {
				const v = this.order[a];
				let b = a - 1;
				while (b >= 0 && this.portHead[this.order[b]] < this.portHead[v]) {
					this.order[b + 1] = this.order[b];
					b--;
				}
				this.order[b + 1] = v;
			}
			for (let a = 0; a < m; a++) {
				const i = this.order[a];
				const ri = this.portReach[i];
				if (!(this.dipLeft[ri] > 0)) continue;
				const ra = reaches[ri];
				const mouthI = this.portMouth[i];
				for (let b = a + 1; b < m; b++) {
					const j = this.order[b];
					const rj = this.portReach[j];
					if (rj === ri) continue;
					const dH = this.portHead[i] - this.portHead[j];
					if (!(dH > 0) || !this.portWet[i] || !this.portWet[j]) continue;
					const rb = reaches[rj];
					const mouthJ = this.portMouth[j];
					const cA = RIVER.channelConductance(ra.samples, 0, mouthI, ra.roughness, minLen);
					const cB = RIVER.channelConductance(rb.samples, mouthJ, rb.samples.length - 1, rb.roughness, minLen);
					if (!(cA > 0) || !(cB > 0)) continue;
					let q = cA * cB / Math.sqrt(cA * cA + cB * cB) * Math.sqrt(dH);
					if (q > this.dipLeft[ri]) q = this.dipLeft[ri];
					if (!(q > 0)) continue;
					this.dipLeft[ri] -= q;
					this.pushDip(ra, mouthI, q);
					this.pushDip(rb, mouthJ, -q);
					const qFace = ra.samples[mouthI].qBase;
					if (qFace > 0) {
						const cut = ra.samples[mouthI].load * (q / qFace);
						if (cut > 0) {
							ra.samples[mouthI].load -= cut;
							rb.samples[mouthJ].load += cut;
						}
					}
					out.q += q;
				}
			}
		}
		for (let r = 0; r < reaches.length; r++) {
			const reach = reaches[r];
			if (!reach.routeDips || !reach.routeDips.length) continue;
			RIVER.applyReachFlow(reach, false);
			LAW.updateReach(reach);
		}
		return out;
	},

	// pooled dips like the central junction split: a negative dip is the receiver's boost
	pushDip(reach, from, q) {
		const dips = reach.routeDips || (reach.routeDips = []);
		const pool = reach.routeDipPool || (reach.routeDipPool = []);
		let dip = pool[dips.length];
		if (!dip) dip = pool[dips.length] = { from: 0, to: 0, q: 0 };
		dip.from = from;
		dip.to = reach.samples.length - 1;
		dip.q = q;
		dips.push(dip);
	},
};

if (typeof module !== 'undefined') module.exports = SHOREFACES;
