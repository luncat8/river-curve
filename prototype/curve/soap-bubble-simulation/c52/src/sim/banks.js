// owns: bank-segment sediment storage, front-strip eating, particle-shore exchange, deposit-gated shrink, longshore drift, and ledger
// edit for: segment capacity/saturation laws, bar elevation, hit/glide exchange rates, gradient drift, topology handoff

import MAP from "../../../../../../map.js";
import { MAX_BED_HEIGHT, applyBrush, bankMobility, measureErosion, sampleStoredHeight, smoothRiverBed } from "./erosion.js";

const H_TARGET = 9.5; // matches Sim.js H_TARGET without a circular import

const FRONT_OFFSET_CELLS = 1.15;
const INNER_OFFSET_CELLS = 1.8;
const BAR_OFFSET_CELLS = 0.85;
const FRONT_RADIUS = 2.7;
const BAR_RADIUS = 2.7;
const BED_RADIUS = 4.2;
const GLIDE_BAND_PX = 16;
const BANKS_TALUS_SLOPE = 0.01;
const BOTTOM_EXPORT_PX = 20;
const DRIFT_SLOPE_GAIN = 3600;
const DRIFT_SUBSTEPS = 4;
const SHRINK_FLOOR = 0.24;

function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
}

export function createBanks() {
    return {
        epress: new Float32Array(256),
        epressSmooth: new Float32Array(256),
        enet: new Float64Array(256),
        eoutX: new Float32Array(256),
        eoutY: new Float32Array(256),
        elen: new Float32Array(256),
        efill: new Float32Array(256),
        ecap: new Float32Array(256),
        ebed: new Float32Array(256),
        emx: new Float32Array(256),
        emy: new Float32Array(256),
        eriver: new Uint8Array(256),
        emxC: new Float32Array(256),
        emyC: new Float32Array(256),
        egrnd: new Float32Array(256),
        prevX: new Float64Array(256),
        prevY: new Float64Array(256),
        prevValid: new Uint8Array(256),
        hitPushX: new Float32Array(256),
        hitPushY: new Float32Array(256),
        vEdges: new Int32Array(32),
        bankStored: 0,
    };
}

function ensureEdgeBuffers(bk, nE) {
    if (bk.epress.length >= nE)
        return;
    let cap = bk.epress.length;
    while (cap < nE)
        cap *= 2;
    const oldPress = bk.epress;
    const oldSmooth = bk.epressSmooth;
    bk.epress = new Float32Array(cap);
    bk.epressSmooth = new Float32Array(cap);
    bk.epress.set(oldPress);
    bk.epressSmooth.set(oldSmooth);
    bk.enet = new Float64Array(cap);
    bk.eoutX = new Float32Array(cap);
    bk.eoutY = new Float32Array(cap);
    bk.elen = new Float32Array(cap);
    bk.efill = new Float32Array(cap);
    bk.ecap = new Float32Array(cap);
    bk.ebed = new Float32Array(cap);
    bk.emx = new Float32Array(cap);
    bk.emy = new Float32Array(cap);
    bk.eriver = new Uint8Array(cap);
    bk.emxC = new Float32Array(cap);
    bk.emyC = new Float32Array(cap);
    bk.egrnd = new Float32Array(cap);
}

function ensureNodeBuffers(bk, nN) {
    if (bk.prevX.length >= nN)
        return;
    let cap = bk.prevX.length;
    while (cap < nN)
        cap *= 2;
    const ox = bk.prevX;
    const oy = bk.prevY;
    const ov = bk.prevValid;
    const hx = bk.hitPushX;
    const hy = bk.hitPushY;
    bk.prevX = new Float64Array(cap);
    bk.prevY = new Float64Array(cap);
    bk.prevValid = new Uint8Array(cap);
    bk.hitPushX = new Float32Array(cap);
    bk.hitPushY = new Float32Array(cap);
    bk.prevX.set(ox);
    bk.prevY.set(oy);
    bk.prevValid.set(ov);
    bk.hitPushX.set(hx);
    bk.hitPushY.set(hy);
}

export function resetBanks(bk, sim) {
    bk.epress.fill(0);
    bk.epressSmooth.fill(0);
    bk.prevValid.fill(0);
    bk.hitPushX.fill(0);
    bk.hitPushY.fill(0);
    bk.bankStored = 0;
    if (sim)
        snapshotNodes(bk, sim);
}

