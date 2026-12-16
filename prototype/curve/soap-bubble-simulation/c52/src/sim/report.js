// owns: compact plain-text parameter and topology reports for pasting into chat
// edit for: snapshot fields, chain export format, clipboard wiring

import REPORT from "../../../../../../report.js";
import { isErosionScene, isRiverScene } from "./Sim.js";
import { measureErosion } from "./erosion.js";
import { measureBanks } from "./banks.js";

const PROFILE_BANDS = 16;

function num(v, d = 1) {
    return Number.isFinite(v) ? v.toFixed(d) : String(v);
}

export function copyText(text) {
    return REPORT.copy(text);
}

export function formatParameters(sim, viewOpts = {}) {
    const P = sim.params;
    const lines = [];
    lines.push(
        `sim scene=${sim.scene} time=${num(sim.time, 2)} paused=${P.paused ? 1 : 0} W=${sim.W} H=${sim.H} topo=${sim.topo}`
    );
    if (isRiverScene(sim.scene)) {
        const nx = sim.map ? sim.map.nx : 0;
        const ny = sim.map ? sim.map.ny : 0;
        const mapView = viewOpts.mapView || (isErosionScene(sim.scene) ? "height" : "total");
        lines.push(
            `terrain seed=${Math.round(P.terrainSeed)} noise=${num(P.noise, 3)} tilt=${num(P.tilt, 3)} nx=${nx} ny=${ny} mapView=${mapView}`
        );
        lines.push(
            `river spawnRate=${num(P.spawnRate, 0)} shrinkSpeed=${num(P.shrinkSpeed, 0)} gravity=${num(P.riverGravity, 0)} inertia=${num(P.inertia, 2)} bounce=${num(P.bounce, 2)} wallPush=${num(P.wallPush, 0)} particleSpread=${num(P.particleSpread, 0)} spawnSpread=${num(P.spawnSpread, 0)} maxSpeed=${num(P.maxSpeed, 0)} maxParticles=${Math.round(P.maxParticles)}`
        );
        if (isErosionScene(sim.scene)) {
            lines.push(
                `erosion erodeRate=${num(P.erodeRate, 2)} depositRate=${num(P.depositRate, 2)} sedimentCapacity=${num(P.sedimentCapacity, 4)} sourceSediment=${num(P.sourceSediment, 2)} bankErode=${num(P.bankErode, 2)} bankResistance=${num(P.bankResistance, 0)} helicalShift=${num(P.helicalShift, 2)} bedSmooth=${num(P.bedSmooth, 2)} bankSlump=${num(P.bankSlump, 2)} bedFloor=${num(P.bedFloor, 3)}`
            );
        }
        if (sim.scene === "banks") {
            lines.push(
                `banks segCapacity=${num(P.segCapacity, 3)} shoreExchange=${num(P.shoreExchange, 2)} bedExchange=${num(P.bedExchange, 2)} barHeight=${num(P.barHeight, 3)} bankDrift=${num(P.bankDrift, 2)} bankUndercut=${num(P.bankUndercut, 3)}`
            );
        }
    }
    else if (sim.scene === "particles") {
        lines.push(`particles gravity=${P.gravity ? 1 : 0}`);
    }
    lines.push(
        `film tension=${num(P.tension, 1)} elasticity=${num(P.elasticity, 0)} returnSpeed=${num(P.returnSpeed, 0)} friction=${num(P.friction, 1)} angleRate=${num(P.angleRate, 1)}`
    );
    lines.push(
        `brush radius=${num(P.brushRadius, 0)} magnet=${num(P.magnet, 2)} dots=${viewOpts.dots === false ? 0 : 1} fill=${viewOpts.fill === false ? 0 : 1}`
    );
    return lines.join("\n");
}

