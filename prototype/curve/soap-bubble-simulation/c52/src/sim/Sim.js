import MAP from "../../../../../../map.js";
import { bankMobility, createErosion, exchangeParticle, resetErosionBaseline, smoothRiverBed } from "./erosion.js";
import { addNodePressure, createBanks, edgeShrinkFactor, exchangeBedParticle, exchangeParticleHit, flushHitPush, invalidatePrevNode, nodeLoadMobility, recordHitPush, releaseEdgeSediment, resetBanks, smoothBanksBed, stepBanks } from "./banks.js";
export const isRiverScene = (scene) => scene === "river" || scene === "erosion" || scene === "banks";
export const isErosionScene = (scene) => scene === "erosion" || scene === "banks";
/**
 * Plateau — a 2D film / cell simulation.
 *
 * The world is a planar graph: nodes (dots) joined by edges (film segments).
 * Every edge knows the cell on its left (L) and on its right (R).  A cell is a
 * closed region holding a fixed amount of gas; its pressure follows the ideal
 * gas law  P = n / A  (R·T folded into the units, ambient P = 1).
 *
 * Conventions (all in "math" orientation, the screen just mirrors it):
 *   - the half-edge a→b contributes +cross(a,b)/2 to the area of its L cell
 *   - bounded cells therefore trace as loops of positive shoelace area
 *   - the pressure normal pointing out of L is (dy, -dx)
 */