export function invalidatePrevNode(bk, i) {
    if (bk && i >= 0 && i < bk.prevValid.length)
        bk.prevValid[i] = 0;
}

export function snapshotNodes(bk, sim) {
    const { nx, ny, nalive } = sim;
    const nN = nx.length;
    ensureNodeBuffers(bk, nN);
    const px = bk.prevX;
    const py = bk.prevY;
    const pv = bk.prevValid;
    for (let i = 0; i < nN; i++) {
        if (nalive[i]) {
            px[i] = nx[i];
            py[i] = ny[i];
            pv[i] = 1;
        }
        else {
            pv[i] = 0;
        }
    }
}

export function edgeCapacity(sim, e) {
    const a = sim.ea[e];
    const b = sim.eb[e];
    const len = Math.hypot(sim.nx[b] - sim.nx[a], sim.ny[b] - sim.ny[a]);
    const scale = len > 1.5 ? len / H_TARGET : 1.5 / H_TARGET;
    return Math.max(1e-6, sim.params.segCapacity * scale);
}

export function edgeFill(sim, e) {
    const sed = sim.esed[e] || 0;
    if (!(sed > 0))
        return 0;
    return sed / edgeCapacity(sim, e);
}

/**
 * Over-capacity mobility multiplier in [0.12, 1] for a node being pushed outward:
 * segments stuffed past capacity resist bulldozing further into hills until cleared.
 */
export function nodeLoadMobility(sim, i) {
    const list = sim.adj[i];
    const ealive = sim.ealive;
    const ewall = sim.ewall;
    let maxFill = 0;
    for (let k = 0; k < list.length; k++) {
        const e = list[k];
        if (!ealive[e] || ewall[e])
            continue;
        const f = edgeFill(sim, e);
        if (f > maxFill)
            maxFill = f;
    }
    if (maxFill <= 1.0)
        return 1;
    const over = maxFill - 1.0;
    return Math.max(0.42, 1 / (1 + over * over * 0.85));
}

/**
 * Deposit-gated shrink multiplier for a river-boundary edge:
 * stocked calm segments retreat briskly to build bars; empty segments retreat slowly;
 * actively pressed outer cut banks are not yanked inward by their own freshly eaten load.
 */
export function edgeShrinkFactor(sim, e, riverFaceId) {
    if (sim.riverFace >= 0 && riverFaceId >= 0 && riverFaceId !== sim.riverFace && sim.farea[riverFaceId] < 2600)
        return 1.65;
    const fill = edgeFill(sim, e);
    const over = fill > 1 ? fill - 1 : 0;
    const floor = SHRINK_FLOOR;
    let stocked = floor + (1 - floor) * Math.min(1, fill) + Math.min(0.35, over * 0.30);
    const bk = sim.banks;
    if (bk && e < bk.epressSmooth.length) {
        const p = bk.epressSmooth[e];
        if (p > 0.08)
            stocked *= clamp(1 / (1 + (p - 0.08) * 2.4), 0.10, 1);
    }
    return clamp(stocked, floor * 0.35, 1.38);
}

/**
 * Accumulate direct physical impact push onto edge endpoints when a particle collides with a bank segment.
 */
export function recordHitPush(bk, sim, edge, t, outX, outY, magnitude) {
    if (!bk || edge < 0 || sim.ewall[edge] || !sim.ealive[edge] || !(magnitude > 0))
        return;
    ensureNodeBuffers(bk, sim.nx.length);
    const a = sim.ea[edge];
    const b = sim.eb[edge];
    const resist = sim.params.bankResistance;
    const wa = 1 - t;
    const wb = t;
    if (!sim.nwall[a] && !sim.npinned[a] && wa > 0.02) {
        let mob = resist > 0 ? bankMobility(sim, sim.nx[a], sim.ny[a], outX, outY, resist) : 1;
        mob = Math.max(0.06, mob * nodeLoadMobility(sim, a));
        const m = magnitude * wa * mob;
        bk.hitPushX[a] += outX * m;
        bk.hitPushY[a] += outY * m;
    }
    if (!sim.nwall[b] && !sim.npinned[b] && wb > 0.02) {
        let mob = resist > 0 ? bankMobility(sim, sim.nx[b], sim.ny[b], outX, outY, resist) : 1;
        mob = Math.max(0.06, mob * nodeLoadMobility(sim, b));
        const m = magnitude * wb * mob;
        bk.hitPushX[b] += outX * m;
        bk.hitPushY[b] += outY * m;
    }
}