function extractFilmChains(sim) {
    const { nx, ny, nalive, nwall, adj, ea, eb, eL, eR, ealive, ewall } = sim;
    const nN = nx.length;
    const nE = ea.length;
    const filmDeg = new Int32Array(nN);
    for (let e = 0; e < nE; e++) {
        if (!ealive[e] || ewall[e])
            continue;
        filmDeg[ea[e]]++;
        filmDeg[eb[e]]++;
    }
    const visited = new Uint8Array(nE);
    const chains = [];
    const walk = (startNode, startEdge, closed) => {
        const pts = [startNode];
        let e = startEdge;
        let cur = startNode;
        const forward0 = ea[e] === cur;
        const L = forward0 ? eL[e] : eR[e];
        const R = forward0 ? eR[e] : eL[e];
        let len = 0;
        let guard = 0;
        while (guard++ <= nE + 2) {
            visited[e] = 1;
            const next = ea[e] === cur ? eb[e] : ea[e];
            len += Math.hypot(nx[next] - nx[cur], ny[next] - ny[cur]);
            pts.push(next);
            cur = next;
            if (closed) {
                if (cur === startNode)
                    break;
            }
            else if (filmDeg[cur] !== 2 || nwall[cur]) {
                break;
            }
            const list = adj[cur];
            let nextEdge = -1;
            for (let k = 0; k < list.length; k++) {
                const cand = list[k];
                if (cand !== e && ealive[cand] && !ewall[cand] && !visited[cand]) {
                    nextEdge = cand;
                    break;
                }
            }
            if (nextEdge < 0)
                break;
            e = nextEdge;
        }
        chains.push({ closed, u: startNode, v: cur, L, R, len, pts });
    };
    for (let i = 0; i < nN; i++) {
        if (!nalive[i] || filmDeg[i] === 0)
            continue;
        if (filmDeg[i] === 2 && !nwall[i])
            continue;
        const list = adj[i];
        for (let k = 0; k < list.length; k++) {
            const e = list[k];
            if (ealive[e] && !ewall[e] && !visited[e])
                walk(i, e, false);
        }
    }
    for (let e = 0; e < nE; e++) {
        if (ealive[e] && !ewall[e] && !visited[e])
            walk(ea[e], e, true);
    }
    return chains;
}

function buildRiverProfile(sim) {
    const { nx, ny, ea, eb, eL, eR, ealive, friver, particles } = sim;
    const y0 = sim.cy - sim.hy;
    const h = 2 * sim.hy;
    const rows = [];
    const centers = [];
    let wSum = 0;
    let wCount = 0;
    let wMin = Infinity;
    let wMax = 0;
    let xcMin = Infinity;
    let xcMax = -Infinity;
    const halfBand = h / (2 * PROFILE_BANDS);
    for (let b = 0; b < PROFILE_BANDS; b++) {
        const y = y0 + ((b + 0.5) / PROFILE_BANDS) * h;
        const xs = [];
        for (let e = 0; e < ea.length; e++) {
            if (!ealive[e])
                continue;
            const rL = eL[e] >= 0 && friver[eL[e]] === 1;
            const rR = eR[e] >= 0 && friver[eR[e]] === 1;
            if (rL === rR)
                continue;
            const ay = ny[ea[e]];
            const by = ny[eb[e]];
            if ((ay > y) === (by > y))
                continue;
            const x = nx[ea[e]] + ((y - ay) / (by - ay)) * (nx[eb[e]] - nx[ea[e]]);
            xs.push(x);
        }
        xs.sort((a, c) => a - c);
        const spans = [];
        let w = 0;
        for (let k = 0; k + 1 < xs.length; k += 2) {
            spans.push(`${num(xs[k], 1)}-${num(xs[k + 1], 1)}`);
            w += xs[k + 1] - xs[k];
        }
        let pCount = 0;
        for (let i = 0; i < particles.length; i++) {
            if (Math.abs(particles[i].y - y) <= halfBand)
                pCount++;
        }
        const xc = xs.length >= 2 ? 0.5 * (xs[0] + xs[xs.length - 1]) : NaN;
        if (w > 0) {
            wSum += w;
            wCount++;
            if (w < wMin)
                wMin = w;
            if (w > wMax)
                wMax = w;
            if (xc < xcMin)
                xcMin = xc;
            if (xc > xcMax)
                xcMax = xc;
            centers.push(xc, y);
        }
        rows.push(
            `profile y=${num(y, 1)} spans=${spans.length ? spans.join(",") : "none"} width=${num(w, 1)} center=${Number.isFinite(xc) ? num(xc, 1) : "-"} particles=${pCount}`
        );
    }
    let pathLen = 0;
    for (let i = 2; i < centers.length; i += 2)
        pathLen += Math.hypot(centers[i] - centers[i - 2], centers[i + 1] - centers[i - 1]);
    const straight = centers.length >= 4
        ? Math.hypot(centers[centers.length - 2] - centers[0], centers[centers.length - 1] - centers[1])
        : 0;
    return {
        rows,
        meanWidth: wCount ? wSum / wCount : 0,
        minWidth: wCount ? wMin : 0,
        maxWidth: wMax,
        swing: wCount ? xcMax - xcMin : 0,
        sinuosity: straight > 1 ? pathLen / straight : 1,
    };
}

