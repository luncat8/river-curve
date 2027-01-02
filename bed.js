// owns: connection-map minimum path from source to sink and the monotone initial channel dig
// edit for: path search rules, grade floor, channel band width, bed envelope

const BED = {
	MIN_GRADE: 1e-4,
	// 8-neighbour scan order: below first, then diagonals, sides, above
	NEIGHBORS: Int32Array.of(0, 1, -1, 1, 1, 1, -1, 0, 1, 0, -1, -1, 0, -1, 1, -1),
	dug: 0,
	// the "dig to nearest lower point" checkbox: off, a continuation stops at a local minimum
	digToLower: true,
	// set by trace: the walk ended at a pit it was not allowed to dig out of
	stalled: false,
	// trench cross-section: the channel is the path plus BAND cells each side, stamped as a
	// disc of that radius. BAND 3 (radius 2.5) is the river bed plus one cell around: wide
	// enough that the seeded centreline (SEED_AMPLITUDE 1, offset ~1.2 cells) reads dug ground
	// at every sample instead of natural ground, narrow enough that the stamp no longer reads
	// as the old BAND 6 brush at turns and pits.
	BAND: 3,
	STAMP2: 6.25,
	// convex Laplacian passes that round the envelope: the ramp between controls is already
	// smooth, these only soften the ground dips the running min dips into
	SMOOTH_PASSES: 3,
	buffers: {},
	target: { x: 0, y: 0 },

	// live ground already carries tilt, so the bed envelope only needs the floor drop per cell;
	// subtracting tilt again from a tilted potential forces raw heights down and digs to zero
	grade() {
		return BED.MIN_GRADE;
	},

	// downhill walk, pit jumps to the nearest lower cell, lines never revisit a cell; ends on the bottom sink row.
	// digPits defaults to on (a full channel to the sink); the app passes the "dig to nearest
	// lower point" checkbox, so a world built while it is off starts as a short run that stops
	// at its first pit, exactly like a continuation traced under the same rule
	generate(map, sx, sy, digPits) {
		const dig = digPits === undefined ? BED.digToLower : !!digPits;
		const path = BED.trace(map, sx, sy, dig);
		if (dig) BED.dig(map, path);
		return path;
	},

	trace(map, sx, sy, digPits) {
		const nx = map.nx;
		const ny = map.ny;
		BED.stalled = false;
		const seen = new Uint8Array(nx * ny);
		const cells = [];
		const add = (x, y) => {
			seen[x + y * nx] = 1;
			cells.push(x + y * nx);
		};
		let cx = sx < 0 ? 0 : sx > nx - 1 ? nx - 1 : Math.round(sx);
		let cy = sy < 0 ? 0 : sy > ny - 1 ? ny - 1 : Math.round(sy);
		add(cx, cy);
		// the walk ends at the downhill edge of the tile, whichever end that is
		const downhill = MAP.lapSign(map) > 0;
		while (downhill ? cy < ny - 1 : cy > 0) {
			const here = MAP.ground(map, cx + cy * nx);
			let best = -1;
			let lowest = here;
			for (let k = 0; k < BED.NEIGHBORS.length; k += 2) {
				let x = cx + BED.NEIGHBORS[k];
				const y = cy + BED.NEIGHBORS[k + 1];
				if (x < 0 || x >= nx) {
					if (!map.wrapX) continue;
					x = MAP.mod(x, nx);
				}
				if (y < 0 || y >= ny) continue;
				const g = MAP.ground(map, x + y * nx);
				if (g < lowest) {
					lowest = g;
					best = k;
				}
			}
			if (best >= 0) {
				cx += BED.NEIGHBORS[best];
				if (map.wrapX) cx = MAP.mod(cx, nx);
				cy += BED.NEIGHBORS[best + 1];
				if (!seen[cx + cy * nx]) add(cx, cy);
				continue;
			}
			if (!digPits) {
				BED.stalled = true;
				break;
			}
			const target = BED.lowerTarget(map, seen, cx, cy);
			// a wrapped axis has no sink row under the pit: with nothing lower on the
			// stored tile the walk stops, the tail pools, and the seam re-entry owns the lap
			if (target.y < 0) {
				BED.stalled = true;
				break;
			}
			const tx = target.x;
			const ty = target.y;
			const txu = cx + MAP.deltaX(map, tx - cx);
			const steps = Math.max(Math.abs(txu - cx), Math.abs(ty - cy));
			for (let s = 1; s <= steps; s++) {
				let x = Math.round(cx + (txu - cx) * s / steps);
				if (map.wrapX) x = MAP.mod(x, nx);
				const y = Math.round(cy + (ty - cy) * s / steps);
				if (!seen[x + y * nx]) add(x, y);
			}
			cx = tx;
			cy = ty;
		}
		return Int32Array.from(cells);
	},

	// the 3D downhill vector a pit digs along: the nearest cell of lower total height
	// (heights + tilt) in the ramp's downhill half-plane, by Euclidean distance with the
	// row-major order as the tie-break. The half-plane is the tilt direction — rows at or
	// below the pit on a +Y ramp, at or above on a -Y one — so the vector never points
	// against the global inclination. A candidate whose straight line crosses walked cells is
	// skipped, so the trench never crosses the channel already walked. No lower cell at all:
	// a plain axis falls back to the downhill edge row under the pit column, a wrapped one
	// has no edge (y = -1) and the walk pools
	lowerTarget(map, seen, cx, cy) {
		const nx = map.nx;
		const ny = map.ny;
		const level = MAP.ground(map, cx + cy * nx);
		const sign = MAP.lapSign(map);
		const out = BED.target;
		out.x = cx;
		out.y = map.wrapY ? -1 : sign > 0 ? ny - 1 : 0;
		const y0 = sign > 0 ? cy : 0;
		const y1 = sign > 0 ? ny - 1 : cy;
		let best = Infinity;
		for (let y = y0; y <= y1; y++) {
			for (let x = 0; x < nx; x++) {
				const dx = MAP.deltaX(map, x - cx);
				const d = dx * dx + (y - cy) * (y - cy);
				if (d >= best) continue;
				if (!(MAP.ground(map, x + y * nx) < level)) continue;
				if (!BED.lineClear(map, seen, cx, cy, x, y)) continue;
				best = d;
				out.x = x;
				out.y = y;
			}
		}
		return out;
	},

	lineClear(map, seen, x0, y0, x1, y1) {
		const nx = map.nx;
		const dx = MAP.deltaX(map, x1 - x0);
		const steps = Math.max(Math.abs(dx), Math.abs(y1 - y0));
		for (let s = 1; s < steps; s++) {
			let x = Math.round(x0 + dx * s / steps);
			if (map.wrapX) x = MAP.mod(x, nx);
			const y = Math.round(y0 + (y1 - y0) * s / steps);
			if (seen[x + y * nx]) return false;
		}
		return true;
	},

	// a path that was not walked (a preset shape or a drawn stroke) obeys the same rule a
	// traced one does: with pit jumps off it ends at its first local minimum
	stopAtPit(map, cells, digPits) {
		if (digPits !== false || !map) return cells;
		for (let k = 0; k < cells.length; k++) if (BED.isPit(map, cells[k])) return cells.slice(0, k + 1);
		return cells;
	},

	isPit(map, cell) {
		const nx = map.nx;
		const x = cell % nx;
		const y = (cell / nx) | 0;
		const here = MAP.ground(map, cell);
		for (let k = 0; k < BED.NEIGHBORS.length; k += 2) {
			let xx = x + BED.NEIGHBORS[k];
			const yy = y + BED.NEIGHBORS[k + 1];
			if (yy < 0 || yy >= map.ny) continue;
			if (xx < 0 || xx >= nx) {
				if (!map.wrapX) continue;
				xx = MAP.mod(xx, nx);
			}
			if (MAP.ground(map, xx + yy * nx) < here) return false;
		}
		return true;
	},

	// preset test scene: a sine meander from the source row to the bottom sink, one 4-connected cell run per row
	curvePath(map, amplitude, wavelength, drop, digPits) {
		const nx = map.nx;
		const ny = map.ny;
		const sx = nx >> 1;
		const sy = Math.round((ny - 1) * drop);
		const cells = [];
		let lastX = sx;
		for (let y = sy; y < ny; y++) {
			const x = Math.round(sx + amplitude * Math.sin(2 * Math.PI * (y - sy) / wavelength));
			if (!cells.length) {
				cells.push(x + y * nx);
				lastX = x;
				continue;
			}
			cells.push(lastX + y * nx);
			while (lastX !== x) {
				lastX += x > lastX ? 1 : -1;
				cells.push(lastX + y * nx);
			}
		}
		return BED.stopAtPit(map, Int32Array.from(cells), digPits);
	},

	// two straight channels crossing at the map center: the plus-shape join scene
	crossPaths(map) {
		const nx = map.nx;
		const ny = map.ny;
		const sx = nx >> 1;
		const sy = ny >> 1;
		const vertical = new Int32Array(ny);
		for (let y = 0; y < ny; y++) vertical[y] = sx + y * nx;
		const horizontal = new Int32Array(nx);
		for (let x = 0; x < nx; x++) horizontal[x] = x + sy * nx;
		return [vertical, horizontal];
	},

	// concentric circles one channel apart — a corridor width each, so the seeded
	// rings touch along both banks and weld into one circular river
	ringPaths(map) {
		const nx = map.nx;
		const ny = map.ny;
		const cx = (nx - 1) * 0.5;
		const cy = (ny - 1) * 0.5;
		const scale = Math.min(nx, ny) / 64;
		const ring = (radius) => {
			const steps = Math.max(32, Math.round(2 * Math.PI * radius));
			const cells = [];
			for (let k = 0; k < steps; k++) {
				const a = 2 * Math.PI * k / steps;
				const x = Math.round(cx + radius * Math.cos(a));
				const y = Math.round(cy + radius * Math.sin(a));
				const cell = x + y * nx;
				if (cell !== cells[cells.length - 1]) cells.push(cell);
			}
			cells.push(cells[0]);
			return Int32Array.from(cells);
		};
		const inner = Math.round(18 * scale);
		return [ring(inner), ring(inner + 2)];
	},

	// flat-tile mesh scene: two smooth periodic curves across X and two periodic curves
	// down Y forming four exact crossings on the torus; no dangling open ends on borders
	meshPaths(map) {
		const nx = map.nx;
		const ny = map.ny;
		const row = (x, y) => {
			const cx = MAP.mod(Math.round(x), nx);
			const cy = MAP.mod(Math.round(y), ny);
			return cx + cy * nx;
		};
		const across = (mid, amp, cycles) => {
			const cells = [];
			for (let x = 0; x < nx; x++) {
				const cell = row(x, mid + amp * Math.sin(2 * Math.PI * cycles * x / nx));
				if (cell !== cells[cells.length - 1]) cells.push(cell);
			}
			cells.push(cells[0]);
			return Int32Array.from(cells);
		};
		const down = (mid, amp, cycles, neg) => {
			const cells = [];
			for (let k = 0; k < ny; k++) {
				const y = neg ? ny - 1 - k : k;
				const cell = row(mid + amp * Math.sin(2 * Math.PI * cycles * y / ny), y);
				if (cell !== cells[cells.length - 1]) cells.push(cell);
			}
			cells.push(cells[0]);
			return Int32Array.from(cells);
		};
		const neg = MAP.lapSign(map) < 0;
		return [
			across(ny * 0.30, 2, 1),
			across(ny * 0.70, 2, 1),
			down(nx * 0.30, 1.5, 2, neg),
			down(nx * 0.70, 1.5, 2, neg),
		];
	},

	// dig the channel along the path: a smooth monotone bed envelope (bedAlong) is stamped
	// onto a disc band around every path cell (cover), and every covered cell whose ground
	// stands above its bed is carved down to it. The switch owns every artificial cut: off,
	// nothing is written and BED.dug stays zero.
	dig(map, path, start) {
		if (!BED.digToLower) return 0;
		const count = path.length;
		if (count < 1) return 0;
		const size = map.nx * map.ny;
		const beds = BED.buffer('beds', Float64Array, count);
		const arc = BED.buffer('arc', Float64Array, count);
		const env = BED.buffer('env', Float64Array, size);
		const dist = BED.buffer('dist', Float64Array, size);
		BED.bedAlong(map, path, beds, arc, start);
		env.fill(Infinity, 0, size);
		dist.fill(Infinity, 0, size);
		for (let k = 0; k < count; k++) BED.cover(map, path[k], beds[k], env, dist);
		BED.dug = 0;
		for (let j = 0; j < size; j++) {
			const bed = env[j];
			if (bed === Infinity) continue;
			const ground = MAP.ground(map, j);
			if (!(ground > bed)) continue;
			const r = MAP.carve(map, j, bed, ground - bed, 1);
			BED.dug += r.visible + r.virtual;
		}
		return count;
	},

	// smooth monotone bed envelope along the path. The ground along a traced path already
	// descends (the walk steps to a lower neighbour), but its descent rate is noisy and, at a
	// pit, the walk jumps in a straight line to a lower cell — both read as stairs on the
	// carved channel. So the envelope is the ground smoothed along the arc, then run through a
	// forward min that keeps it strictly monotone and dropping at least the grade per cell (a
	// flat world still descends). The smoothed ground stays close to the raw ground, so where
	// it stands a touch above a sharp dip the dig leaves that cell at its ground and the bed
	// surface (min of envelope and ground) is still monotone: both the envelope and the ground
	// descend. `start` continues a trench another segment began (a seam chunk continues the
	// mouth's own carved level); without it the segment anchors at the ground of its first cell.
	bedAlong(map, path, beds, arc, start) {
		const count = path.length;
		const grade = BED.grade(map);
		const g = BED.buffer('gbed', Float64Array, count);
		const step = BED.buffer('bstep', Float64Array, count);
		for (let k = 0; k < count; k++) {
			if (k) {
				const len = BED.stepLen(map, path[k - 1], path[k]);
				arc[k] = arc[k - 1] + len;
				step[k] = len;
			}
			g[k] = MAP.ground(map, path[k]);
			beds[k] = g[k];
		}
		beds[0] = start === undefined ? g[0] : start;
		const tmp = BED.buffer('tmp', Float64Array, count);
		// smooth the descent: a few convex Laplacian passes round the cell staircase and the
		// noise in the descent rate (endpoints held, so the source and sink stay pinned)
		for (let pass = 0; pass < BED.SMOOTH_PASSES; pass++) {
			for (let k = 1; k < count - 1; k++) tmp[k] = 0.25 * beds[k - 1] + 0.5 * beds[k] + 0.25 * beds[k + 1];
			for (let k = 1; k < count - 1; k++) beds[k] = tmp[k];
		}
		// forward min: never above the ground (no floating bed — the dug ground is the bed,
		// so a bed above the ground would make the carved surface jump back up to the raw
		// ground and break the descent), never above the previous bed minus the grade floor
		// (strictly monotone, and a flat world still descends). Where the smoothed envelope
		// stands above a sharp ground dip the bed dips with the ground, so the surface stays
		// monotone; the dips are real terrain, not the flat-shelf stairs the grade chain made.
		let prev = beds[0];
		for (let k = 1; k < count; k++) {
			let v = beds[k];
			if (v > g[k]) v = g[k];
			const floor = prev - grade * step[k];
			if (v > floor) v = floor;
			beds[k] = v;
			prev = v;
		}
	},

	// offers one path cell's bed to its disc neighbourhood (wrapped through the map): a cell keeps
	// the bed of the nearest path cell, and a tie keeps the first, so a path cell keeps its own.
	// Y stays inside the tile: a trench is continued across the seam by the next lap's own
	// growth dig, never pre-carved to this lap's mouth level, or the re-entry sits at the pit
	cover(map, cell, bed, env, dist) {
		const nx = map.nx;
		const ny = map.ny;
		const x = cell % nx;
		const y = (cell / nx) | 0;
		for (let dy = -BED.BAND; dy <= BED.BAND; dy++) {
			const yy = y + dy;
			if (yy < 0 || yy >= ny) continue;
			for (let dx = -BED.BAND; dx <= BED.BAND; dx++) {
				const d = dx * dx + dy * dy;
				if (d > BED.STAMP2) continue;
				const j = MAP.cellAt(map, x + dx, yy);
				if (j < 0) continue;
				if (d < dist[j]) {
					dist[j] = d;
					env[j] = bed;
				}
			}
		}
	},

	// step length between 8-neighbour path cells, the minimum image on a wrapped X
	stepLen(map, a, b) {
		const nx = map.nx;
		const dx = MAP.deltaX(map, (b % nx) - (a % nx));
		const dy = ((b / nx) | 0) - ((a / nx) | 0);
		return Math.hypot(dx, dy);
	},

	// reusable typed arrays: dig runs on every growth step, so each buffer grows once and is reused
	buffer(name, Type, size) {
		const held = BED.buffers[name];
		if (held && held.length >= size) return held;
		return (BED.buffers[name] = new Type(size));
	},
};

if (typeof module !== 'undefined') module.exports = BED;