/**
 * Add accumulated direct collision pushes into node velocity buffer and clear them for the next substep.
 */
export function flushHitPush(bk, ux, uy, nN) {
    if (!bk)
        return;
    const hx = bk.hitPushX;
    const hy = bk.hitPushY;
    const n = nN < hx.length ? nN : hx.length;
    for (let i = 0; i < n; i++) {
        const x = hx[i];
        const y = hy[i];
        if (x !== 0 || y !== 0) {
            ux[i] += x;
            uy[i] += y;
            hx[i] = 0;
            hy[i] = 0;
        }
    }
}

/**
 * Record outward push pressure on alive non-wall edges incident to node i.
 */
export function addNodePressure(bk, sim, i, amount) {
    if (!bk || !(amount > 0))
        return;
    ensureEdgeBuffers(bk, sim.ea.length);
    const list = sim.adj[i];
    const ealive = sim.ealive;
    const ewall = sim.ewall;
    const ep = bk.epress;
    for (let k = 0; k < list.length; k++) {
        const e = list[k];
        if (ealive[e] && !ewall[e])
            ep[e] += amount;
    }
}

/**
 * Conserve edge sediment when an edge is removed, collapsed, or fused into a vessel border.
 * Transfers equally to remaining alive non-wall neighbors; otherwise deposits locally (booking overflow to exported).
 */
export function releaseEdgeSediment(sim, e, targetEdge = -1, riverOnly = false) {
    const sed = sim.esed[e] || 0;
    if (!(sed > 0))
        return;
    sim.esed[e] = 0;
    if (sim.scene !== "banks" || !sim.erosion)
        return;
    if (targetEdge >= 0 && targetEdge !== e && sim.ealive[targetEdge] && !sim.ewall[targetEdge]) {
        sim.esed[targetEdge] += sed;
        return;
    }
    const a = sim.ea[e];
    const b = sim.eb[e];
    const ealive = sim.ealive;
    const ewall = sim.ewall;
    const eL = sim.eL;
    const eR = sim.eR;
    const friver = sim.friver;
    const bk = sim.banks;
    const buf = bk ? bk.vEdges : null;
    let count = 0;
    const collect = (node) => {
        const list = sim.adj[node];
        if (!list)
            return;
        for (let k = 0; k < list.length; k++) {
            const nb = list[k];
            if (nb === e || !ealive[nb] || ewall[nb])
                continue;
            if (riverOnly && (eL[nb] >= 0 && friver[eL[nb]] === 1) === (eR[nb] >= 0 && friver[eR[nb]] === 1))
                continue;
            if (buf && count < buf.length) {
                let dup = false;
                for (let j = 0; j < count; j++) {
                    if (buf[j] === nb) {
                        dup = true;
                        break;
                    }
                }
                if (!dup)
                    buf[count++] = nb;
            }
        }
    };
    collect(a);
    collect(b);
    if (count > 0 && buf) {
        const share = sed / count;
        let given = 0;
        for (let j = 0; j < count - 1; j++) {
            sim.esed[buf[j]] += share;
            given += share;
        }
        sim.esed[buf[count - 1]] += sed - given;
        return;
    }
    // vanishing isolated droplet: leave a neat bar-height terrace, export any overflow so tiny pops never spike
    let left = sed;
    if (sim.map) {
        const mx = 0.5 * (sim.nx[a] + sim.nx[b]);
        const my = 0.5 * (sim.ny[a] + sim.ny[b]);
        const x0 = sim.cx - sim.hx;
        const y0 = sim.cy - sim.hy;
        const cx = ((mx - x0) * (sim.map.nx - 1)) / (2 * sim.hx);
        const cy = ((my - y0) * (sim.map.ny - 1)) / (2 * sim.hy);
        const localH = sampleStoredHeight(sim.map, cx, cy);
        const ceil = Math.min(MAX_BED_HEIGHT, localH + sim.params.barHeight * 1.35);
        const placed = applyBrush(sim.erosion, sim.map, cx, cy, left, sim.params.bedFloor, ceil, BAR_RADIUS, true);
        if (placed > 0) {
            sim.erosion.deposited += placed;
            left -= placed;
        }
    }
    if (left > 0)
        sim.erosion.exported += left;
}

/**
 * Direct collision impulse exchange between a bouncing particle and the exact hit bank segment.
 */