export function formatTopology(sim, viewOpts = {}) {
    const isRiver = isRiverScene(sim.scene);
    const isErosion = isErosionScene(sim.scene);
    const lines = [formatParameters(sim, viewOpts)];
    const { nx, ny, nalive, nwall, npinned, adj, ea, eb, ealive, ewall, falive, farea, fperim, fP, friver, particles } = sim;
    let nodes = 0;
    let filmNodes = 0;
    let wallNodes = 0;
    let pinnedCount = 0;
    let junctions = 0;
    const pinnedList = [];
    const junctionLines = [];
    for (let i = 0; i < nx.length; i++) {
        if (!nalive[i])
            continue;
        nodes++;
        if (nwall[i])
            wallNodes++;
        else
            filmNodes++;
        if (npinned[i]) {
            pinnedCount++;
            pinnedList.push(`${i}:${num(nx[i], 1)},${num(ny[i], 1)}`);
        }
        if (adj[i].length >= 3) {
            junctions++;
            junctionLines.push(
                `junction id=${i} deg=${adj[i].length} wall=${nwall[i]} pinned=${npinned[i]} x=${num(nx[i], 1)} y=${num(ny[i], 1)}`
            );
        }
    }
    let edges = 0;
    let filmEdges = 0;
    let wallEdges = 0;
    for (let e = 0; e < ea.length; e++) {
        if (!ealive[e])
            continue;
        edges++;
        if (ewall[e])
            wallEdges++;
        else
            filmEdges++;
    }
    const faceLoops = new Int32Array(falive.length);
    const groups = sim.getFaceLoops();
    for (let g = 0; g < groups.length; g++) {
        const f = groups[g].face;
        if (f >= 0 && f < faceLoops.length)
            faceLoops[f] = groups[g].loops.length;
    }
    const faceParticles = new Int32Array(falive.length);
    let vSum = 0;
    let vMax = 0;
    let stuck = 0;
    let escaped = 0;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        const v = Math.hypot(p.vx, p.vy);
        vSum += v;
        if (v > vMax)
            vMax = v;
        if (v < 8)
            stuck++;
        if (p.y < minY)
            minY = p.y;
        if (p.y > maxY)
            maxY = p.y;
        const f = sim.locate(p.x, p.y);
        if (f >= 0 && f < faceParticles.length)
            faceParticles[f]++;
        if (isRiver && !(f >= 0 && friver[f] === 1))
            escaped++;
    }
    let faces = 0;
    let riverFaces = 0;
    let riverArea = 0;
    let riverPerim = 0;
    const faceLines = [];
    for (let f = 0; f < falive.length; f++) {
        if (!falive[f])
            continue;
        faces++;
        const isR = friver[f] === 1;
        if (isR) {
            riverFaces++;
            riverArea += farea[f];
            riverPerim += fperim[f];
        }
        faceLines.push(
            `face id=${f} river=${isR ? 1 : 0} area=${num(farea[f], 0)} perim=${num(fperim[f], 0)} p=${num(fP[f], 3)} particles=${faceParticles[f]} loops=${faceLoops[f]}`
        );
    }
    lines.push(
        `counts nodes=${nodes} filmNodes=${filmNodes} wallNodes=${wallNodes} pinned=${pinnedCount} junctions=${junctions} edges=${edges} filmEdges=${filmEdges} wallEdges=${wallEdges} faces=${faces} riverFaces=${riverFaces} particles=${particles.length} spawned=${sim.particlesSpawned} removed=${sim.particlesRemoved} reachedBottom=${sim.riverReachedBottom ? 1 : 0}`
    );
    if (particles.length > 0 || isRiver || sim.scene === "particles") {
        const nP = particles.length;
        lines.push(
            `particles count=${nP} avgSpeed=${num(nP ? vSum / nP : 0, 1)} maxSpeed=${num(vMax, 1)} stuck=${stuck} escaped=${escaped} minY=${nP ? num(minY, 1) : "-"} maxY=${nP ? num(maxY, 1) : "-"}`
        );
    }
    if (isRiver) {
        const prof = buildRiverProfile(sim);
        lines.push(
            `riverMetrics area=${num(riverArea, 0)} perim=${num(riverPerim, 0)} meanWidth=${num(prof.meanWidth, 1)} minWidth=${num(prof.minWidth, 1)} maxWidth=${num(prof.maxWidth, 1)} swing=${num(prof.swing, 1)} sinuosity=${num(prof.sinuosity, 3)}`
        );
        if (isErosion && sim.erosion && sim.map) {
            const isBanks = sim.scene === "banks";
            const m = isBanks ? measureBanks(sim.erosion, sim) : measureErosion(sim.erosion, sim);
            lines.push(
                `erosionMetrics input=${num(m.input, 3)} eroded=${num(m.eroded, 3)} deposited=${num(m.deposited, 3)} suspended=${num(m.suspended, 3)} exported=${num(m.exported, 3)} terrainDelta=${num(m.terrainDelta, 3)} drift=${Number.isFinite(m.drift) ? m.drift.toExponential(2) : String(m.drift)} minDelta=${num(m.minDelta, 4)} maxDelta=${num(m.maxDelta, 4)} wetCells=${m.wetCells} wetRoughness=${num(m.wetRoughness, 5)} wetRoughness0=${num(m.wetRoughness0, 5)}`
            );
            if (isBanks) {
                lines.push(
                    `bankMetrics bankStored=${num(m.bankStored, 3)} maxFill=${num(m.maxFill, 3)} overCapEdges=${m.overCapEdges} activeEdges=${m.activeEdges}`
                );
            }
        }
        lines.push(`spawn x=${num(sim.riverSpawnX, 1)} y=${num(sim.riverSpawnY, 1)} crownY=${num(sim.riverCrownY, 1)} face=${sim.riverFace}`);
        lines.push(...prof.rows);
    }
    if (pinnedList.length > 0)
        lines.push(`pinned ${pinnedList.join(" ")}`);
    lines.push(...junctionLines);
    lines.push(...faceLines);
    const chains = extractFilmChains(sim);
    for (let i = 0; i < chains.length; i++) {
        const c = chains[i];
        const coords = [];
        for (let k = 0; k < c.pts.length; k++) {
            const id = c.pts[k];
            coords.push(`${num(nx[id], 1)},${num(ny[id], 1)}`);
        }
        lines.push(
            `chain id=${i} closed=${c.closed ? 1 : 0} u=${c.u} v=${c.v} L=${c.L} R=${c.R} n=${c.pts.length} len=${num(c.len, 1)} pts=${coords.join(" ")}`
        );
    }
    return lines.join("\n");
}