export const H_MIN = 5.5; // neighbours closer than this are combined
export const H_MAX = 14; // segments longer than this are subdivided
export const H_TARGET = 9.5;
export const D_COL = 4; // contact distance: node ↔ foreign segment
const SNAP = 4;
const GRID = 16;
const PMAX = 4;
const A_MIN = 8;
const BRUSH_STEP = 3; // max brush travel per substep (< D_COL)
const KP = 50; // pressure mobility
const KB = 6; // bending (bilaplacian) smoothing
const K_DYN = 5; // smoothing in proportion to how fast gas drives a film
const K_KINK = 70; // extra smoothing for sharp corners only
const KINK_C0 = 0.17; // tan²(45°/2): bends gentler than this are left alone
const KE = 3; // tangential spacing equalisation
const TAU_CREEP = 1.0; // s, rest lengths creep toward current lengths
const V_MAX = 90; // px/s cap for frictional motion
const V_TIP = 150; // px/s retraction of dangling film ends
const V_ANG_MAX = 14; // px/s cap for junction angle relaxation
const K_WALL_SLIDE = 22;
const K_MAGNET = 75;
const V_FOLLOW = 260; // px/s, fastest a magnetised point can be carried
const ADD_RATE = 12000; // gas units (px² at P=1) per second
const TWO_PI = Math.PI * 2;
export const MAP_NX = MAP.NX;
export const MAP_NY = MAP.NY;
const RIVER_DEPTH = 0.05;
const RIVER_CORNER = 20;
const RIVER_PUSH_BAND = 20;
const RIVER_SPREAD_RANGE = 18;
const BANKS_PUSH_BAND = 8;
const BANKS_SPREAD_RANGE = 24;
const RIVER_SLOPE_SCALE = 1000;
const RIVER_IMPACT_GAIN = 0.9;
export const defaultParams = () => ({
    brushRadius: 34,
    magnet: 0.8,
    tension: 3,
    elasticity: 40,
    friction: 1.5,
    returnSpeed: 28,
    angleRate: 1.2,
    gravity: false,
    paused: false,
    terrainSeed: 6,
    noise: 0.1,
    tilt: 0.25,
    spawnRate: 22,
    shrinkSpeed: 30,
    riverGravity: 145,
    inertia: 0.32,
    bounce: 0.25,
    wallPush: 250,
    particleSpread: 95,
    spawnSpread: 11,
    maxSpeed: 280,
    maxParticles: 220,
    erodeRate: 0.62,
    depositRate: 0.95,
    sedimentCapacity: 0.018,
    sourceSediment: 0.62,
    bankErode: 4.2,
    bankResistance: 48,
    helicalShift: 5.2,
    bedSmooth: 1.6,
    bankSlump: 0.55,
    bedFloor: -0.02,
    segCapacity: 0.05,
    shoreExchange: 3.0,
    bedExchange: 0.12,
    barHeight: 0.03,
    bankDrift: 1.4,
    bankUndercut: 0.022,
});
export const riverFlowDefaults = () => ({
    spawnRate: 22,
    shrinkSpeed: 30,
    riverGravity: 145,
    inertia: 0.32,
    bounce: 0.25,
    wallPush: 250,
    particleSpread: 95,
    spawnSpread: 11,
    maxSpeed: 280,
    maxParticles: 220,
});
export const erosionDefaults = () => ({
    spawnRate: 17,
    shrinkSpeed: 36,
    riverGravity: 145,
    inertia: 0.42,
    bounce: 0.2,
    wallPush: 205,
    particleSpread: 55,
    spawnSpread: 11,
    maxSpeed: 280,
    maxParticles: 220,
    erodeRate: 0.62,
    depositRate: 0.95,
    sedimentCapacity: 0.018,
    sourceSediment: 0.62,
    bankErode: 4.2,
    bankResistance: 48,
    helicalShift: 5.2,
    bedSmooth: 1.6,
    bankSlump: 0.55,
    bedFloor: -0.02,
});
export const banksDefaults = () => ({
    spawnRate: 18,
    shrinkSpeed: 28,
    riverGravity: 145,
    inertia: 0.74,
    bounce: 0.36,
    wallPush: 270,
    particleSpread: 115,
    spawnSpread: 11,
    maxSpeed: 280,
    maxParticles: 220,
    erodeRate: 0.68,
    depositRate: 0.74,
    sedimentCapacity: 0.032,
    sourceSediment: 0.45,
    bankErode: 4.2,
    bankResistance: 40,
    helicalShift: 5.2,
    bedSmooth: 0.14,
    bankSlump: 0.12,
    bedFloor: -0.02,
    segCapacity: 0.05,
    shoreExchange: 3.0,
    bedExchange: 0.12,
    barHeight: 0.03,
    bankDrift: 1.4,
    bankUndercut: 0.022,
});
function mulberry32(seed) {
    let a = seed | 0;
    return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
/**
 * Width of the magnetic halo around a brush of radius r.  It scales with the
 * brush so that a channel drawn with it is never dragged shut on a turn.
 */
export function haloWidth(r) {
    return Math.max(8, 0.6 * r);
}
function unlink(arr, v) {
    const i = arr.indexOf(v);
    if (i >= 0) {
        arr[i] = arr[arr.length - 1];
        arr.pop();
    }
}
export class Sim {
    constructor(W, H, params, seed = 1) {
        this.margin = 12;
        // ---- nodes
        this.nx = [];
        this.ny = [];
        this.nwall = [];
        this.nalive = [];
        this.npinned = [];
        this.pinX = [];
        this.pinY = [];
        this.adj = [];
        this.freeNodes = [];
        // ---- edges
        this.ea = [];
        this.eb = [];
        this.eL = [];
        this.eR = [];
        this.erest = [];
        this.ewall = [];
        this.ealive = [];
        this.esed = [];
        this.freeEdges = [];
        // ---- cells
        this.fgas = [];
        this.farea = [];
        this.fperim = [];
        this.fP = [];
        this.falive = [];
        this.fhue = [];
        this.fbloom = [];
        this.friver = [];
        this.freeFaces = [];
        // ---- scratch
        this.vx = new Float64Array(0);
        this.vy = new Float64Array(0);
        this.ex = new Float64Array(0);
        this.ey = new Float64Array(0);
        this.ux = new Float64Array(0);
        this.uy = new Float64Array(0);
        this.lx = new Float64Array(0);
        this.ly = new Float64Array(0);
        this.snx = new Float64Array(0);
        this.sny = new Float64Array(0);
        this.snw = new Float64Array(0);
        this.snf = new Float64Array(0);
        this.tTh = new Float64Array(16);
        this.tR = new Float64Array(16);
        this.tN = new Int32Array(16);
        this.gitems = new Int32Array(4096);
        this.gbox = new Int32Array(0);
        this.cand = [];
        // outputs of proj() / segDist2()
        this.px_ = 0;
        this.py_ = 0;
        this.nx_ = 0;
        this.ny_ = 0;
        this.t_ = 0;
        this.bloomTime = 0;
        this.bloomRate = 0;
        this.loopTopo = -1;
        this.loopCache = [];
        this.dirty = false;
        this.topo = 0;
        this.time = 0;
        this.brush = { x: 0, y: 0, tx: 0, ty: 0, r: 0, active: false };
        /** +1 add gas, -1 sink gas, 0 idle */
        this.gasMode = 0;
        this.hoverFace = -1;
        this.stats = { points: 0, cells: 0, junctions: 0 };
        this.particles = [];
        this.freeParticles = [];
        this.particleZoneRadius = 0;
        this.scene = "";
        this.map = null;
        this.erosion = null;
        this.banks = null;
        this.mapSeed = NaN;
        this.mapNoise = NaN;
        this.mapTilt = NaN;
        this.mapVersion = 0;
        this.riverSpawnX = 0;
        this.riverSpawnY = 0;
        this.riverCrownY = 0;
        this.riverSpawnHalfW = 0;
        this.riverFace = -1;
        this.spawnAccum = 0;
        this.particlesSpawned = 0;
        this.particlesRemoved = 0;
        this.riverReachedBottom = false;
        this.smoothAccum = 0;
        this.terrainScratch = { height: 0, ground: 0, delta: 0, gx: 0, gy: 0, mag: 0 };
        this.scanFaces = [];
        this.scanTops = [];
        this.scanLists = [];
        // ---------------------------------------------------------------- interface
        this.pointerInside = false;
        this.W = W;
        this.H = H;
        this.params = params;
        this.cx = W / 2;
        this.cy = H / 2;
        this.hx = W / 2 - this.margin;
        this.hy = H / 2 - this.margin;
        this.corner = Math.min(56, this.hx * 0.4, this.hy * 0.4);
        this.boxArea = 4 * this.hx * this.hy - (4 - Math.PI) * this.corner * this.corner;
        this.gcols = Math.ceil(W / GRID) + 1;
        this.grows = Math.ceil(H / GRID) + 1;
        this.gstart = new Int32Array(this.gcols * this.grows + 1);
        this.gcur = new Int32Array(this.gcols * this.grows);
        this.rng = mulberry32(seed);
    }
    // ------------------------------------------------------------------ storage
    addNode(x, y, wall = 0, pinned = false) {
        let i = this.freeNodes.pop();
        if (i === undefined) {
            i = this.nx.length;
            this.nx.push(x);
            this.ny.push(y);
            this.nwall.push(wall);
            this.nalive.push(1);
            this.npinned.push(pinned ? 1 : 0);
            this.pinX.push(x);
            this.pinY.push(y);
            this.adj.push([]);
        }
        else {
            this.nx[i] = x;
            this.ny[i] = y;
            this.nwall[i] = wall;
            this.nalive[i] = 1;
            this.npinned[i] = pinned ? 1 : 0;
            this.pinX[i] = x;
            this.pinY[i] = y;
            this.adj[i].length = 0;
        }
        if (this.scene === "banks" && this.banks)
            invalidatePrevNode(this.banks, i);
        this.topo++;
        return i;
    }
    removeNode(i) {
        if (this.scene === "banks" && this.banks)
            invalidatePrevNode(this.banks, i);
        this.nalive[i] = 0;
        this.npinned[i] = 0;
        this.adj[i].length = 0;
        this.freeNodes.push(i);
        this.topo++;
    }
    addEdge(a, b, L, R, wall, rest) {
        let e = this.freeEdges.pop();
        if (e === undefined) {
            e = this.ea.length;
            this.ea.push(a);
            this.eb.push(b);
            this.eL.push(L);
            this.eR.push(R);
            this.erest.push(rest);
            this.ewall.push(wall);
            this.ealive.push(1);
            this.esed.push(0);
        }
        else {
            this.ea[e] = a;
            this.eb[e] = b;
            this.eL[e] = L;
            this.eR[e] = R;
            this.erest[e] = rest;
            this.ewall[e] = wall;
            this.ealive[e] = 1;
            this.esed[e] = 0;
        }
        this.adj[a].push(e);
        this.adj[b].push(e);
        this.topo++;
        return e;
    }
    removeEdge(e) {
        if (this.scene === "banks" && this.esed[e] > 0)
            releaseEdgeSediment(this, e, -1);
        this.esed[e] = 0;
        unlink(this.adj[this.ea[e]], e);
        unlink(this.adj[this.eb[e]], e);
        this.ealive[e] = 0;
        this.freeEdges.push(e);
        this.topo++;
    }
    allocFace() {
        let f = this.freeFaces.pop();
        if (f === undefined) {
            f = this.fgas.length;
            this.fgas.push(0);
            this.farea.push(0);
            this.fperim.push(0);
            this.fP.push(1);
            this.falive.push(1);
            this.fhue.push(0);
            this.fbloom.push(0);
            this.friver.push(0);
        }
        else {
            this.fgas[f] = 0;
            this.farea[f] = 0;
            this.fperim[f] = 0;
            this.fP[f] = 1;
            this.falive[f] = 1;
            this.fbloom[f] = 0;
            this.friver[f] = 0;
        }
        return f;
    }
    findEdge(u, w) {
        const a = this.adj[u];
        for (let k = 0; k < a.length; k++) {
            const e = a[k];
            if (this.ea[e] === w || this.eb[e] === w)
                return e;
        }
        return -1;
    }
    ensureScratch(n) {
        if (this.vx.length >= n)
            return;
        const m = Math.ceil(n * 1.5) + 64;
        this.vx = new Float64Array(m);
        this.vy = new Float64Array(m);
        this.ex = new Float64Array(m);
        this.ey = new Float64Array(m);
        this.ux = new Float64Array(m);
        this.uy = new Float64Array(m);
        this.lx = new Float64Array(m);
        this.ly = new Float64Array(m);
        this.snx = new Float64Array(m);
        this.sny = new Float64Array(m);
        this.snw = new Float64Array(m);
        this.snf = new Float64Array(m);
    }
    // ------------------------------------------------------------------- border
    /**
     * Closest point on the rounded-rectangle border.  Returns the signed
     * distance (negative inside) and fills px_/py_ (point) and nx_/ny_
     * (outward normal).
     */
    proj(x, y) {
        const qx = x - this.cx;
        const qy = y - this.cy;
        const r = this.corner;
        const ix = this.hx - r;
        const iy = this.hy - r;
        const kx = qx < -ix ? -ix : qx > ix ? ix : qx;
        const ky = qy < -iy ? -iy : qy > iy ? iy : qy;
        const dx = qx - kx;
        const dy = qy - ky;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d > 1e-9) {
            const ux = dx / d;
            const uy = dy / d;
            this.nx_ = ux;
            this.ny_ = uy;
            this.px_ = this.cx + kx + ux * r;
            this.py_ = this.cy + ky + uy * r;
            return d - r;
        }
        const ax = ix - Math.abs(qx);
        const ay = iy - Math.abs(qy);
        if (ax < ay) {
            const s = qx < 0 ? -1 : 1;
            this.nx_ = s;
            this.ny_ = 0;
            this.px_ = this.cx + s * this.hx;
            this.py_ = y;
            return -(ax + r);
        }
        const s = qy < 0 ? -1 : 1;
        this.nx_ = 0;
        this.ny_ = s;
        this.px_ = x;
        this.py_ = this.cy + s * this.hy;
        return -(ay + r);
    }
    /** signed distance to the border, negative inside */
    borderDistance(x, y) {
        return this.proj(x, y);
    }
    buildWall() {
        const r = this.corner;
        const x0 = this.cx - this.hx;
        const x1 = this.cx + this.hx;
        const y0 = this.cy - this.hy;
        const y1 = this.cy + this.hy;
        const sx = 2 * (this.hx - r);
        const sy = 2 * (this.hy - r);
        const arc = (Math.PI * r) / 2;
        const per = 2 * sx + 2 * sy + 4 * arc;
        const n = Math.max(16, Math.round(per / H_TARGET));
        const ids = [];
        for (let i = 0; i < n; i++) {
            let s = (i / n) * per;
            let x;
            let y;
            if (s < sx) {
                x = x0 + r + s;
                y = y0;
            }
            else if ((s -= sx) < arc) {
                const a = -Math.PI / 2 + s / r;
                x = x1 - r + Math.cos(a) * r;
                y = y0 + r + Math.sin(a) * r;
            }
            else if ((s -= arc) < sy) {
                x = x1;
                y = y0 + r + s;
            }
            else if ((s -= sy) < arc) {
                const a = s / r;
                x = x1 - r + Math.cos(a) * r;
                y = y1 - r + Math.sin(a) * r;
            }
            else if ((s -= arc) < sx) {
                x = x1 - r - s;
                y = y1;
            }
            else if ((s -= sx) < arc) {
                const a = Math.PI / 2 + s / r;
                x = x0 + r + Math.cos(a) * r;
                y = y1 - r + Math.sin(a) * r;
            }
            else if ((s -= arc) < sy) {
                x = x0;
                y = y1 - r - s;
            }
            else {
                s -= sy;
                const a = Math.PI + s / r;
                x = x0 + r + Math.cos(a) * r;
                y = y0 + r + Math.sin(a) * r;
            }
            ids.push(this.addNode(x, y, 1));
        }
        for (let i = 0; i < n; i++)
            this.addEdge(ids[i], ids[(i + 1) % n], -2, -2, 1, 0);
    }
    // ------------------------------------------------------------------- scenes
    addLoop(cx, cy, r, L = -2, R = -2, pinTop = false, pinCount = 3) {
        const n = Math.max(6, Math.round((TWO_PI * r) / H_TARGET));
        const phase = pinTop ? -Math.PI / 2 : this.rng() * TWO_PI;
        const half = (pinCount - 1) >> 1;
        const ids = [];
        for (let i = 0; i < n; i++) {
            const a = phase + (i / n) * TWO_PI;
            const pinned = pinTop && (i <= half || i >= n - half);
            ids.push(this.addNode(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0, pinned));
        }
        const len = 2 * r * Math.sin(Math.PI / n);
        for (let i = 0; i < n; i++)
            this.addEdge(ids[i], ids[(i + 1) % n], L, R, 0, len);
        return 0.5 * n * r * r * Math.sin(TWO_PI / n);
    }
    addWave(fn) {
        const xa = this.cx - this.hx;
        const xb = this.cx + this.hx;
        const n = Math.ceil((xb - xa) / 9);
        let prev = -1;
        for (let i = 0; i <= n; i++) {
            const x = xa + ((xb - xa) * i) / n;
            const id = this.addNode(x, fn(x));
            if (prev >= 0) {
                const len = Math.hypot(this.nx[id] - this.nx[prev], this.ny[id] - this.ny[prev]);
                this.addEdge(prev, id, -2, -2, 0, len);
            }
            prev = id;
        }
    }
    scatter(count, rmin, rmax, waves) {
        const placed = [];
        let tries = 0;
        while (placed.length < count && tries++ < 6000) {
            const r = rmin + (rmax - rmin) * Math.pow(this.rng(), 1.7);
            const x = this.cx + (this.rng() * 2 - 1) * (this.hx - r - 14);
            const y = this.cy + (this.rng() * 2 - 1) * (this.hy - r - 14);
            if (this.proj(x, y) > -(r + 14))
                continue;
            let ok = true;
            for (const c of placed) {
                if (Math.hypot(c.x - x, c.y - y) < c.r + r + 12) {
                    ok = false;
                    break;
                }
            }
            if (!ok)
                continue;
            const rr = (r + 13) * (r + 13);
            for (const fn of waves) {
                for (let xs = x - r - 14; xs <= x + r + 14 && ok; xs += 5) {
                    const dy = fn(xs) - y;
                    if ((xs - x) * (xs - x) + dy * dy < rr)
                        ok = false;
                }
            }
            if (!ok)
                continue;
            placed.push({ x, y, r });
            this.addLoop(x, y, r);
        }
    }
    spawnParticles(zoneRadius) {
        this.particles.length = 0;
        const face = this.locate(this.cx, this.cy);
        if (face < 0)
            return;
        const count = Math.max(18, Math.round(28 * (this.boxArea / 1_200_000)));
        for (let i = 0; i < count; i++) {
            const radius = 3.2 + this.rng() * 1.4;
            const maxR = Math.max(1, zoneRadius - radius - 18);
            let x = this.cx;
            let y = this.cy;
            for (let attempt = 0; attempt < 20; attempt++) {
                const angle = this.rng() * TWO_PI;
                const distance = Math.sqrt(this.rng()) * maxR;
                x = this.cx + Math.cos(angle) * distance;
                y = this.cy + Math.sin(angle) * distance;
                if (this.locate(x, y) === face)
                    break;
            }
            const heading = this.rng() * TWO_PI;
            const speed = 65 + this.rng() * 95;
            this.particles.push({
                x,
                y,
                previousX: x,
                previousY: y,
                vx: Math.cos(heading) * speed,
                vy: Math.sin(heading) * speed,
                radius,
                face,
            });
        }
    }
    syncTerrain(force = false) {
        const P = this.params;
        const seed = Math.round(P.terrainSeed);
        const noise = P.noise > 0 ? P.noise : 0;
        const tilt = P.tilt > 0 ? P.tilt : 0;
        if (!this.map) {
            this.map = MAP.create(RIVER_DEPTH);
            this.mapSeed = NaN;
            this.mapNoise = NaN;
            this.mapTilt = NaN;
        }
        let changed = false;
        let regenerated = false;
        if (force || seed !== this.mapSeed || noise !== this.mapNoise) {
            MAP.generate(this.map, seed, noise);
            this.mapSeed = seed;
            this.mapNoise = noise;
            changed = true;
            regenerated = true;
        }
        if (isErosionScene(this.scene)) {
            if (!this.erosion) {
                this.erosion = createErosion(this.map.nx, this.map.ny);
                regenerated = true;
            }
            if (this.scene === "banks" && !this.banks) {
                this.banks = createBanks();
            }
            if (regenerated) {
                resetErosionBaseline(this.erosion, this.map);
                // preserve ledger closure if terrain seed/noise is changed while particles or banks hold sediment
                for (let i = 0; i < this.particles.length; i++)
                    this.erosion.input += this.particles[i].sediment || 0;
                if (this.scene === "banks") {
                    for (let e = 0; e < this.ealive.length; e++)
                        if (this.ealive[e] && !this.ewall[e])
                            this.erosion.input += this.esed[e] || 0;
                }
            }
        }
        if (tilt !== this.mapTilt) {
            this.map.tilt = tilt;
            this.mapTilt = tilt;
            changed = true;
        }
        if (changed)
            this.mapVersion++;
        return this.map;
    }
    sampleTerrain(x, y, out) {
        const map = this.map;
        if (!map) {
            out.height = 0;
            out.ground = 0;
            out.delta = 0;
            out.gx = 0;
            out.gy = 0;
            out.mag = 0;
            return out;
        }
        const x0 = this.cx - this.hx;
        const y0 = this.cy - this.hy;
        const mx = ((x - x0) / (2 * this.hx)) * (map.nx - 1);
        const my = ((y - y0) / (2 * this.hy)) * (map.ny - 1);
        const cx = mx < 0 ? 0 : mx > map.nx - 1 ? map.nx - 1 : mx;
        const cy = my < 0 ? 0 : my > map.ny - 1 ? map.ny - 1 : my;
        const ix = Math.floor(cx);
        const iy = Math.floor(cy);
        const ix1 = ix < map.nx - 1 ? ix + 1 : ix;
        const iy1 = iy < map.ny - 1 ? iy + 1 : iy;
        const fx = cx - ix;
        const fy = cy - iy;
        const h = map.heights;
        const i00 = ix + iy * map.nx;
        const h0 = h[i00] + (h[ix1 + iy * map.nx] - h[i00]) * fx;
        const h1 = h[ix + iy1 * map.nx] + (h[ix1 + iy1 * map.nx] - h[ix + iy1 * map.nx]) * fx;
        out.height = h0 + (h1 - h0) * fy;
        if (isErosionScene(this.scene) && this.erosion) {
            const ih = this.erosion.initialHeights;
            const d0 = ih[i00] + (ih[ix1 + iy * map.nx] - ih[i00]) * fx;
            const d1 = ih[ix + iy1 * map.nx] + (ih[ix1 + iy1 * map.nx] - ih[ix + iy1 * map.nx]) * fx;
            out.delta = out.height - (d0 + (d1 - d0) * fy);
        }
        else {
            out.delta = 0;
        }
        out.ground = MAP.sampleGround(map, cx, cy);
        const sx = cx < 0.5 ? 0.5 : cx > map.nx - 1.5 ? map.nx - 1.5 : cx;
        const sy = cy < 0.5 ? 0.5 : cy > map.ny - 1.5 ? map.ny - 1.5 : cy;
        const gx = MAP.sampleGround(map, sx + 0.5, sy) - MAP.sampleGround(map, sx - 0.5, sy);
        const gy = MAP.sampleGround(map, sx, sy + 0.5) - MAP.sampleGround(map, sx, sy - 0.5);
        out.gx = gx;
        out.gy = gy;
        out.mag = Math.hypot(gx, gy);
        return out;
    }
    recycleParticle(index) {
        const parts = this.particles;
        const last = parts.length - 1;
        const dead = parts[index];
        if (isErosionScene(this.scene) && this.erosion && dead.sediment > 0)
            this.erosion.exported += dead.sediment;
        dead.sediment = 0;
        if (index !== last)
            parts[index] = parts[last];
        parts.pop();
        if (this.freeParticles.length < 400)
            this.freeParticles.push(dead);
        this.particlesRemoved++;
    }
    spawnRiverParticle(yOffset = 0) {
        const P = this.params;
        const spread = Math.min(P.spawnSpread, Math.max(2, this.riverSpawnHalfW - 4));
        let x = this.riverSpawnX;
        let y = this.riverSpawnY + yOffset;
        let face = -1;
        for (let attempt = 0; attempt < 8; attempt++) {
            const k = attempt < 4 ? 1 : attempt < 6 ? 0.45 : 0;
            const tx = this.riverSpawnX + (this.rng() * 2 - 1) * spread * k;
            const ty = attempt === 7
                ? this.riverCrownY + 5 + yOffset
                : this.riverSpawnY + yOffset + this.rng() * 5;
            const f = this.locate(tx, ty);
            if (f >= 0 && this.friver[f]) {
                x = tx;
                y = ty;
                face = f;
                break;
            }
        }
        if (face < 0)
            return false;
        const maxP = Math.max(10, Math.round(P.maxParticles));
        while (this.particles.length >= maxP) {
            let oldest = 0;
            let minBorn = this.particles[0].born;
            for (let i = 1; i < this.particles.length; i++) {
                if (this.particles[i].born < minBorn) {
                    minBorn = this.particles[i].born;
                    oldest = i;
                }
            }
            this.recycleParticle(oldest);
        }
        const t = this.terrainScratch;
        this.sampleTerrain(x, y, t);
        const gScale = P.riverGravity * RIVER_SLOPE_SCALE * 0.35;
        const vx = -t.gx * gScale + (this.rng() * 2 - 1) * 14;
        const vy = Math.max(45, -t.gy * gScale) + this.rng() * 20;
        const radius = 3.2 + this.rng() * 0.7;
        const p = this.freeParticles.pop() || {};
        p.x = x;
        p.y = y;
        p.previousX = x;
        p.previousY = y;
        p.vx = vx;
        p.vy = vy;
        p.radius = radius;
        p.face = face;
        p.born = ++this.particlesSpawned;
        p.bend = 0;
        p.bankX = 0;
        p.bankY = 0;
        p.bankW = 0;
        if (isErosionScene(this.scene) && this.erosion) {
            const sed = Math.max(0, P.sourceSediment) * Math.max(0, P.sedimentCapacity) * 0.56;
            p.sediment = sed;
            this.erosion.input += sed;
        }
        else {
            p.sediment = 0;
        }
        this.particles.push(p);
        return true;
    }
    spawnRiverParticles(dt) {
        const rate = this.params.spawnRate;
        if (!(rate > 0))
            return;
        this.spawnAccum += rate * dt;
        let guard = 0;
        while (this.spawnAccum >= 1 && guard++ < 4) {
            this.spawnAccum -= 1;
            this.spawnRiverParticle(0);
        }
        if (this.spawnAccum > 2)
            this.spawnAccum = 2;
    }
    advanceRiverParticles(dt, checkFace, isErosion = false, frameEl = 0, isBanks = false) {
        const parts = this.particles;
        const n = parts.length;
        if (n === 0)
            return;
        const P = this.params;
        const gScale = P.riverGravity * RIVER_SLOPE_SCALE;
        const inertia = P.inertia;
        const alpha = inertia > 1e-4 ? 1 - Math.exp(-dt / inertia) : 1;
        const bounce = P.bounce;
        const maxSpeed = P.maxSpeed;
        const spread = P.particleSpread;
        const bendDecay = isErosion ? Math.exp(-dt * 4) : 0;
        const invMaxSpeed = 1 / Math.max(1, maxSpeed);
        const er = isErosion ? this.erosion : null;
        const t = this.terrainScratch;
        // soft pairwise spacing gives the stream finite width that grows with discharge
        if (spread > 0 && n > 1) {
            const range = isBanks ? BANKS_SPREAD_RANGE : RIVER_SPREAD_RANGE;
            const range2 = range * range;
            const kdt = spread * dt;
            for (let i = 0; i < n; i++) {
                const a = parts[i];
                for (let j = i + 1; j < n; j++) {
                    const b = parts[j];
                    const dx = b.x - a.x;
                    if (dx >= range || dx <= -range)
                        continue;
                    const dy = b.y - a.y;
                    if (dy >= range || dy <= -range)
                        continue;
                    const d2 = dx * dx + dy * dy;
                    if (d2 >= range2 || d2 < 1e-9)
                        continue;
                    const d = Math.sqrt(d2);
                    const f = (kdt * (1 - d / range)) / d;
                    const fx = dx * f;
                    const fy = dy * f;
                    a.vx -= fx;
                    a.vy -= fy;
                    b.vx += fx;
                    b.vy += fy;
                }
            }
        }
        const x0 = this.cx - this.hx;
        const x1 = this.cx + this.hx;
        const y0 = this.cy - this.hy;
        const y1 = this.cy + this.hy;
        const br = this.brush;
        const brR = br.r;
        const cornerY = y1 - this.corner;
        for (let i = parts.length - 1; i >= 0; i--) {
            const p = parts[i];
            p.previousX = p.x;
            p.previousY = p.y;
            const prevVx = p.vx;
            const prevVy = p.vy;
            const prevSpeed = isErosion ? Math.hypot(prevVx, prevVy) : 0;
            this.sampleTerrain(p.x, p.y, t);
            const tvx = -t.gx * gScale;
            const tvy = -t.gy * gScale;
            p.vx += (tvx - p.vx) * alpha;
            p.vy += (tvy - p.vy) * alpha;
            const sp2 = p.vx * p.vx + p.vy * p.vy;
            if (sp2 > maxSpeed * maxSpeed) {
                const s = maxSpeed / Math.sqrt(sp2);
                p.vx *= s;
                p.vy *= s;
            }
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            if (brR > 0.5) {
                const dx = p.x - br.x;
                const dy = p.y - br.y;
                const minD = brR + p.radius + 0.5;
                const d2 = dx * dx + dy * dy;
                if (d2 < minD * minD && d2 > 1e-9) {
                    const d = Math.sqrt(d2);
                    const nx = dx / d;
                    const ny = dy / d;
                    p.x = br.x + nx * minD;
                    p.y = br.y + ny * minD;
                    const vn = p.vx * nx + p.vy * ny;
                    if (vn < 0) {
                        p.vx -= (1 + bounce) * vn * nx;
                        p.vy -= (1 + bounce) * vn * ny;
                    }
                }
            }
            this.resolveParticleContact(p, p.previousX, p.previousY, 1 + bounce, isErosion, invMaxSpeed, isBanks);
            if (er) {
                const curSpeed = Math.hypot(p.vx, p.vy);
                if (!isBanks) {
                    if (prevSpeed > 6 && curSpeed > 6) {
                        const turn = (prevVx * p.vy - prevVy * p.vx) / (prevSpeed * curSpeed);
                        const nextBend = p.bend * bendDecay + turn * 2.2;
                        p.bend = nextBend < -1 ? -1 : nextBend > 1 ? 1 : nextBend;
                    }
                    else {
                        p.bend *= bendDecay;
                    }
                }
                if (checkFace && frameEl > 0) {
                    if (isBanks) {
                        exchangeBedParticle(er, this, p, curSpeed, frameEl);
                    }
                    else {
                        const scale = dt / frameEl;
                        p.bankW *= scale;
                        exchangeParticle(er, this, p, prevSpeed > curSpeed ? prevSpeed : curSpeed, frameEl);
                    }
                    p.bankX = 0;
                    p.bankY = 0;
                    p.bankW = 0;
                }
            }
            // remove particles that reach the open bottom drain once the film welds to the border
            if (p.y >= y1 - p.radius - 2.4) {
                this.riverReachedBottom = true;
                this.recycleParticle(i);
                continue;
            }
            if (p.y >= cornerY && this.proj(p.x, p.y) > -p.radius - 1.5) {
                if (this.ny_ > 0.35) {
                    this.riverReachedBottom = true;
                    this.recycleParticle(i);
                    continue;
                }
                p.x = this.px_ - this.nx_ * (p.radius + 1.5);
                p.y = this.py_ - this.ny_ * (p.radius + 1.5);
                const vn = p.vx * this.nx_ + p.vy * this.ny_;
                if (vn > 0) {
                    p.vx -= (1 + bounce) * vn * this.nx_;
                    p.vy -= (1 + bounce) * vn * this.ny_;
                }
            }
            if (p.x < x0 + p.radius + 0.5) {
                p.x = x0 + p.radius + 0.5;
                if (p.vx < 0)
                    p.vx = -p.vx * bounce;
            }
            else if (p.x > x1 - p.radius - 0.5) {
                p.x = x1 - p.radius - 0.5;
                if (p.vx > 0)
                    p.vx = -p.vx * bounce;
            }
            if (p.y < y0 + p.radius + 0.5) {
                p.y = y0 + p.radius + 0.5;
                if (p.vy < 0)
                    p.vy = -p.vy * bounce;
            }
            if (checkFace || !(p.face >= 0 && this.falive[p.face] && this.friver[p.face])) {
                const face = this.locate(p.x, p.y);
                if (face >= 0 && this.friver[face]) {
                    p.face = face;
                    // let tiny disconnected oxbow puddles evaporate smoothly instead of holding immortal blisters open
                    if (er && this.riverFace >= 0 && face !== this.riverFace && this.farea[face] < 2600 && ((p.born + ((this.time * 60) | 0)) & (isBanks ? 3 : 15)) === 0) {
                        this.recycleParticle(i);
                    }
                }
                else if (!(p.face >= 0 && this.falive[p.face] && this.friver[p.face])) {
                    // dried-up puddle popped after pinching off from the main channel
                    this.recycleParticle(i);
                }
            }
        }
    }
    applyRiverShrink(vx, vy, isBanks = false) {
        const shrink = this.params.shrinkSpeed;
        if (!(shrink > 0))
            return;
        const { nx, ny, nalive, nwall, npinned, ea, eb, eL, eR, ealive, ewall, friver, snx, sny, snw, snf } = this;
        const nN = nx.length;
        snx.fill(0, 0, nN);
        sny.fill(0, 0, nN);
        if (isBanks) {
            snw.fill(0, 0, nN);
            snf.fill(0, 0, nN);
        }
        const nE = ea.length;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e] || ewall[e])
                continue;
            const L = eL[e];
            const R = eR[e];
            const rL = L >= 0 && friver[L] === 1;
            const rR = R >= 0 && friver[R] === 1;
            if (rL === rR)
                continue;
            const a = ea[e];
            const b = eb[e];
            const dx = nx[b] - nx[a];
            const dy = ny[b] - ny[a];
            // (-dy, dx) points into eL; weighting by segment length gives smooth vertex normals
            const s = rL ? 1 : -1;
            const ix = -dy * s;
            const iy = dx * s;
            snx[a] += ix;
            sny[a] += iy;
            snx[b] += ix;
            sny[b] += iy;
            if (isBanks) {
                const len = Math.hypot(dx, dy);
                const sf = edgeShrinkFactor(this, e, rL ? L : R);
                snw[a] += len;
                snf[a] += len * sf;
                snw[b] += len;
                snf[b] += len * sf;
            }
        }
        const sx = this.riverSpawnX;
        const sy = this.riverCrownY + 6;
        const protectR = Math.max(18, this.riverSpawnHalfW * 1.15);
        const protectR2 = protectR * protectR;
        for (let i = 0; i < nN; i++) {
            if (!nalive[i] || nwall[i] || npinned[i])
                continue;
            const ix = snx[i];
            const iy = sny[i];
            const m = Math.hypot(ix, iy);
            if (!(m > 1e-6))
                continue;
            const dx = nx[i] - sx;
            const dy = ny[i] - sy;
            const d2 = dx * dx + dy * dy;
            const taper = d2 < protectR2 ? Math.sqrt(d2) / protectR : 1;
            const gate = isBanks && snw[i] > 1e-6 ? snf[i] / snw[i] : 1;
            const k = (shrink * taper * gate) / m;
            vx[i] += ix * k;
            vy[i] += iy * k;
        }
    }
    applyRiverParticleForces(ux, uy, isErosion = false, isBanks = false) {
        const parts = this.particles;
        const nP = parts.length;
        if (nP === 0)
            return;
        const wallPush = this.params.wallPush;
        const { nx, ny, nalive, nwall, npinned } = this;
        const nN = nx.length;
        if (isBanks)
            flushHitPush(this.banks, ux, uy, nN);
        if (!(wallPush > 0))
            return;
        const resist = isErosion ? this.params.bankResistance : 0;
        const band = isBanks ? BANKS_PUSH_BAND : RIVER_PUSH_BAND;
        const invBand = 1 / band;
        for (let q = 0; q < nP; q++) {
            const p = parts[q];
            const px = p.x;
            const py = p.y;
            const pvx = p.vx;
            const pvy = p.vy;
            const pr = p.radius;
            const reach = pr + band;
            const reach2 = reach * reach;
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || nwall[i] || npinned[i])
                    continue;
                let dx = nx[i] - px;
                if (dx >= reach || dx <= -reach)
                    continue;
                let dy = ny[i] - py;
                if (dy >= reach || dy <= -reach)
                    continue;
                const d2 = dx * dx + dy * dy;
                if (d2 >= reach2)
                    continue;
                let d = Math.sqrt(d2);
                if (d < 1e-6) {
                    dx = 0;
                    dy = 1;
                    d = 1;
                }
                const invD = 1 / d;
                const dirX = dx * invD;
                const dirY = dy * invD;
                const w = d > pr ? 1 - (d - pr) * invBand : 1;
                const w2 = w * w;
                const approach = dirX * pvx + dirY * pvy;
                const push = wallPush + (approach > 0 ? approach * RIVER_IMPACT_GAIN : 0);
                let mob = 1;
                if (isErosion) {
                    const mobGate = isBanks ? 0.05 : 0.2;
                    mob = resist > 0 && w > mobGate ? bankMobility(this, nx[i], ny[i], dirX, dirY, resist) : 1;
                    if (isBanks) {
                        if (w > mobGate)
                            mob = Math.max(0.06, mob * nodeLoadMobility(this, i));
                        addNodePressure(this.banks, this, i, w2 * (0.05 + (approach > 0 ? approach * 0.0018 : 0)));
                    }
                    else {
                        // leaning into a hill-resisted bank focuses particle erosion outward into that hill
                        const focus = w2 * (0.35 + 1.15 * (1 - mob));
                        p.bankX += dirX * focus;
                        p.bankY += dirY * focus;
                        p.bankW += focus;
                    }
                }
                const strength = (isBanks ? push * 0.62 : push) * w2 * mob;
                ux[i] += dirX * strength;
                uy[i] += dirY * strength;
            }
        }
    }
    advanceParticles(dt) {
        if (this.particles.length === 0)
            return;
        const gravity = this.params.gravity ? 230 : 0;
        const airDrag = Math.exp(-0.025 * dt);
        for (const particle of this.particles) {
            particle.previousX = particle.x;
            particle.previousY = particle.y;
            particle.vy += gravity * dt;
            particle.vx *= airDrag;
            particle.vy *= airDrag;
            const speed = Math.hypot(particle.vx, particle.vy);
            if (speed > 230) {
                const scale = 230 / speed;
                particle.vx *= scale;
                particle.vy *= scale;
            }
            particle.x += particle.vx * dt;
            particle.y += particle.vy * dt;
            this.resolveParticleContact(particle, particle.previousX, particle.previousY);
            const face = this.locate(particle.x, particle.y);
            if (face >= 0)
                particle.face = face;
        }
    }
    /**
     * Alive non-wall edges bordering a cell, ascending — a particle only ever
     * touches its own cell's films, so the scan skips the rest of the world.
     * topo stamps the membership: any split/merge/pop bumps it and rebuilds.
     */
    filmScan(face) {
        const faces = this.scanFaces;
        const tops = this.scanTops;
        const lists = this.scanLists;
        let i = faces.indexOf(face);
        if (i < 0) {
            i = faces.length;
            faces.push(face);
            tops.push(-1);
            lists.push([]);
        }
        if (tops[i] !== this.topo) {
            const list = lists[i];
            list.length = 0;
            const { ea, eL, eR, ealive, ewall } = this;
            const all = !(face >= 0 && this.falive[face]);
            for (let e = 0; e < ea.length; e++) {
                if (!ealive[e] || ewall[e])
                    continue;
                if (!all && eL[e] !== face && eR[e] !== face)
                    continue;
                list.push(e);
            }
            tops[i] = this.topo;
        }
        return lists[i];
    }
    resolveParticleContact(particle, fromX, fromY, bounceFactor = 1.86, recordBank = false, invMaxSpeed = 0, isBanks = false) {
        const { nx, ny, ea, eb, eL, eR } = this;
        const radius = particle.radius + 0.2;
        const radius2 = radius * radius;
        for (let pass = 0; pass < 3; pass++) {
            let bestEdge = -1;
            let bestX = 0;
            let bestY = 0;
            let bestT = 0.5;
            let bestD2 = radius2;
            const scan = this.filmScan(particle.face);
            for (let k = 0; k < scan.length; k++) {
                const e = scan[k];
                const a = ea[e];
                const b = eb[e];
                const dx = nx[b] - nx[a];
                const dy = ny[b] - ny[a];
                const len2 = dx * dx + dy * dy;
                if (len2 < 1e-9)
                    continue;
                let t = ((particle.x - nx[a]) * dx + (particle.y - ny[a]) * dy) / len2;
                t = Math.max(0, Math.min(1, t));
                const qx = nx[a] + dx * t;
                const qy = ny[a] + dy * t;
                const ox = particle.x - qx;
                const oy = particle.y - qy;
                const d2 = ox * ox + oy * oy;
                if (d2 < bestD2) {
                    bestD2 = d2;
                    bestEdge = e;
                    bestX = qx;
                    bestY = qy;
                    bestT = t;
                }
            }
            if (bestEdge < 0)
                return;
            const a = ea[bestEdge];
            const b = eb[bestEdge];
            const dx = nx[b] - nx[a];
            const dy = ny[b] - ny[a];
            const len = Math.hypot(dx, dy);
            if (len < 1e-9)
                return;
            let side;
            if (particle.face >= 0 && eL[bestEdge] === particle.face)
                side = 1;
            else if (particle.face >= 0 && eR[bestEdge] === particle.face)
                side = -1;
            else {
                const cross = dx * (fromY - ny[a]) - dy * (fromX - nx[a]);
                if (Math.abs(cross) > 1e-6)
                    side = cross > 0 ? 1 : -1;
                else {
                    const leftX = -dy / len;
                    const leftY = dx / len;
                    side = particle.vx * leftX + particle.vy * leftY <= 0 ? 1 : -1;
                }
            }
            const normalX = (-dy / len) * side;
            const normalY = (dx / len) * side;
            const separation = (particle.x - bestX) * normalX + (particle.y - bestY) * normalY;
            if (separation < radius) {
                const correction = radius - separation + 0.05;
                particle.x += normalX * correction;
                particle.y += normalY * correction;
            }
            const normalSpeed = particle.vx * normalX + particle.vy * normalY;
            if (normalSpeed < 0) {
                if (isBanks) {
                    exchangeParticleHit(this.banks, this, particle, bestEdge, Math.hypot(particle.vx, particle.vy), normalSpeed);
                    const pushMag = this.params.wallPush * 1.25 + (-normalSpeed) * 3.0;
                    recordHitPush(this.banks, this, bestEdge, bestT, -normalX, -normalY, pushMag);
                }
                else if (recordBank) {
                    const imp = 0.5 + (-normalSpeed) * invMaxSpeed;
                    particle.bankX -= normalX * imp;
                    particle.bankY -= normalY * imp;
                    particle.bankW += imp;
                }
                const bounce = bounceFactor * normalSpeed;
                particle.vx -= bounce * normalX;
                particle.vy -= bounce * normalY;
            }
            fromX = particle.x;
            fromY = particle.y;
        }
    }
    reset(scene) {
        this.scene = scene;
        this.nx.length = this.ny.length = this.nwall.length = this.nalive.length = 0;
        this.npinned.length = this.pinX.length = this.pinY.length = 0;
        this.adj.length = 0;
        this.freeNodes.length = 0;
        this.particles.length = 0;
        this.freeParticles.length = 0;
        this.particleZoneRadius = 0;
        this.riverFace = -1;
        this.spawnAccum = 0;
        this.particlesSpawned = 0;
        this.particlesRemoved = 0;
        this.riverReachedBottom = false;
        this.smoothAccum = 0;
        this.scanFaces.length = this.scanTops.length = this.scanLists.length = 0;
        this.ea.length = this.eb.length = this.eL.length = this.eR.length = 0;
        this.erest.length = this.ewall.length = this.ealive.length = this.esed.length = 0;
        this.freeEdges.length = 0;
        this.fgas.length = this.farea.length = this.fperim.length = this.fP.length = 0;
        this.falive.length = this.fhue.length = this.fbloom.length = this.friver.length = 0;
        this.freeFaces.length = 0;
        this.time = 0;
        this.gasMode = 0;
        this.hoverFace = -1;
        this.brush.r = 0;
        this.corner = isRiverScene(scene)
            ? Math.min(RIVER_CORNER, this.hx * 0.25, this.hy * 0.25)
            : Math.min(56, this.hx * 0.4, this.hy * 0.4);
        this.boxArea = 4 * this.hx * this.hy - (4 - Math.PI) * this.corner * this.corner;
        this.buildWall();
        const rng = this.rng;
        const scale = this.boxArea / 1.2e6;
        this.bloomTime = 1.2;
        this.bloomRate = 0.2;
        if (scene === "strata") {
            const mk = (y0, amp) => {
                const l1 = 300 + rng() * 240;
                const l2 = 130 + rng() * 80;
                const p1 = rng() * TWO_PI;
                const p2 = rng() * TWO_PI;
                return (x) => y0 + amp * Math.sin((TWO_PI * x) / l1 + p1) + amp * 0.28 * Math.sin((TWO_PI * x) / l2 + p2);
            };
            const waves = [mk(this.H * 0.36, this.H * 0.03), mk(this.H * 0.68, this.H * 0.034)];
            for (const w of waves)
                this.addWave(w);
            const k = Math.min(1, 0.45 + 0.55 * scale);
            this.scatter(Math.max(8, Math.round(12 * scale)), 20, 74 * k, waves);
        }
        else if (scene === "drift") {
            const k = Math.min(1, 0.45 + 0.55 * scale);
            this.scatter(Math.max(10, Math.round(18 * scale)), 20, 104 * k, []);
        }
        else if (scene === "foam") {
            const rho = 48;
            const pitch = 2 * rho + 12;
            const rowH = pitch * 0.866;
            const x0 = this.cx - this.hx;
            const y0 = this.cy - this.hy;
            for (let row = 0; y0 + rho + row * rowH < this.cy + this.hy; row++) {
                for (let col = 0; x0 + col * pitch < this.cx + this.hx; col++) {
                    const x = x0 + rho + 10 + col * pitch + (row % 2 ? pitch / 2 : 0) + (rng() - 0.5) * 5;
                    const y = y0 + rho + 10 + row * rowH + (rng() - 0.5) * 5;
                    const r = rho * (0.72 + 0.28 * rng());
                    if (this.proj(x, y) < -(r + 8))
                        this.addLoop(x, y, r);
                }
            }
            this.bloomTime = 3.2;
            this.bloomRate = 0.75;
        }
        else if (scene === "particles") {
            this.particleZoneRadius = Math.min(this.hx, this.hy) * 0.62;
            this.addLoop(this.cx, this.cy, this.particleZoneRadius, -2, -2, true);
        }
        else if (isRiverScene(scene)) {
            this.syncTerrain(true);
            const r = Math.min(this.hx * 0.52, this.hy * 0.24);
            const crownY = this.cy - this.hy + Math.max(36, 2 * this.hy * 0.08);
            const pinCount = 5;
            this.particleZoneRadius = r;
            this.riverCrownY = crownY;
            this.riverSpawnX = this.cx;
            this.riverSpawnY = crownY + 13;
            this.riverSpawnHalfW = ((pinCount - 1) * H_TARGET) * 0.5;
            this.addLoop(this.cx, crownY + r, r, -2, -2, true, pinCount);
            this.bloomTime = 0;
            this.bloomRate = 0;
        }
        else {
            this.addLoop(this.cx, this.cy, Math.min(70, this.hy * 0.3));
        }
        this.collide();
        this.rebuildFaces();
        if (scene === "particles")
            this.spawnParticles(this.particleZoneRadius);
        else if (isRiverScene(scene)) {
            const rf = this.locate(this.riverSpawnX, this.riverCrownY + this.particleZoneRadius);
            if (rf >= 0) {
                this.friver[rf] = 1;
                this.riverFace = rf;
            }
            for (let i = 0; i < 10; i++)
                this.spawnRiverParticle(i * 3);
            if (scene === "banks" && this.banks)
                resetBanks(this.banks, this);
        }
        // every enclosed bubble swells a little at start (a lot for foam)
        if (!isRiverScene(scene)) {
            for (let f = 0; f < this.fgas.length; f++) {
                if (this.falive[f] && this.farea[f] < 0.12 * this.boxArea)
                    this.fbloom[f] = 1;
            }
        }
        this.housekeeping(0);
    }
    // ----------------------------------------------------------------- geometry
    /** squared distance from (x,y) to segment a-b; parameter in t_ */
    segDist2(x, y, a, b) {
        const ax = this.nx[a];
        const ay = this.ny[a];
        const dx = this.nx[b] - ax;
        const dy = this.ny[b] - ay;
        const l2 = dx * dx + dy * dy;
        let t = l2 > 1e-12 ? ((x - ax) * dx + (y - ay) * dy) / l2 : 0;
        if (t < 0)
            t = 0;
        else if (t > 1)
            t = 1;
        this.t_ = t;
        const ox = ax + dx * t - x;
        const oy = ay + dy * t - y;
        return ox * ox + oy * oy;
    }
    /** cell containing a point, or -1 */
    locate(x, y) {
        const { nx, ny, ea, eb, eL, eR, ealive } = this;
        let bestX = Infinity;
        let best = -1;
        for (let e = 0; e < ea.length; e++) {
            if (!ealive[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            const ay = ny[a];
            const by = ny[b];
            if (ay > y === by > y)
                continue;
            const ax = nx[a];
            const bx = nx[b];
            const xc = ax + ((y - ay) / (by - ay)) * (bx - ax);
            if (xc > x && xc < bestX) {
                bestX = xc;
                const cr = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
                best = cr > 0 ? eL[e] : eR[e];
            }
        }
        return best >= 0 && this.falive[best] ? best : -1;
    }
    // ---------------------------------------------------------------- topology
    splitEdge(e, t, x, y) {
        const b = this.eb[e];
        const wall = this.ewall[e];
        if (wall) {
            this.proj(x, y);
            x = this.px_;
            y = this.py_;
        }
        const m = this.addNode(x, y, wall);
        unlink(this.adj[b], e);
        this.eb[e] = m;
        this.adj[m].push(e);
        const rest = this.erest[e];
        this.erest[e] = rest * t;
        const sed = this.esed[e];
        const e2 = this.addEdge(m, b, this.eL[e], this.eR[e], wall, rest * (1 - t));
        if (sed > 0) {
            const first = sed * t;
            this.esed[e] = first;
            this.esed[e2] = sed - first;
        }
        return m;
    }
    /** subdivide with a 4-point (cubic) midpoint so curves stay smooth */
    splitMid(e, len) {
        const { nx, ny, adj, nwall, ea, eb } = this;
        const a = ea[e];
        const b = eb[e];
        let mx = (nx[a] + nx[b]) / 2;
        let my = (ny[a] + ny[b]) / 2;
        if (!this.ewall[e]) {
            const bx = nx[b] - nx[a];
            const by = ny[b] - ny[a];
            let ox = 0;
            let oy = 0;
            if (!nwall[a] && adj[a].length === 2) {
                const e2 = adj[a][0] === e ? adj[a][1] : adj[a][0];
                const a2 = ea[e2] === a ? eb[e2] : ea[e2];
                ox += nx[a] - nx[a2];
                oy += ny[a] - ny[a2];
            }
            else {
                ox += bx;
                oy += by;
            }
            if (!nwall[b] && adj[b].length === 2) {
                const e2 = adj[b][0] === e ? adj[b][1] : adj[b][0];
                const b2 = ea[e2] === b ? eb[e2] : ea[e2];
                ox += nx[b] - nx[b2];
                oy += ny[b] - ny[b2];
            }
            else {
                ox -= bx;
                oy -= by;
            }
            ox /= 16;
            oy /= 16;
            const om = Math.sqrt(ox * ox + oy * oy);
            const lim = 0.2 * len;
            if (om > lim) {
                ox *= lim / om;
                oy *= lim / om;
            }
            mx += ox;
            my += oy;
        }
        this.splitEdge(e, 0.5, mx, my);
    }
    /**
     * Merge node q into node p.  Parallel edges that appear are fused, squeezing
     * out the cell that was between them.
     */
    mergeNodes(p, q) {
        const { nx, ny, ea, eb, eL, eR, erest, ewall, adj, npinned, pinX, pinY } = this;
        const px0 = nx[p];
        const py0 = ny[p];
        const qx0 = nx[q];
        const qy0 = ny[q];
        const dp = adj[p].length;
        const dq = adj[q].length;
        const wp = this.nwall[p];
        const wq = this.nwall[q];
        const pinned = npinned[p] || npinned[q];
        const pinnedX = npinned[p] ? pinX[p] : pinX[q];
        const pinnedY = npinned[p] ? pinY[p] : pinY[q];
        let X;
        let Y;
        if (pinned) {
            X = pinnedX;
            Y = pinnedY;
        }
        else if (wp && wq) {
            if (dp >= 3 && dq < 3) {
                X = px0;
                Y = py0;
            }
            else if (dq >= 3 && dp < 3) {
                X = qx0;
                Y = qy0;
            }
            else {
                X = (px0 + qx0) / 2;
                Y = (py0 + qy0) / 2;
            }
            this.proj(X, Y);
            X = this.px_;
            Y = this.py_;
        }
        else if (wp) {
            if (dp >= 3) {
                X = px0;
                Y = py0;
            }
            else {
                this.proj(qx0, qy0);
                X = this.px_;
                Y = this.py_;
            }
        }
        else if (wq) {
            if (dq >= 3) {
                X = qx0;
                Y = qy0;
            }
            else {
                this.proj(px0, py0);
                X = this.px_;
                Y = this.py_;
            }
        }
        else if (dp >= 3 && dq < 3) {
            X = px0;
            Y = py0;
        }
        else if (dq >= 3 && dp < 3) {
            X = qx0;
            Y = qy0;
        }
        else {
            X = (px0 + qx0) / 2;
            Y = (py0 + qy0) / 2;
        }
        let adjacent = false;
        const list = adj[q].slice();
        for (let k = 0; k < list.length; k++) {
            const e = list[k];
            const o = ea[e] === q ? eb[e] : ea[e];
            if (o === p) {
                this.removeEdge(e);
                adjacent = true;
                continue;
            }
            const e1 = this.findEdge(p, o);
            if (e1 >= 0) {
                // two films between the same pair of points: fuse them
                let L1, R1, L2, R2;
                if (ea[e1] === p) {
                    L1 = eL[e1];
                    R1 = eR[e1];
                }
                else {
                    L1 = eR[e1];
                    R1 = eL[e1];
                }
                if (ea[e] === q) {
                    L2 = eL[e];
                    R2 = eR[e];
                }
                else {
                    L2 = eR[e];
                    R2 = eL[e];
                }
                const s = (nx[o] - px0) * (qy0 - py0) - (ny[o] - py0) * (qx0 - px0);
                const L = s > 0 ? L2 : L1;
                const R = s > 0 ? R1 : R2;
                if (ea[e1] === p) {
                    eL[e1] = L;
                    eR[e1] = R;
                }
                else {
                    eL[e1] = R;
                    eR[e1] = L;
                }
                if (erest[e] > erest[e1])
                    erest[e1] = erest[e];
                if (ewall[e])
                    ewall[e1] = 1;
                if (this.scene === "banks") {
                    if (this.esed[e] > 0) {
                        this.esed[e1] += this.esed[e];
                        this.esed[e] = 0;
                    }
                    if (ewall[e1] && this.esed[e1] > 0)
                        releaseEdgeSediment(this, e1, -1);
                }
                this.removeEdge(e);
                this.dirty = true;
            }
            else {
                if (ea[e] === q)
                    ea[e] = p;
                else
                    eb[e] = p;
                adj[p].push(e);
            }
        }
        this.removeNode(q);
        if (this.scene === "banks" && this.banks)
            invalidatePrevNode(this.banks, p);
        if (pinned) {
            npinned[p] = 1;
            pinX[p] = pinnedX;
            pinY[p] = pinnedY;
        }
        if (wq)
            this.nwall[p] = 1;
        nx[p] = X;
        ny[p] = Y;
        // remeshing must not inject tension
        const ap = adj[p];
        for (let k = 0; k < ap.length; k++) {
            const e = ap[k];
            const o = ea[e] === p ? eb[e] : ea[e];
            const len = Math.hypot(nx[o] - X, ny[o] - Y);
            if (erest[e] < len)
                erest[e] = len;
        }
        if (!adjacent)
            this.dirty = true;
    }
    nodeOnEdge(e, t) {
        const a = this.ea[e];
        const b = this.eb[e];
        const dx = this.nx[b] - this.nx[a];
        const dy = this.ny[b] - this.ny[a];
        const len = Math.sqrt(dx * dx + dy * dy);
        if (t * len < SNAP)
            return a;
        if ((1 - t) * len < SNAP)
            return b;
        return this.splitEdge(e, t, this.nx[a] + dx * t, this.ny[a] + dy * t);
    }
    /** node p touches foreign segment e → shared junction */
    contact(p, e) {
        if (!this.nalive[p] || !this.ealive[e])
            return;
        const a = this.ea[e];
        const b = this.eb[e];
        if (a === p || b === p)
            return;
        const wp = this.nwall[p];
        if (wp && this.ewall[e])
            return;
        if (this.segDist2(this.nx[p], this.ny[p], a, b) >= D_COL * D_COL)
            return;
        const q = this.nodeOnEdge(e, this.t_);
        if (q === p || (this.npinned[p] && this.npinned[q]))
            return;
        if (wp) {
            if (this.nwall[q])
                return;
            this.mergeNodes(p, q);
        }
        else {
            this.mergeNodes(q, p);
        }
    }
    buildGrid() {
        const { nx, ny, ea, eb, ealive } = this;
        const cols = this.gcols;
        const rows = this.grows;
        const nc = cols * rows;
        const start = this.gstart;
        start.fill(0);
        const inv = 1 / GRID;
        const nE = ea.length;
        // cell ranges are derived once; the fill pass reuses them instead of
        // recomputing the bounding box for every edge a second time
        let box = this.gbox;
        if (box.length < 4 * nE)
            box = this.gbox = new Int32Array(4 * (Math.ceil(nE * 1.5) + 64));
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            const ax = nx[ea[e]];
            const ay = ny[ea[e]];
            const bx = nx[eb[e]];
            const by = ny[eb[e]];
            let c0 = Math.floor(((ax < bx ? ax : bx) - D_COL) * inv);
            let c1 = Math.floor(((ax > bx ? ax : bx) + D_COL) * inv);
            let r0 = Math.floor(((ay < by ? ay : by) - D_COL) * inv);
            let r1 = Math.floor(((ay > by ? ay : by) + D_COL) * inv);
            if (c0 < 0)
                c0 = 0;
            if (r0 < 0)
                r0 = 0;
            if (c1 >= cols)
                c1 = cols - 1;
            if (r1 >= rows)
                r1 = rows - 1;
            const b = 4 * e;
            box[b] = c0;
            box[b + 1] = c1;
            box[b + 2] = r0;
            box[b + 3] = r1;
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    start[r * cols + c + 1]++;
                }
            }
        }
        for (let c = 0; c < nc; c++)
            start[c + 1] += start[c];
        const total = start[nc];
        if (this.gitems.length < total)
            this.gitems = new Int32Array(Math.ceil(total * 1.5) + 64);
        this.gcur.set(start.subarray(0, nc));
        const cur = this.gcur;
        const items = this.gitems;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            const b = 4 * e;
            const c0 = box[b];
            const c1 = box[b + 1];
            const r0 = box[b + 2];
            const r1 = box[b + 3];
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    items[cur[r * cols + c]++] = e;
                }
            }
        }
    }
    cellOf(x, y) {
        let c = Math.floor(x / GRID);
        let r = Math.floor(y / GRID);
        if (c < 0)
            c = 0;
        else if (c >= this.gcols)
            c = this.gcols - 1;
        if (r < 0)
            r = 0;
        else if (r >= this.grows)
            r = this.grows - 1;
        return r * this.gcols + c;
    }
    /** find nodes resting on foreign segments and weld them */
    collide() {
        this.buildGrid();
        const { nx, ny, nalive, nwall, ea, eb, ewall } = this;
        const start = this.gstart;
        const items = this.gitems;
        const cand = this.cand;
        cand.length = 0;
        const D2 = D_COL * D_COL;
        const nN = nx.length;
        for (let p = 0; p < nN; p++) {
            if (!nalive[p])
                continue;
            const x = nx[p];
            const y = ny[p];
            const w = nwall[p];
            const c = this.cellOf(x, y);
            let best = -1;
            let bestD = D2;
            for (let k = start[c]; k < start[c + 1]; k++) {
                const e = items[k];
                const a = ea[e];
                const b = eb[e];
                if (a === p || b === p)
                    continue;
                if (w && ewall[e])
                    continue;
                const d2 = this.segDist2(x, y, a, b);
                if (d2 < bestD) {
                    bestD = d2;
                    best = e;
                }
            }
            if (best >= 0)
                cand.push(p, best);
        }
        for (let i = 0; i < cand.length; i += 2)
            this.contact(cand[i], cand[i + 1]);
    }
    /** safety net: films that slipped through each other get a junction */
    resolveCrossings() {
        this.buildGrid();
        const { nx, ny, ea, eb, ealive, ewall, nwall } = this;
        const start = this.gstart;
        const items = this.gitems;
        const cols = this.gcols;
        const inv = 1 / GRID;
        const pairs = [];
        const nE = ea.length;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e] || ewall[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            const ax = nx[a];
            const ay = ny[a];
            const bx = nx[b];
            const by = ny[b];
            const c0 = Math.max(0, Math.floor(Math.min(ax, bx) * inv));
            const c1 = Math.min(cols - 1, Math.floor(Math.max(ax, bx) * inv));
            const r0 = Math.max(0, Math.floor(Math.min(ay, by) * inv));
            const r1 = Math.min(this.grows - 1, Math.floor(Math.max(ay, by) * inv));
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    const ci = r * cols + c;
                    for (let k = start[ci]; k < start[ci + 1]; k++) {
                        const f = items[k];
                        if (f <= e || ewall[f])
                            continue;
                        const c2 = ea[f];
                        const d2 = eb[f];
                        if (c2 === a || c2 === b || d2 === a || d2 === b)
                            continue;
                        const rx = bx - ax;
                        const ry = by - ay;
                        const d1 = rx * (ny[c2] - ay) - ry * (nx[c2] - ax);
                        const dd = rx * (ny[d2] - ay) - ry * (nx[d2] - ax);
                        if (d1 * dd >= 0)
                            continue;
                        const sx = nx[d2] - nx[c2];
                        const sy = ny[d2] - ny[c2];
                        const d3 = sx * (ay - ny[c2]) - sy * (ax - nx[c2]);
                        const d4 = sx * (by - ny[c2]) - sy * (bx - nx[c2]);
                        if (d3 * d4 >= 0)
                            continue;
                        pairs.push(e, f);
                    }
                }
            }
        }
        for (let i = 0; i < pairs.length; i += 2) {
            const e = pairs[i];
            const f = pairs[i + 1];
            if (!ealive[e] || !ealive[f])
                continue;
            const a = ea[e];
            const b = eb[e];
            const c2 = ea[f];
            const d2 = eb[f];
            if (c2 === a || c2 === b || d2 === a || d2 === b)
                continue;
            const ax = nx[a];
            const ay = ny[a];
            const rx = nx[b] - ax;
            const ry = ny[b] - ay;
            const d1 = rx * (ny[c2] - ay) - ry * (nx[c2] - ax);
            const dd = rx * (ny[d2] - ay) - ry * (nx[d2] - ax);
            if (d1 * dd >= 0)
                continue;
            const sx = nx[d2] - nx[c2];
            const sy = ny[d2] - ny[c2];
            const d3 = sx * (ay - ny[c2]) - sy * (ax - nx[c2]);
            const d4 = sx * (ny[b] - ny[c2]) - sy * (nx[b] - nx[c2]);
            if (d3 * d4 >= 0)
                continue;
            const t = d3 / (d3 - d4);
            const u = d1 / (d1 - dd);
            const n1 = this.nodeOnEdge(e, t);
            const n2 = this.nodeOnEdge(f, u);
            if (n1 !== n2 && !(nwall[n1] && nwall[n2]))
                this.mergeNodes(n1, n2);
        }
    }
    /** keep spacing inside [H_MIN, H_MAX] */
    remesh() {
        const { nx, ny, ea, eb, ealive, ewall, nwall, npinned, nalive, adj } = this;
        const nE = ea.length;
        const max2 = H_MAX * H_MAX;
        const min2 = H_MIN * H_MIN;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            const dx = nx[b] - nx[a];
            const dy = ny[b] - ny[a];
            const l2 = dx * dx + dy * dy;
            if (l2 > max2)
                this.splitMid(e, Math.sqrt(l2));
            else if (l2 < min2) {
                if ((nwall[a] && nwall[b] && !ewall[e]) || (npinned[a] && npinned[b]))
                    continue;
                this.mergeNodes(a, b);
            }
        }
        const nN = nx.length;
        for (let i = 0; i < nN; i++) {
            if (nalive[i] && adj[i].length === 0)
                this.removeNode(i);
        }
    }
    nextHalf(h) {
        const { nx, ny, ea, eb } = this;
        const e = h >> 1;
        const v = h & 1 ? ea[e] : eb[e];
        const u = h & 1 ? eb[e] : ea[e];
        const av = this.adj[v];
        const n = av.length;
        if (n === 1)
            return h ^ 1;
        if (n === 2) {
            const e2 = av[0] === e ? av[1] : av[0];
            return 2 * e2 + (ea[e2] === v ? 0 : 1);
        }
        const vx = nx[v];
        const vy = ny[v];
        const th0 = Math.atan2(ny[u] - vy, nx[u] - vx);
        let best = e;
        let bestD = Infinity;
        for (let k = 0; k < n; k++) {
            const e2 = av[k];
            if (e2 === e)
                continue;
            const w = ea[e2] === v ? eb[e2] : ea[e2];
            let d = th0 - Math.atan2(ny[w] - vy, nx[w] - vx);
            if (d <= 0)
                d += TWO_PI;
            if (d < bestD) {
                bestD = d;
                best = e2;
            }
        }
        return 2 * best + (ea[best] === v ? 0 : 1);
    }
    pointInLoop(hs, px, py) {
        const { nx, ny, ea, eb } = this;
        let inside = false;
        for (let i = 0; i < hs.length; i++) {
            const h = hs[i];
            const e = h >> 1;
            const u = h & 1 ? eb[e] : ea[e];
            const v = h & 1 ? ea[e] : eb[e];
            const yu = ny[u];
            const yv = ny[v];
            if (yu > py !== yv > py) {
                const xc = nx[u] + ((py - yu) / (yv - yu)) * (nx[v] - nx[u]);
                if (xc > px)
                    inside = !inside;
            }
        }
        return inside;
    }
    /**
     * Re-derive every cell from the geometry after the network changed.
     * Gas is handed from old cells to new ones: a split shares it by area,
     * a merge sums it, so the total is conserved.
     */
    rebuildFaces() {
        this.dirty = false;
        this.topo++;
        const { nx, ny, ea, eb, eL, eR, ealive } = this;
        const nE = ea.length;
        const nN = nx.length;
        const visited = new Uint8Array(2 * nE);
        const par = new Int32Array(nN);
        for (let i = 0; i < nN; i++)
            par[i] = i;
        const find = (i) => {
            while (par[i] !== i) {
                par[i] = par[par[i]];
                i = par[i];
            }
            return i;
        };
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            const ra = find(ea[e]);
            const rb = find(eb[e]);
            if (ra !== rb)
                par[ra] = rb;
        }
        const pos = [];
        const neg = [];
        const limit = 2 * nE + 4;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            for (let d = 0; d < 2; d++) {
                const h0 = 2 * e + d;
                if (visited[h0])
                    continue;
                const hs = [];
                let area = 0;
                let x0 = Infinity;
                let x1 = -Infinity;
                let y0 = Infinity;
                let y1 = -Infinity;
                let h = h0;
                let guard = 0;
                do {
                    visited[h] = 1;
                    hs.push(h);
                    const ce = h >> 1;
                    const u = h & 1 ? eb[ce] : ea[ce];
                    const v = h & 1 ? ea[ce] : eb[ce];
                    const xu = nx[u];
                    const yu = ny[u];
                    area += xu * ny[v] - nx[v] * yu;
                    if (xu < x0)
                        x0 = xu;
                    if (xu > x1)
                        x1 = xu;
                    if (yu < y0)
                        y0 = yu;
                    if (yu > y1)
                        y1 = yu;
                    h = this.nextHalf(h);
                } while (h !== h0 && !visited[h] && ++guard < limit);
                area *= 0.5;
                const loop = { hs, area, comp: find(ea[e]), x0, x1, y0, y1 };
                if (area > 1e-6)
                    pos.push(loop);
                else
                    neg.push(loop);
            }
        }
        // every positive loop is a cell; negative loops are outer rims of
        // free-floating clusters → holes of whichever cell contains them
        const nf = pos.length;
        const fArea = new Float64Array(nf);
        const fLoops = [];
        for (let k = 0; k < nf; k++) {
            fArea[k] = pos[k].area;
            fLoops.push([pos[k]]);
        }
        const ext = [];
        for (const l of neg) {
            const h = l.hs[0];
            const u = h & 1 ? eb[h >> 1] : ea[h >> 1];
            const px = nx[u];
            const py = ny[u];
            let best = -1;
            let bestA = Infinity;
            for (let k = 0; k < nf; k++) {
                const q = pos[k];
                if (q.comp === l.comp || q.area >= bestA)
                    continue;
                if (px < q.x0 || px > q.x1 || py < q.y0 || py > q.y1)
                    continue;
                if (this.pointInLoop(q.hs, px, py)) {
                    best = k;
                    bestA = q.area;
                }
            }
            if (best >= 0) {
                fLoops[best].push(l);
                fArea[best] += l.area;
            }
            else
                ext.push(l);
        }
        // inheritance weights: how much of each new rim carried which old label
        const wmaps = [];
        const wtot = new Float64Array(nf);
        for (let k = 0; k < nf; k++) {
            const m = new Map();
            let tot = 0;
            for (const l of fLoops[k]) {
                for (const h of l.hs) {
                    const ce = h >> 1;
                    const lab = h & 1 ? eR[ce] : eL[ce];
                    const len = Math.hypot(nx[ea[ce]] - nx[eb[ce]], ny[ea[ce]] - ny[eb[ce]]) + 1e-9;
                    m.set(lab, (m.get(lab) ?? 0) + len);
                    tot += len;
                }
            }
            wmaps.push(m);
            wtot[k] = tot;
            if (fArea[k] < 0)
                fArea[k] = 0;
        }
        const claimTot = new Map();
        for (let k = 0; k < nf; k++) {
            for (const [g, w] of wmaps[k]) {
                if (g < 0 || !this.falive[g])
                    continue;
                claimTot.set(g, (claimTot.get(g) ?? 0) + (fArea[k] * w) / wtot[k] + 1e-12);
            }
        }
        const gasNew = new Float64Array(nf);
        for (let k = 0; k < nf; k++) {
            for (const [g, w] of wmaps[k]) {
                const share = (fArea[k] * w) / wtot[k];
                if (g >= 0 && this.falive[g])
                    gasNew[k] += (this.fgas[g] * (share + 1e-12)) / claimTot.get(g);
                else
                    gasNew[k] += share; // brand new region: ambient pressure
            }
        }
        // identities: the biggest heir keeps the id (and colour)
        const order = [];
        for (let k = 0; k < nf; k++)
            order.push(k);
        order.sort((a, b) => fArea[b] - fArea[a]);
        const taken = new Set();
        const ids = new Int32Array(nf).fill(-1);
        const hues = new Float64Array(nf);
        const isRiver = isRiverScene(this.scene);
        const riverNew = isRiver ? new Uint8Array(nf) : null;
        for (const k of order) {
            let bestG = -1;
            let bestW = 0;
            let parG = -1;
            let parW = 0;
            for (const [g, w] of wmaps[k]) {
                if (g < 0 || !this.falive[g])
                    continue;
                if (w > parW) {
                    parW = w;
                    parG = g;
                }
                if (!taken.has(g) && w > bestW) {
                    bestW = w;
                    bestG = g;
                }
            }
            if (isRiver) {
                const src = bestG >= 0 ? bestG : parG;
                riverNew[k] = src >= 0 ? this.friver[src] : 0;
            }
            if (bestG >= 0) {
                ids[k] = bestG;
                taken.add(bestG);
            }
            else {
                hues[k] = parG >= 0 ? (this.fhue[parG] + 0.06 + 0.12 * this.rng()) % 1 : this.rng();
            }
        }
        for (let f = 0; f < this.fgas.length; f++) {
            if (this.falive[f] && !taken.has(f)) {
                this.falive[f] = 0;
                this.friver[f] = 0;
                this.freeFaces.push(f);
            }
        }
        for (let k = 0; k < nf; k++) {
            if (ids[k] < 0) {
                ids[k] = this.allocFace();
                this.fhue[ids[k]] = hues[k];
            }
            if (isRiver)
                this.friver[ids[k]] = riverNew[k];
        }
        for (let k = 0; k < nf; k++) {
            const id = ids[k];
            this.fgas[id] = gasNew[k];
            this.farea[id] = fArea[k];
            this.fP[id] = Math.min(PMAX, gasNew[k] / Math.max(fArea[k], A_MIN));
            for (const l of fLoops[k]) {
                for (const h of l.hs) {
                    if (h & 1)
                        eR[h >> 1] = id;
                    else
                        eL[h >> 1] = id;
                }
            }
        }
        for (const l of ext) {
            for (const h of l.hs) {
                if (h & 1)
                    eR[h >> 1] = -1;
                else
                    eL[h >> 1] = -1;
            }
        }
        // a film with the same cell on both sides separates nothing: it pops
        let popped = false;
        for (let e = 0; e < nE; e++) {
            if (ealive[e] && !this.ewall[e] && eL[e] === eR[e]) {
                this.removeEdge(e);
                popped = true;
            }
        }
        if (popped) {
            for (let i = 0; i < nN; i++) {
                if (this.nalive[i] && !this.nwall[i] && this.adj[i].length === 0)
                    this.removeNode(i);
            }
        }
        if (isRiver) {
            const sf = this.locate(this.riverSpawnX, this.riverSpawnY);
            this.riverFace = sf >= 0 && this.friver[sf] ? sf : -1;
        }
    }
    /** boundary loops of every cell, for filling (even-odd handles holes) */
    getFaceLoops() {
        if (this.loopTopo === this.topo)
            return this.loopCache;
        const { ea, eb, eL, eR, ealive } = this;
        const nE = ea.length;
        const visited = new Uint8Array(2 * nE);
        const map = new Map();
        const limit = 2 * nE + 4;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            for (let d = 0; d < 2; d++) {
                const h0 = 2 * e + d;
                if (visited[h0])
                    continue;
                const lab = d ? eR[e] : eL[e];
                const nodes = [];
                let h = h0;
                let guard = 0;
                do {
                    visited[h] = 1;
                    nodes.push(h & 1 ? eb[h >> 1] : ea[h >> 1]);
                    h = this.nextHalf(h);
                } while (h !== h0 && !visited[h] && ++guard < limit);
                if (lab >= 0 && nodes.length >= 3) {
                    let arr = map.get(lab);
                    if (!arr)
                        map.set(lab, (arr = []));
                    arr.push(nodes);
                }
            }
        }
        this.loopCache = Array.from(map, ([face, loops]) => ({ face, loops }));
        this.loopTopo = this.topo;
        return this.loopCache;
    }
    // ------------------------------------------------------------------ physics
    computePressure() {
        const { nx, ny, ea, eb, eL, eR, ealive, farea, fgas, fP, falive } = this;
        const nF = fgas.length;
        for (let f = 0; f < nF; f++)
            farea[f] = 0;
        const nE = ea.length;
        for (let e = 0; e < nE; e++) {
            if (!ealive[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            const c = 0.5 * (nx[a] * ny[b] - nx[b] * ny[a]);
            const L = eL[e];
            const R = eR[e];
            if (L >= 0)
                farea[L] += c;
            if (R >= 0)
                farea[R] -= c;
        }
        for (let f = 0; f < nF; f++) {
            if (!falive[f])
                continue;
            const A = farea[f];
            const p = fgas[f] / (A > A_MIN ? A : A_MIN);
            fP[f] = p > PMAX ? PMAX : p;
        }
    }
    applyParticleForces(ux, uy) {
        if (this.particles.length === 0)
            return;
        const { nx, ny, nalive, nwall, npinned } = this;
        const band = 20;
        for (const particle of this.particles) {
            const reach = particle.radius + band;
            const reach2 = reach * reach;
            for (let i = 0; i < nx.length; i++) {
                if (!nalive[i] || nwall[i] || npinned[i])
                    continue;
                let dx = nx[i] - particle.x;
                let dy = ny[i] - particle.y;
                const d2 = dx * dx + dy * dy;
                if (d2 >= reach2)
                    continue;
                let distance = Math.sqrt(d2);
                if (distance < 1e-6) {
                    dx = 0;
                    dy = -1;
                    distance = 1;
                }
                const weight = Math.max(0, 1 - Math.max(0, distance - particle.radius) / band);
                const strength = 170 * weight * weight;
                ux[i] += (strength * dx) / distance;
                uy[i] += (strength * dy) / distance;
            }
        }
    }
    substep(dt, checkFace = true, frameEl = dt) {
        const isRiver = isRiverScene(this.scene);
        const isErosion = isErosionScene(this.scene);
        const isBanks = this.scene === "banks";
        if (isRiver) {
            this.spawnRiverParticles(dt);
            this.advanceRiverParticles(dt, checkFace, isErosion, frameEl, isBanks);
        }
        else {
            this.advanceParticles(dt);
        }
        const P = this.params;
        const br = this.brush;
        const { nx, ny, adj, nwall, nalive, npinned, ea, eb, eL, eR, erest, ewall, ealive, fP } = this;
        const nN = nx.length;
        const nE = ea.length;
        this.ensureScratch(nN);
        const { vx, vy, ex, ey, ux, uy, lx, ly } = this;
        // ---- the brush glides toward the pointer, never faster than a film can react
        let dbx = 0;
        let dby = 0;
        if (br.active) {
            const ddx = br.tx - br.x;
            const ddy = br.ty - br.y;
            const dd = Math.sqrt(ddx * ddx + ddy * ddy);
            if (dd > 1e-6) {
                const s = dd > BRUSH_STEP ? BRUSH_STEP / dd : 1;
                dbx = ddx * s;
                dby = ddy * s;
                br.x += dbx;
                br.y += dby;
            }
            if (br.r < P.brushRadius)
                br.r = Math.min(P.brushRadius, br.r + 2.5);
            else if (br.r > P.brushRadius)
                br.r = Math.max(P.brushRadius, br.r - 2.5);
        }
        else if (br.r > 0) {
            br.r = Math.max(0, br.r - 4);
        }
        if (!isRiver)
            this.computePressure();
        vx.fill(0, 0, nN);
        vy.fill(0, 0, nN);
        ex.fill(0, 0, nN);
        ey.fill(0, 0, nN);
        ux.fill(0, 0, nN);
        uy.fill(0, 0, nN);
        // ---- films: gas pressure, elastic stretch, a little surface tension
        const KS = P.elasticity;
        const KT = P.tension;
        const creep = 1 - Math.exp(-dt / TAU_CREEP);
        for (let e = 0; e < nE; e++) {
            if (!ealive[e] || ewall[e])
                continue;
            const a = ea[e];
            const b = eb[e];
            const dx = nx[b] - nx[a];
            const dy = ny[b] - ny[a];
            const len = Math.sqrt(dx * dx + dy * dy);
            if (len < 1e-9)
                continue;
            const L = eL[e];
            const R = eR[e];
            if (!isRiver && L !== R) {
                const dP = (L >= 0 ? fP[L] : 1) - (R >= 0 ? fP[R] : 1);
                const fx = 0.5 * KP * dP * dy;
                const fy = -0.5 * KP * dP * dx;
                vx[a] += fx;
                vy[a] += fy;
                vx[b] += fx;
                vy[b] += fy;
            }
            const rest = erest[e];
            const s = (KS * (len > rest ? len - rest : 0) + KT) / len;
            const sx = s * dx;
            const sy = s * dy;
            ex[a] += sx;
            ey[a] += sy;
            ex[b] -= sx;
            ey[b] -= sy;
            // plastic creep: the film forgets its old length, so it only returns part-way
            erest[e] = rest + (len - rest) * creep;
        }
        if (isRiver)
            this.applyRiverShrink(vx, vy, isBanks);
        // ---- smoothness (4th order, leaves broad shapes alone) + even spacing
        for (let i = 0; i < nN; i++) {
            const ai = adj[i];
            if (nalive[i] && !nwall[i] && ai.length === 2) {
                const e0 = ai[0];
                const e1 = ai[1];
                const a = ea[e0] === i ? eb[e0] : ea[e0];
                const c = ea[e1] === i ? eb[e1] : ea[e1];
                lx[i] = 0.5 * (nx[a] + nx[c]) - nx[i];
                ly[i] = 0.5 * (ny[a] + ny[c]) - ny[i];
            }
            else {
                lx[i] = 0;
                ly[i] = 0;
            }
        }
        const angK = P.angleRate;
        for (let i = 0; i < nN; i++) {
            if (!nalive[i])
                continue;
            const ai = adj[i];
            const deg = ai.length;
            const w = nwall[i];
            if (deg === 2) {
                if (w)
                    continue;
                const e0 = ai[0];
                const e1 = ai[1];
                const a = ea[e0] === i ? eb[e0] : ea[e0];
                const c = ea[e1] === i ? eb[e1] : ea[e1];
                const sp2 = vx[i] * vx[i] + vy[i] * vy[i]; // gas-driven speed so far
                vx[i] += KB * (lx[i] - 0.5 * (lx[a] + lx[c]));
                vy[i] += KB * (ly[i] - 0.5 * (ly[a] + ly[c]));
                const tx = nx[c] - nx[a];
                const ty = ny[c] - ny[a];
                const t2 = tx * tx + ty * ty;
                if (t2 > 1e-9) {
                    // dynamic smoothing: a film that is being driven rounds off in proportion
                    // to its speed (lagging crests catch up), a film at rest is left as drawn
                    if (sp2 > 4) {
                        let sp = Math.sqrt(sp2);
                        if (sp > V_MAX)
                            sp = V_MAX;
                        let kd = (K_DYN * sp * 2) / Math.sqrt(t2);
                        if (kd > 90)
                            kd = 90;
                        vx[i] += kd * lx[i];
                        vy[i] += kd * ly[i];
                    }
                    const s = (KE * (lx[i] * tx + ly[i] * ty)) / t2;
                    ux[i] += s * tx;
                    uy[i] += s * ty;
                    // anti-kink: only bends sharper than ~45° per dot are rounded off, so
                    // fast-moving films cannot grow cusps while pipe ends keep their shape
                    let q = (4 * (lx[i] * lx[i] + ly[i] * ly[i])) / t2 - KINK_C0;
                    if (q > 0) {
                        if (q > 1)
                            q = 1;
                        vx[i] += K_KINK * q * lx[i];
                        vy[i] += K_KINK * q * ly[i];
                    }
                }
            }
            else if (deg === 1) {
                // a loose film end retracts
                if (w)
                    continue;
                const e0 = ai[0];
                const o = ea[e0] === i ? eb[e0] : ea[e0];
                const dx = nx[o] - nx[i];
                const dy = ny[o] - ny[i];
                const d = Math.sqrt(dx * dx + dy * dy);
                if (d > 1e-9) {
                    ux[i] += (V_TIP * dx) / d;
                    uy[i] += (V_TIP * dy) / d;
                }
            }
            else if (deg >= 3 && angK > 0) {
                if (w) {
                    // film foot on the border slides until the film stands perpendicular
                    this.proj(nx[i], ny[i]);
                    const tx = -this.ny_;
                    const ty = this.nx_;
                    let s = 0;
                    for (let k = 0; k < deg; k++) {
                        const e = ai[k];
                        if (ewall[e])
                            continue;
                        const o = ea[e] === i ? eb[e] : ea[e];
                        const dx = nx[o] - nx[i];
                        const dy = ny[o] - ny[i];
                        const d = Math.sqrt(dx * dx + dy * dy);
                        if (d > 1e-9)
                            s += (dx * tx + dy * ty) / d;
                    }
                    const k = (K_WALL_SLIDE * angK) / 1.2;
                    ux[i] += k * s * tx;
                    uy[i] += k * s * ty;
                }
                else if (deg <= 16) {
                    // free junction: neighbours rotate slowly toward equal angles (120° for three films)
                    const th = this.tTh;
                    const rr = this.tR;
                    const nb = this.tN;
                    const xi = nx[i];
                    const yi = ny[i];
                    for (let j = 0; j < deg; j++) {
                        const e = ai[j];
                        const o = ea[e] === i ? eb[e] : ea[e];
                        const dx = nx[o] - xi;
                        const dy = ny[o] - yi;
                        const t = Math.atan2(dy, dx);
                        const r = Math.sqrt(dx * dx + dy * dy);
                        let k = j;
                        while (k > 0 && th[k - 1] > t) {
                            th[k] = th[k - 1];
                            rr[k] = rr[k - 1];
                            nb[k] = nb[k - 1];
                            k--;
                        }
                        th[k] = t;
                        rr[k] = r;
                        nb[k] = o;
                    }
                    const stepA = TWO_PI / deg;
                    let phi = 0;
                    for (let j = 0; j < deg; j++)
                        phi += th[j] - j * stepA;
                    phi /= deg;
                    let sgx = 0;
                    let sgy = 0;
                    for (let j = 0; j < deg; j++) {
                        let v = angK * (phi + j * stepA - th[j]) * rr[j];
                        if (v > V_ANG_MAX)
                            v = V_ANG_MAX;
                        else if (v < -V_ANG_MAX)
                            v = -V_ANG_MAX;
                        const gx = -Math.sin(th[j]) * v * 0.5;
                        const gy = Math.cos(th[j]) * v * 0.5;
                        const o = nb[j];
                        if (!nwall[o]) {
                            ux[o] += gx;
                            uy[o] += gy;
                        }
                        sgx += gx;
                        sgy += gy;
                    }
                    ux[i] -= sgx;
                    uy[i] -= sgy;
                }
            }
        }
        // ---- the pointer is a magnet: points in its halo are drawn to the rim and carried along
        const R = br.r;
        const M = P.magnet;
        const idt = 1 / dt;
        if (R > 2 && M !== 0) {
            const band = haloWidth(R);
            const out2 = (R + band) * (R + band);
            // attract: halo points travel with the pointer (slow drags pull, fast flicks let go).
            // No radial pull, so a channel drawn by the brush is not pinched shut behind it.
            let fx = M * dbx * idt;
            let fy = M * dby * idt;
            const fm = Math.sqrt(fx * fx + fy * fy);
            if (fm > V_FOLLOW) {
                fx *= V_FOLLOW / fm;
                fy *= V_FOLLOW / fm;
            }
            for (let i = 0; i < nN; i++) {
                if (!nalive[i] || nwall[i])
                    continue;
                const dx = nx[i] - br.x;
                const dy = ny[i] - br.y;
                const d2 = dx * dx + dy * dy;
                if (d2 >= out2 || d2 < R * R)
                    continue;
                const d = Math.sqrt(d2);
                const w = 1 - (d - R) / band;
                if (M > 0) {
                    ux[i] += w * fx;
                    uy[i] += w * fy;
                }
                else {
                    // repel: a soft cushion pushes points away before the rim reaches them
                    const vr = -K_MAGNET * M * w * w;
                    ux[i] += (vr * dx) / d;
                    uy[i] += (vr * dy) / d;
                }
            }
        }
        if (isRiver)
            this.applyRiverParticleForces(ux, uy, isErosion, isBanks);
        else
            this.applyParticleForces(ux, uy);
        // ---- integrate (over-damped): dry friction threshold, slow speed caps
        const fric = P.friction;
        const vret = P.returnSpeed;
        for (let i = 0; i < nN; i++) {
            if (!nalive[i] || npinned[i])
                continue;
            const w = nwall[i];
            if (w && adj[i].length < 3)
                continue; // plain border points are fixed
            let e_x = ex[i];
            let e_y = ey[i];
            let m = Math.sqrt(e_x * e_x + e_y * e_y);
            if (m > vret) {
                e_x *= vret / m;
                e_y *= vret / m;
            }
            let v_x = vx[i] + e_x;
            let v_y = vy[i] + e_y;
            m = Math.sqrt(v_x * v_x + v_y * v_y);
            if (m <= fric) {
                v_x = 0;
                v_y = 0;
            }
            else {
                const k = m - fric > V_MAX ? V_MAX / m : (m - fric) / m;
                v_x *= k;
                v_y *= k;
            }
            let dx = (v_x + ux[i]) * dt;
            let dy = (v_y + uy[i]) * dt;
            const d2 = dx * dx + dy * dy;
            if (d2 > 9) {
                const k = 3 / Math.sqrt(d2);
                dx *= k;
                dy *= k;
            }
            if (w) {
                this.proj(nx[i], ny[i]);
                const tx = -this.ny_;
                const ty = this.nx_;
                const s = dx * tx + dy * ty;
                this.proj(nx[i] + s * tx, ny[i] + s * ty);
                nx[i] = this.px_;
                ny[i] = this.py_;
            }
            else {
                nx[i] += dx;
                ny[i] += dy;
            }
        }
        // ---- hard constraints: nothing inside the brush disc, nothing outside the border
        const ixb = this.hx - this.corner;
        const iyb = this.hy - this.corner;
        const R2 = R * R;
        const parts = this.particles;
        const nP = parts.length;
        for (let i = 0; i < nN; i++) {
            if (!nalive[i] || nwall[i] || npinned[i])
                continue;
            let x = nx[i];
            let y = ny[i];
            if (R > 0.5) {
                const dx = x - br.x;
                const dy = y - br.y;
                const d2 = dx * dx + dy * dy;
                if (d2 < R2) {
                    const d = Math.sqrt(d2);
                    if (d > 1e-6) {
                        x = br.x + (dx / d) * R;
                        y = br.y + (dy / d) * R;
                    }
                    else {
                        x = br.x + R;
                    }
                }
            }
            for (let q = 0; q < nP; q++) {
                const particle = parts[q];
                const dx = x - particle.x;
                const dy = y - particle.y;
                const minDistance = particle.radius + 0.2;
                const d2 = dx * dx + dy * dy;
                if (d2 < minDistance * minDistance) {
                    const d = Math.sqrt(d2);
                    const ux_ = d > 1e-6 ? dx / d : 0;
                    const uy_ = d > 1e-6 ? dy / d : -1;
                    if (isErosion && (P.bankResistance > 0 || isBanks)) {
                        const overlap = minDistance - d;
                        let mob = P.bankResistance > 0 ? bankMobility(this, x, y, ux_, uy_, P.bankResistance) : 1;
                        if (isBanks)
                            mob = Math.max(0.06, mob * nodeLoadMobility(this, i));
                        x += ux_ * overlap * mob;
                        y += uy_ * overlap * mob;
                        particle.x -= ux_ * overlap * (1 - mob);
                        particle.y -= uy_ * overlap * (1 - mob);
                    }
                    else if (d > 1e-6) {
                        x = particle.x + ux_ * minDistance;
                        y = particle.y + uy_ * minDistance;
                    }
                    else {
                        x = particle.x;
                        y = particle.y - minDistance;
                    }
                }
            }
            const qx = x - this.cx;
            const qy = y - this.cy;
            if (qx > ixb || qx < -ixb || qy > iyb || qy < -iyb) {
                if (this.proj(x, y) > -0.5) {
                    x = this.px_ - this.nx_ * 0.5;
                    y = this.py_ - this.ny_ * 0.5;
                }
            }
            nx[i] = x;
            ny[i] = y;
        }
        this.collide();
        this.remesh();
    }
    housekeeping(el) {
        const { nx, ny, ea, eb, eL, eR, ealive, fperim, farea, fgas, fP, falive, nalive, adj } = this;
        this.computePressure();
        const nF = fgas.length;
        for (let f = 0; f < nF; f++)
            fperim[f] = 0;
        for (let e = 0; e < ea.length; e++) {
            if (!ealive[e])
                continue;
            const len = Math.hypot(nx[ea[e]] - nx[eb[e]], ny[ea[e]] - ny[eb[e]]);
            if (eL[e] >= 0)
                fperim[eL[e]] += len;
            if (eR[e] >= 0)
                fperim[eR[e]] += len;
        }
        // slivers and crumbs lose their gas so they can close; bubbles bloom at start
        const isRiver = isRiverScene(this.scene);
        if (isRiver) {
            let cells = 0;
            for (let f = 0; f < nF; f++) {
                if (!falive[f])
                    continue;
                fgas[f] = farea[f] > A_MIN ? farea[f] : A_MIN;
                fP[f] = 1;
                cells++;
            }
            let points = 0;
            let junctions = 0;
            for (let i = 0; i < nx.length; i++) {
                if (!nalive[i])
                    continue;
                points++;
                if (adj[i].length >= 3)
                    junctions++;
            }
            this.stats.points = points;
            this.stats.cells = cells;
            this.stats.junctions = junctions;
            return;
        }
        const leak = Math.exp(-5 * el);
        const grow = this.bloomTime > 0 ? Math.exp(this.bloomRate * el) : 1;
        if (this.bloomTime > 0)
            this.bloomTime -= el;
        let total = 0;
        let cells = 0;
        for (let f = 0; f < nF; f++) {
            if (!falive[f])
                continue;
            const A = farea[f];
            if (A < 70 || 2 * A < 6.5 * fperim[f])
                fgas[f] *= leak;
            else if (grow !== 1 && this.fbloom[f])
                fgas[f] *= grow;
            total += fgas[f];
            cells++;
        }
        // the box is rigid, so only gas ratios matter: keep mean pressure at 1
        if (total > 0) {
            const k = this.boxArea / total;
            for (let f = 0; f < nF; f++)
                if (falive[f])
                    fgas[f] *= k;
        }
        let points = 0;
        let junctions = 0;
        for (let i = 0; i < nx.length; i++) {
            if (!nalive[i])
                continue;
            points++;
            if (adj[i].length >= 3)
                junctions++;
        }
        this.stats.points = points;
        this.stats.cells = cells;
        this.stats.junctions = junctions;
    }
    /** pointer position in world units; brushOn = false keeps the brush lifted */
    pointerAt(x, y, brushOn = true) {
        const br = this.brush;
        br.tx = x;
        br.ty = y;
        this.pointerInside = true;
        if (!brushOn) {
            br.active = false;
        }
        else if (!br.active) {
            // the brush lands with zero radius and grows, so nothing is flung aside
            br.active = true;
            br.x = x;
            br.y = y;
            br.r = 0;
        }
    }
    pointerGone() {
        this.pointerInside = false;
        this.brush.active = false;
    }
    pointerMove(x, y) {
        this.pointerAt(x, y, true);
    }
    pointerLift() {
        this.pointerGone();
    }
    /** blow a new bubble inside whichever cell holds the point */
    addBubble(x, y) {
        const f = this.locate(x, y);
        if (f < 0)
            return false;
        const br = this.brush;
        const clear = (r) => {
            if (this.proj(x, y) > -(r + D_COL + 2))
                return false;
            const r2 = (r + 1.5) * (r + 1.5);
            for (let e = 0; e < this.ea.length; e++) {
                if (this.ealive[e] && this.segDist2(x, y, this.ea[e], this.eb[e]) < r2)
                    return false;
            }
            return true;
        };
        let r = br.active && br.r > 13 && Math.hypot(x - br.x, y - br.y) < 2 ? br.r - 3.5 : 9;
        if (!clear(r)) {
            r = 9;
            if (!clear(r))
                return false;
        }
        const id = this.allocFace();
        this.fhue[id] = this.rng();
        const A = this.addLoop(x, y, r, id, f);
        const pf = this.fP[f] || 1;
        const take = Math.min(Math.max(A * 1.35, Math.PI * 26 * 26) * pf, this.fgas[f] * 0.8);
        this.fgas[id] = take;
        this.fgas[f] -= take;
        this.farea[id] = A;
        this.fP[id] = Math.min(PMAX, take / A);
        return true;
    }
    frame(elapsed) {
        const isRiver = isRiverScene(this.scene);
        const isErosion = isErosionScene(this.scene);
        const isBanks = this.scene === "banks";
        if (isRiver)
            this.syncTerrain();
        const br = this.brush;
        this.hoverFace = this.pointerInside ? this.locate(br.tx, br.ty) : -1;
        if (this.params.paused) {
            br.x = br.tx;
            br.y = br.ty;
            br.r = 0;
            return;
        }
        const el = Math.min(Math.max(elapsed, 1 / 240), 1 / 30);
        this.time += el;
        const f = this.hoverFace;
        if (!isRiver && f >= 0 && this.gasMode !== 0) {
            const g = this.fgas[f];
            if (this.gasMode > 0)
                this.fgas[f] = g + (ADD_RATE + 0.12 * g) * el;
            else
                this.fgas[f] = Math.max(0, g - (ADD_RATE + 0.3 * g) * el);
        }
        const dist = br.active ? Math.hypot(br.tx - br.x, br.ty - br.y) : 0;
        const base = Math.max(1, Math.round(el * 240));
        const n = Math.min(12, Math.max(base, Math.ceil(dist / BRUSH_STEP)));
        const dt = el / n;
        for (let s = 0; s < n; s++) {
            this.substep(dt, s === n - 1, el);
            // cells are re-derived mid-frame only while a lot is welding at once
            if (this.dirty && (s & 3) === 3)
                this.rebuildFaces();
        }
        this.resolveCrossings();
        if (this.dirty)
            this.rebuildFaces();
        if (isErosion && this.erosion) {
            if (isBanks && this.banks)
                stepBanks(this.banks, this.erosion, this, el);
            this.smoothAccum += el;
            if (this.smoothAccum >= 0.05) {
                if (isBanks)
                    smoothBanksBed(this.erosion, this, this.smoothAccum);
                else
                    smoothRiverBed(this.erosion, this, this.smoothAccum);
                this.smoothAccum = 0;
            }
            if (this.erosion.dirty) {
                this.mapVersion++;
                this.erosion.dirty = false;
            }
        }
        this.housekeeping(el);
    }
}