export function exchangeParticleHit(bk, sim, p, edge, preSpeed, normalSpeed) {
    if (!bk || edge < 0 || sim.ewall[edge] || !sim.ealive[edge])
        return;
    ensureEdgeBuffers(bk, sim.ea.length);
    const P = sim.params;
    const maxS = Math.max(1, P.maxSpeed);
    const impact = 0.35 + Math.min(2, Math.max(0, -normalSpeed) / maxS) * 1.15;
    bk.epress[edge] += impact * 0.42;
    const rate = P.shoreExchange;
    const capScale = P.sedimentCapacity;
    if (!(rate > 0) || !(capScale > 0) || !(P.segCapacity > 0))
        return;
    const vNorm = clamp(preSpeed / maxS, 0.06, 1.35);
    // head-on impact shear boosts particle capacity so fast outer-bank hits pick up sediment and free cut-bank room
    const hitBoost = 1 + Math.min(1.6, Math.max(0, -normalSpeed) / maxS * 2.2);
    const pCap = Math.max(1e-6, capScale * Math.pow(vNorm, 1.8) * hitBoost);
    const sP = (p.sediment || 0) / pCap;
    const eCap = edgeCapacity(sim, edge);
    const eSed = sim.esed[edge] || 0;
    const sE = eSed / eCap;
    const diff = sE - sP;
    if (Math.abs(diff) <= 1e-6)
        return;
    if (diff > 0) {
        const room = Math.max(0, pCap * 1.65 - p.sediment);
        const want = Math.min(eSed, room, diff * pCap * rate * 0.34 * impact);
        if (want > 0) {
            sim.esed[edge] = eSed - want;
            p.sediment += want;
        }
    }
    else {
        const want = Math.min(p.sediment, (-diff) * pCap * rate * 0.30 * impact);
        if (want > 0) {
            p.sediment -= want;
            sim.esed[edge] = eSed + want;
        }
    }
}

/**
 * Gentle mid-channel riverbed exchange scaled by params.bedExchange (no outer-bank reach or helical offset).
 */
export function exchangeBedParticle(er, sim, p, speed, dt) {
    const P = sim.params;
    const share = P.bedExchange;
    const capScale = P.sedimentCapacity;
    if (!(share > 0) || !(capScale > 0) || !sim.map)
        return;
    const maxS = Math.max(1, P.maxSpeed);
    const vNorm = clamp(speed / maxS, 0, 1.3);
    const capacity = capScale * Math.pow(vNorm, 1.25);
    const deficit = capacity - p.sediment;
    if (!(Math.abs(deficit) > 1e-10))
        return;
    const map = sim.map;
    const x0 = sim.cx - sim.hx;
    const y0 = sim.cy - sim.hy;
    const cx = ((p.x - x0) * (map.nx - 1)) / (2 * sim.hx);
    const cy = ((p.y - y0) * (map.ny - 1)) / (2 * sim.hy);
    const localBed = sampleStoredHeight(map, cx, cy);
    if (deficit > 0 && P.erodeRate > 0) {
        const fx = speed > 4 ? p.vx / speed : 0;
        const fy = speed > 4 ? p.vy / speed : 1;
        const aheadH = sampleStoredHeight(map, cx + fx * 5, cy + fy * 5);
        const floor = Math.max(P.bedFloor, Math.min(localBed, aheadH) - 0.002);
        const want = Math.min(deficit, deficit * P.erodeRate * share * dt);
        const delta = applyBrush(er, map, cx, cy, -want, floor, MAX_BED_HEIGHT, BED_RADIUS);
        if (delta < 0) {
            p.sediment -= delta;
            er.eroded -= delta;
        }
    }
    else if (deficit < 0 && P.depositRate > 0 && p.sediment > 0) {
        const want = Math.min(p.sediment, (-deficit) * P.depositRate * share * 0.55 * dt);
        const ceil = Math.min(MAX_BED_HEIGHT, localBed + 0.02);
        const delta = applyBrush(er, map, cx, cy, want, P.bedFloor, ceil, BED_RADIUS, true);
        if (delta > 0) {
            p.sediment -= delta;
            if (p.sediment < 0)
                p.sediment = 0;
            er.deposited += delta;
        }
    }
}

/**
 * Frame-level bank sediment update:
 * 1) Cache river-boundary edge geometry (outward normal, length, local wet bed, capacity).
 * 2) Near-wall gliding exchange between particles and closest shore segment.
 * 3) Front-strip erosion of hills into segment storage (slowed by over-capacity).
 * 4) Retreating-shore and over-capacity deposition onto newly exposed dry strips above river level.
 * 5) Segment-to-segment longshore drift downhill along total height gradient (+ bottom export).
 * 6) Snapshot node positions and clear per-frame pressure accumulator.
 */
export function stepBanks(bk, er, sim, dt) {
    const map = sim.map;
    if (!bk || !er || !map || !(dt > 0))
        return;
    const P = sim.params;
    const { nx, ny, nalive, ea, eb, eL, eR, ealive, ewall, friver, esed, adj } = sim;
    const nE = ea.length;
    ensureEdgeBuffers(bk, nE);
    ensureNodeBuffers(bk, nx.length);

    const x0 = sim.cx - sim.hx;
    const y0 = sim.cy - sim.hy;
    const y1 = sim.cy + sim.hy;
    const sx = (map.nx - 1) / (2 * sim.hx);
    const sy = (map.ny - 1) / (2 * sim.hy);
    const segCapBase = Math.max(1e-6, P.segCapacity);
    const invH = 1 / H_TARGET;

    const eoutX = bk.eoutX;
    const eoutY = bk.eoutY;
    const elen = bk.elen;
    const ecap = bk.ecap;
    const efill = bk.efill;
    const ebed = bk.ebed;
    const emx = bk.emx;
    const emy = bk.emy;
    const emxC = bk.emxC;
    const emyC = bk.emyC;
    const eriver = bk.eriver;
    const epress = bk.epress;
    const epressSmooth = bk.epressSmooth;
    const enet = bk.enet;

    // 1) Cache geometry and local river-bed elevation for every river-boundary film segment
    for (let e = 0; e < nE; e++) {
        eriver[e] = 0;
        enet[e] = 0;
        if (!ealive[e] || ewall[e]) {
            if (ealive[e] && ewall[e] && esed[e] > 0)
                releaseEdgeSediment(sim, e, -1);
            continue;
        }
        const L = eL[e];
        const R = eR[e];
        const rL = L >= 0 && friver[L] === 1;
        const rR = R >= 0 && friver[R] === 1;
        if (rL === rR) {
            // stranded dry-dry oxbow film or interior wall: return stored sediment cleanly to terrain
            if (esed[e] > 0)
                releaseEdgeSediment(sim, e, -1, true);
            continue;
        }
        const a = ea[e];
        const b = eb[e];
        const dx = nx[b] - nx[a];
        const dy = ny[b] - ny[a];
        const len = Math.hypot(dx, dy);
        if (!(len > 1e-4))
            continue;
        // (-dy, dx) points into eL; so outward away from the river flips sign when rL is wet
        const s = rL ? 1 : -1;
        const ox = (dy * s) / len;
        const oy = (-dx * s) / len;
        const mx = 0.5 * (nx[a] + nx[b]);
        const my = 0.5 * (ny[a] + ny[b]);
        const mxC = (mx - x0) * sx;
        const myC = (my - y0) * sy;
        const cap = segCapBase * Math.max(1.5 * invH, len * invH);
        const sed = esed[e] || 0;
        eriver[e] = 1;
        eoutX[e] = ox;
        eoutY[e] = oy;
        elen[e] = len;
        ecap[e] = cap;
        efill[e] = sed / cap;
        emx[e] = mx;
        emy[e] = my;
        emxC[e] = mxC;
        emyC[e] = myC;
        ebed[e] = sampleStoredHeight(map, mxC - ox * INNER_OFFSET_CELLS, myC - oy * INNER_OFFSET_CELLS);
    }

    // 2) Gliding near-wall particle <-> segment exchange (feeds inner banks too)
    const parts = sim.particles;
    const nP = parts.length;
    const shoreRate = P.shoreExchange;
    const capScale = P.sedimentCapacity;
    const maxS = Math.max(1, P.maxSpeed);
    const invMaxS = 1 / maxS;
    const glideR2 = GLIDE_BAND_PX * GLIDE_BAND_PX;
    const invGlide = 1 / GLIDE_BAND_PX;
    if (nP > 0 && shoreRate > 0 && capScale > 0 && P.segCapacity > 0) {
        for (let i = 0; i < nP; i++) {
            const p = parts[i];
            const scan = sim.filmScan(p.face);
            let bestE = -1;
            let bestD2 = glideR2;
            const px = p.x;
            const py = p.y;
            for (let k = 0; k < scan.length; k++) {
                const e = scan[k];
                if (!eriver[e])
                    continue;
                const a = ea[e];
                const b = eb[e];
                const dx = nx[b] - nx[a];
                const dy = ny[b] - ny[a];
                const l2 = dx * dx + dy * dy;
                if (l2 < 1e-6)
                    continue;
                let t = ((px - nx[a]) * dx + (py - ny[a]) * dy) / l2;
                t = t < 0 ? 0 : t > 1 ? 1 : t;
                const qx = nx[a] + dx * t;
                const qy = ny[a] + dy * t;
                const d2 = (px - qx) * (px - qx) + (py - qy) * (py - qy);
                if (d2 < bestD2) {
                    bestD2 = d2;
                    bestE = e;
                }
            }
            if (bestE < 0)
                continue;
            const d = Math.sqrt(bestD2);
            const w = 1 - d * invGlide;
            const w2 = w * w;
            const vn = p.vx * eoutX[bestE] + p.vy * eoutY[bestE];
            if (vn > -10)
                epress[bestE] += w2 * (0.28 + Math.max(0, vn) * invMaxS * 1.1);
            const sp = Math.hypot(p.vx, p.vy);
            const vNorm = clamp(sp * invMaxS, 0.06, 1.35);
            const approachBoost = vn > 0 ? 1 + Math.min(0.6, vn * invMaxS * 0.9) : 1;
            const pCap = Math.max(1e-6, capScale * Math.pow(vNorm, 1.8) * approachBoost);
            const sP = (p.sediment || 0) / pCap;
            const eCap = ecap[bestE];
            const eSed = esed[bestE] || 0;
            const sE = eSed / eCap;
            const diff = sE - sP;
            if (Math.abs(diff) <= 1e-6)
                continue;
            // near-wall exchange; slower inner-bend particles have higher sP and unload onto the shore
            const stepRate = shoreRate * 3.0 * w2 * dt;
            if (diff > 0) {
                const room = Math.max(0, pCap * 1.65 - p.sediment);
                const want = Math.min(eSed, room, diff * pCap * stepRate);
                if (want > 0) {
                    esed[bestE] = eSed - want;
                    p.sediment += want;
                }
            }
            else {
                const want = Math.min(p.sediment, (-diff) * pCap * stepRate);
                if (want > 0) {
                    p.sediment -= want;
                    esed[bestE] = eSed + want;
                }
            }
        }
    }

    // 3) Front-strip erosion (into segment) & 4) retreating / over-capacity deposition (above river level)
    const erodeRate = P.erodeRate;
    const depositRate = P.depositRate;
    const bedFloor = P.bedFloor;
    const barHeight = P.barHeight;
    const bankUndercut = P.bankUndercut;
    const refMove = Math.max(0.15, P.shrinkSpeed * dt);
    const prevX = bk.prevX;
    const prevY = bk.prevY;
    const prevValid = bk.prevValid;
    const spawnX = sim.riverSpawnX;
    const spawnY = sim.riverCrownY + 8;
    const protectR2 = 22 * 22;

    for (let e = 0; e < nE; e++) {
        if (!eriver[e]) {
            epress[e] = 0;
            epressSmooth[e] = 0;
            continue;
        }
        const a = ea[e];
        const b = eb[e];
        const lenScale = Math.max(1.5 * invH, elen[e] * invH);
        const ox = eoutX[e];
        const oy = eoutY[e];
        const mx = emx[e];
        const my = emy[e];
        const mxC = emxC[e];
        const myC = emyC[e];
        const localBed = ebed[e];
        const cap = ecap[e];
        const sed = esed[e] || 0;
        const sE = sed / cap;
        const over = sE > 1 ? sE - 1 : 0;
        const press = Math.min(3, epress[e]);
        const dsx = mx - spawnX;
        const dsy = my - spawnY;
        const nearCrown = dsx * dsx + dsy * dsy < protectR2;

        // compute normal displacement from last frame (guarded against topology swaps/splits)
        let retreat = 0;
        if (prevValid[a] && prevValid[b]) {
            const dmx = mx - 0.5 * (prevX[a] + prevX[b]);
            const dmy = my - 0.5 * (prevY[a] + prevY[b]);
            if (dmx * dmx + dmy * dmy < 36) {
                const moveOut = dmx * ox + dmy * oy;
                if (moveOut < 0)
                    retreat = -moveOut;
            }
        }

        // 3) Eat continuous front strip outside pressed/non-retreating banks (slowed smoothly above capacity)
        if (erodeRate > 0 && !nearCrown && press > 0.08 && retreat < refMove * 0.2) {
            const fxC = mxC + ox * FRONT_OFFSET_CELLS;
            const fyC = myC + oy * FRONT_OFFSET_CELLS;
            const frontH = sampleStoredHeight(map, fxC, fyC);
            const undercut = bankUndercut * Math.min(1.2, press * 0.65);
            const floor = Math.max(bedFloor, localBed - undercut);
            const headroom = frontH - floor;
            if (headroom > 1e-4) {
                const overSlow = over > 0 ? 1 + over * over * 6.0 : 1;
                const erodeScale = 1 / ((1 + 1.1 * sE * sE) * overSlow);
                // taller hills above the local bed resist push until chewed, so focus extra bite into rising hill faces
                const hillBonus = frontH > localBed ? 1 + Math.min(2.2, (frontH - localBed) * 38) : 1;
                const pushDrive = press * 0.9 * hillBonus;
                const want = erodeRate * lenScale * headroom * pushDrive * erodeScale * 22 * dt;
                if (want > 1e-8) {
                    const delta = applyBrush(er, map, fxC, fyC, -want, floor, MAX_BED_HEIGHT, FRONT_RADIUS);
                    if (delta < 0) {
                        esed[e] += -delta;
                        er.eroded += -delta;
                    }
                }
            }
        }

        // 4) Deposit as wall shrinks inward, when stocked calm inner banks build bars, and when calm & over-capacity
        const curSed = esed[e] || 0;
        if (depositRate > 0 && curSed > 1e-8 && !nearCrown) {
            const curFill = curSed / cap;
            const curOver = curFill > 1 ? curFill - 1 : 0;
            const calm = clamp(1 - (press * 0.85 + epressSmooth[e] * 0.55), 0, 1);
            const retreatRatio = retreat > refMove * 0.04 ? Math.min(3.2, retreat / refMove) * (0.25 + 0.75 * calm) : 0;
            // stocked, genuinely un-hit inner banks grow point-bar ramps that tilt flow back toward the outer bend
            const calmBuild = curFill > 0.30 && calm > 0.25 ? calm * calm * Math.min(1.0, curFill - 0.30) * 0.72 : 0;
            // over-capacity accelerates deposition and lets stuffed calm banks spill onto the shore
            const passive = curOver > 0.02 ? Math.min(2.2, curOver * 1.9) * calm * 0.95 : 0;
            const act = retreatRatio + calmBuild + passive;
            if (act > 0.02) {
                const depScale = 0.28 + 0.72 * curFill + curOver * 3.8;
                const targetTop = Math.min(MAX_BED_HEIGHT, localBed + barHeight * (1 + 0.4 * Math.min(1.5, curOver)));
                const bxC = mxC + ox * (BAR_OFFSET_CELLS + Math.min(0.8, retreat * 0.2));
                const byC = myC + oy * (BAR_OFFSET_CELLS + Math.min(0.8, retreat * 0.2));
                const want = Math.min(curSed, depositRate * lenScale * 0.036 * depScale * act * dt);
                if (want > 1e-8) {
                    const placed = applyBrush(er, map, bxC, byC, want, bedFloor, targetTop, BAR_RADIUS, true);
                    if (placed > 0) {
                        const rem = curSed - placed;
                        esed[e] = rem > 0 ? rem : 0;
                        er.deposited += placed;
                    }
                }
            }
        }
        epressSmooth[e] = epressSmooth[e] * 0.90 + press * 0.10;
        epress[e] = 0;
    }

    // 5) Multi-substep CFL-safe longshore drift downhill along total height gradient + overflow diffusion
    const driftRate = P.bankDrift;
    if (driftRate > 0) {
        const egrnd = bk.egrnd;
        for (let e = 0; e < nE; e++) {
            if (!eriver[e])
                continue;
            egrnd[e] = MAP.sampleGround(map, emxC[e], emyC[e]);
        }
        const vBuf = bk.vEdges;
        const nN = nx.length;
        const botCut = y1 - BOTTOM_EXPORT_PX;
        const subDt = dt / DRIFT_SUBSTEPS;
        const advGain = driftRate * DRIFT_SLOPE_GAIN * subDt;
        const diffGain = driftRate * 2.8 * subDt;
        const botGain = Math.min(0.95, driftRate * 14.0 * subDt);
        let storedSum = 0;
        for (let sub = 0; sub < DRIFT_SUBSTEPS; sub++) {
            for (let e = 0; e < nE; e++) {
                if (!eriver[e])
                    continue;
                efill[e] = (esed[e] || 0) / ecap[e];
                enet[e] = 0;
            }
            for (let v = 0; v < nN; v++) {
                if (!nalive[v])
                    continue;
                const list = adj[v];
                if (list.length < 2)
                    continue;
                let count = 0;
                for (let k = 0; k < list.length; k++) {
                    const e = list[k];
                    if (eriver[e] && count < vBuf.length)
                        vBuf[count++] = e;
                }
                if (count < 2)
                    continue;
                const cflCap = 0.42 / (count - 1);
                for (let p = 0; p < count; p++) {
                    const e1 = vBuf[p];
                    const g1 = egrnd[e1];
                    const s1 = esed[e1] || 0;
                    const f1 = efill[e1];
                    const c1 = ecap[e1];
                    for (let q = p + 1; q < count; q++) {
                        const e2 = vBuf[q];
                        const g2 = egrnd[e2];
                        const s2 = esed[e2] || 0;
                        const distC = Math.max(0.5, Math.hypot(emxC[e2] - emxC[e1], emyC[e2] - emyC[e1]));
                        const slope = (g1 - g2) / distC;
                        // upwind downhill transport along total ground gradient
                        let flux = 0;
                        if (slope > 0 && s1 > 0)
                            flux += slope * advGain * s1;
                        else if (slope < 0 && s2 > 0)
                            flux += slope * advGain * s2;
                        // fill-gradient equalization carries sediment across tiny local bumps & spreads overloaded banks
                        const minCap = c1 < ecap[e2] ? c1 : ecap[e2];
                        const maxF = f1 > efill[e2] ? f1 : efill[e2];
                        const spreadBoost = maxF > 0.7 ? 1 + (maxF - 0.7) * 3.5 : 1;
                        flux += diffGain * spreadBoost * (f1 - efill[e2]) * minCap;
                        if (flux > 0) {
                            const maxOut = s1 * cflCap;
                            if (flux > maxOut)
                                flux = maxOut;
                        }
                        else if (flux < 0) {
                            const maxOut = s2 * cflCap;
                            if (-flux > maxOut)
                                flux = -maxOut;
                        }
                        if (flux !== 0) {
                            enet[e1] -= flux;
                            enet[e2] += flux;
                        }
                    }
                }
            }
            storedSum = 0;
            for (let e = 0; e < nE; e++) {
                if (!ealive[e] || ewall[e])
                    continue;
                let s = (esed[e] || 0) + (eriver[e] ? enet[e] : 0);
                if (s < 0)
                    s = 0;
                if (eriver[e] && s > 0) {
                    const a = ea[e];
                    const b = eb[e];
                    if (ny[a] >= botCut || ny[b] >= botCut) {
                        const out = Math.min(s, botGain * s);
                        s -= out;
                        er.exported += out;
                    }
                }
                esed[e] = s;
                storedSum += s;
            }
        }
        bk.bankStored = storedSum;
    }
    else {
        let storedSum = 0;
        for (let e = 0; e < nE; e++) {
            if (ealive[e] && !ewall[e])
                storedSum += esed[e] || 0;
        }
        bk.bankStored = storedSum;
    }

    // 6) Snapshot node positions for next frame's retreat calculation
    snapshotNodes(bk, sim);
}

export function smoothBanksBed(er, sim, dt) {
    smoothRiverBed(er, sim, dt, BANKS_TALUS_SLOPE);
}

export function measureBanks(er, sim) {
    const base = measureErosion(er, sim);
    const { ealive, ewall, esed } = sim;
    let stored = 0;
    let comp = 0;
    let maxFill = 0;
    let overCapEdges = 0;
    let activeEdges = 0;
    for (let e = 0; e < ealive.length; e++) {
        if (!ealive[e] || ewall[e])
            continue;
        const s = esed[e] || 0;
        const y = s - comp;
        const t = stored + y;
        comp = (t - stored) - y;
        stored = t;
        const f = edgeFill(sim, e);
        if (f > maxFill)
            maxFill = f;
        if (f > 1)
            overCapEdges++;
        if (s > 1e-6)
            activeEdges++;
    }
    base.bankStored = stored;
    base.maxFill = maxFill;
    base.overCapEdges = overCapEdges;
    base.activeEdges = activeEdges;
    base.drift += stored;
    return base;
}
