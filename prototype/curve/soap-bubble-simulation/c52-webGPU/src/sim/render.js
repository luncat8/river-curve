import { haloWidth, isErosionScene, isRiverScene } from "./Sim";
import { edgeFill } from "./banks";
const TWO_PI = Math.PI * 2;
const HEIGHT_VIEW_RANGE = 0.15;
const EROSION_HEIGHT_MIN = -0.025;
const EROSION_HEIGHT_SPAN = 0.16;
const DELTA_VIEW_RANGE = 0.04;
const CONTOUR_STEP = 0.02;
const GRADIENT_VIEW_RANGE = 0.004;
const GRADIENT_ARROW_STRIDE = 6;
const TERRAIN_RAMP = [
    0.00, 16, 26, 36,
    0.10, 26, 52, 62,
    0.25, 46, 84, 68,
    0.45, 104, 118, 76,
    0.65, 154, 146, 112,
    0.82, 196, 186, 170,
    1.00, 246, 248, 250,
];
const SLOPE_RAMP = [
    0.00, 14, 24, 34,
    0.30, 30, 74, 96,
    0.55, 66, 128, 104,
    0.78, 150, 160, 96,
    1.00, 236, 214, 128,
];
const DELTA_RAMP = [
    0.00, 22, 122, 186,
    0.25, 48, 172, 206,
    0.50, 24, 30, 42,
    0.75, 206, 148, 68,
    1.00, 248, 212, 128,
];
const SED_BAND_CUTS = [-1, 0.35, 0.65, 1.0, Infinity];
const SED_BAND_FILLS = ["#86e4ff", "#d8f6ff", "#f6dc9b", "#ffb65c"];
const BANK_BAND_CUTS = [-1, 0.25, 0.6, 1.0, Infinity];
const BANK_BAND_STROKES = [
    "rgba(220,242,255,0.82)",
    "rgba(248,236,196,0.92)",
    "rgba(252,196,92,0.96)",
    "rgba(242,118,52,1.00)",
];
const BANK_BAND_WIDTHS = [1.5, 2.1, 2.7, 3.4];
const terrainCache = {
    canvas: null,
    ctx: null,
    image: null,
    map: null,
    version: -1,
    view: "",
    isErosion: false,
};
const rgbScratch = new Float32Array(3);
function rampColor(ramp, t, out) {
    const v = t < 0 ? 0 : t > 1 ? 1 : t;
    let k = 0;
    while (k + 4 < ramp.length && v > ramp[k + 4])
        k += 4;
    if (k + 4 >= ramp.length)
        k = ramp.length - 4;
    const span = ramp[k + 4] - ramp[k];
    const a = span > 0 ? Math.min(1, Math.max(0, (v - ramp[k]) / span)) : 0;
    out[0] = ramp[k + 1] + (ramp[k + 5] - ramp[k + 1]) * a;
    out[1] = ramp[k + 2] + (ramp[k + 6] - ramp[k + 2]) * a;
    out[2] = ramp[k + 3] + (ramp[k + 7] - ramp[k + 3]) * a;
}
export function ensureTerrainCanvas(map, version, view, erosion, isErosion) {
    const mode = view === "delta" && !erosion ? "total" : view;
    if (terrainCache.map === map &&
        terrainCache.version === version &&
        terrainCache.view === mode &&
        terrainCache.isErosion === isErosion &&
        terrainCache.canvas)
        return terrainCache.canvas;
    const nx = map.nx;
    const ny = map.ny;
    if (!terrainCache.canvas || terrainCache.canvas.width !== nx || terrainCache.canvas.height !== ny) {
        terrainCache.canvas = document.createElement("canvas");
        terrainCache.canvas.width = nx;
        terrainCache.canvas.height = ny;
        terrainCache.ctx = terrainCache.canvas.getContext("2d");
        terrainCache.image = terrainCache.ctx.createImageData(nx, ny);
    }
    const data = terrainCache.image.data;
    const h = map.heights;
    const h0 = erosion ? erosion.initialHeights : null;
    const tilt = map.tilt > 0 ? map.tilt : 0;
    const totalRange = HEIGHT_VIEW_RANGE + 2 * tilt;
    const totalBase = -tilt - (isErosion ? 0.025 : 0);
    const invTotal = 1 / (totalRange + (isErosion ? 0.025 : 0));
    const invDelta = 1 / (2 * DELTA_VIEW_RANGE);
    for (let y = 0; y < ny; y++) {
        const upOff = y > 0 ? -nx : 0;
        const dnOff = y < ny - 1 ? nx : 0;
        const invDy = y > 0 && y < ny - 1 ? 0.5 : 1;
        for (let x = 0; x < nx; x++) {
            const i = x + y * nx;
            const hi = h[i];
            if (mode === "delta") {
                const dh = hi - h0[i];
                rampColor(DELTA_RAMP, 0.5 + dh * invDelta, rgbScratch);
                const lt = x > 0 ? i - 1 : i;
                const rt = x < nx - 1 ? i + 1 : i;
                const hx = (h[rt] - h[lt]) * (x > 0 && x < nx - 1 ? 0.5 : 1);
                const hy = (h[i + dnOff] - h[i + upOff]) * invDy;
                const shade = Math.max(0.76, Math.min(1.24, 1 - (hx + hy) * 58));
                rgbScratch[0] *= shade;
                rgbScratch[1] *= shade;
                rgbScratch[2] *= shade;
            }
            else if (mode === "height") {
                const t = isErosion ? (hi - EROSION_HEIGHT_MIN) / EROSION_HEIGHT_SPAN : hi / HEIGHT_VIEW_RANGE;
                rampColor(TERRAIN_RAMP, t, rgbScratch);
            }
            else if (mode === "total") {
                rampColor(TERRAIN_RAMP, (map.groundAt(i) - totalBase) * invTotal, rgbScratch);
            }
            else {
                const left = x > 0 ? i - 1 : i;
                const right = x < nx - 1 ? i + 1 : i;
                const gx = (map.groundAt(right) - map.groundAt(left)) * (x > 0 && x < nx - 1 ? 0.5 : 1);
                const gy = (map.groundAt(i + dnOff) - map.groundAt(i + upOff)) * invDy;
                rampColor(SLOPE_RAMP, Math.sqrt(gx * gx + gy * gy) / GRADIENT_VIEW_RANGE, rgbScratch);
            }
            if (isErosion && (mode === "height" || mode === "total")) {
                const lt = x > 0 ? i - 1 : i;
                const rt = x < nx - 1 ? i + 1 : i;
                const hx = (h[rt] - h[lt]) * (x > 0 && x < nx - 1 ? 0.5 : 1);
                const hy = (h[i + dnOff] - h[i + upOff]) * invDy;
                // NW directional relief + faint topographic contours reveal carved cut banks and smoothed flat beds
                let shade = Math.max(0.74, Math.min(1.28, 1 - (hx * 0.78 + hy * 0.62) * 86));
                const gMag = Math.hypot(hx, hy);
                if (gMag > 0.0005) {
                    const phase = ((hi / CONTOUR_STEP) % 1 + 1) % 1;
                    const dist = phase < 0.5 ? phase : 1 - phase;
                    const lineW = Math.min(0.18, (gMag / CONTOUR_STEP) * 0.75);
                    if (dist < lineW)
                        shade *= 0.88 + 0.12 * (dist / lineW);
                }
                let r = rgbScratch[0] * shade;
                let g = rgbScratch[1] * shade;
                let b = rgbScratch[2] * shade;
                if (h0) {
                    const dh = hi - h0[i];
                    if (dh > 0.002) {
                        const a = Math.min(0.32, (dh - 0.002) * 14);
                        r += (244 - r) * a;
                        g += (206 - g) * a;
                        b += (132 - b) * a;
                    }
                    else if (dh < -0.002) {
                        const a = Math.min(0.28, (-dh - 0.002) * 6.5);
                        r += (22 - r) * a;
                        g += (58 - g) * a;
                        b += (88 - b) * a;
                    }
                }
                rgbScratch[0] = r;
                rgbScratch[1] = g;
                rgbScratch[2] = b;
            }
            const p = i * 4;
            data[p] = rgbScratch[0];
            data[p + 1] = rgbScratch[1];
            data[p + 2] = rgbScratch[2];
            data[p + 3] = 255;
        }
    }
    terrainCache.ctx.putImageData(terrainCache.image, 0, 0);
    terrainCache.map = map;
    terrainCache.version = version;
    terrainCache.view = mode;
    terrainCache.isErosion = isErosion;
    return terrainCache.canvas;
}
function drawDownhillArrows(ctx, map, x0, y0, w, h) {
    const nx = map.nx;
    const ny = map.ny;
    const sx = w / nx;
    const sy = h / ny;
    const len = Math.min(sx, sy) * 2.1;
    ctx.strokeStyle = "rgba(238, 246, 255, 0.36)";
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    for (let y = GRADIENT_ARROW_STRIDE / 2; y < ny; y += GRADIENT_ARROW_STRIDE) {
        for (let x = GRADIENT_ARROW_STRIDE / 2; x < nx; x += GRADIENT_ARROW_STRIDE) {
            const i = x + y * nx;
            const left = x > 0 ? i - 1 : i;
            const right = x < nx - 1 ? i + 1 : i;
            const up = y > 0 ? i - nx : i;
            const down = y < ny - 1 ? i + nx : i;
            const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
            const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
            const mag = Math.sqrt(gx * gx + gy * gy);
            if (!(mag > 1e-9))
                continue;
            const ux = -gx / mag;
            const uy = -gy / mag;
            const cx = x0 + (x + 0.5) * sx;
            const cy = y0 + (y + 0.5) * sy;
            const tx = cx + ux * len;
            const ty = cy + uy * len;
            ctx.moveTo(cx - ux * len, cy - uy * len);
            ctx.lineTo(tx, ty);
            ctx.lineTo(tx - (ux * 0.65 - uy * 0.45) * 3.2, ty - (uy * 0.65 + ux * 0.45) * 3.2);
            ctx.moveTo(tx, ty);
            ctx.lineTo(tx - (ux * 0.65 + uy * 0.45) * 3.2, ty - (uy * 0.65 - ux * 0.45) * 3.2);
        }
    }
    ctx.stroke();
}
function borderPath(ctx, sim) {
    const x0 = sim.cx - sim.hx;
    const y0 = sim.cy - sim.hy;
    const x1 = sim.cx + sim.hx;
    const y1 = sim.cy + sim.hy;
    const r = sim.corner;
    ctx.beginPath();
    ctx.moveTo(x0 + r, y0);
    ctx.arcTo(x1, y0, x1, y1, r);
    ctx.arcTo(x1, y1, x0, y1, r);
    ctx.arcTo(x0, y1, x0, y0, r);
    ctx.arcTo(x0, y0, x1, y0, r);
    ctx.closePath();
}
export function render(ctx, sim, view, opts) {
    const { scale, ox, oy, dpr, w, h } = view;
    const { nx, ny, nalive, nwall, npinned, adj, ea, eb, ealive, ewall } = sim;
    const isRiver = isRiverScene(sim.scene);
    const isErosion = isErosionScene(sim.scene);
    const isBanks = sim.scene === "banks";
    const mapView = opts.mapView || (isErosion ? "height" : "total");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#05070b";
    ctx.fillRect(0, 0, w, h);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";
    const lite = opts.lite;
    // ---- the vessel
    borderPath(ctx, sim);
    if (isRiver && sim.map && mapView !== "off") {
        ctx.save();
        ctx.clip();
        const x0 = sim.cx - sim.hx;
        const y0 = sim.cy - sim.hy;
        const bw = 2 * sim.hx;
        const bh = 2 * sim.hy;
        const tex = ensureTerrainCanvas(sim.map, sim.mapVersion, mapView, isErosion ? sim.erosion : null, isErosion);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tex, x0, y0, bw, bh);
        // subtle dim glaze so bright river banks and droplets read clearly across light terrain
        ctx.fillStyle = mapView === "gradient" || mapView === "delta"
            ? "rgba(5,8,14,0.12)"
            : isErosion
                ? "rgba(5,8,14,0.20)"
                : "rgba(5,8,14,0.30)";
        ctx.fillRect(x0, y0, bw, bh);
        if (mapView === "gradient" && !lite)
            drawDownhillArrows(ctx, sim.map, x0, y0, bw, bh);
        ctx.restore();
    }
    else {
        const bg = ctx.createRadialGradient(sim.cx, sim.cy * 0.8, 0, sim.cx, sim.cy, Math.max(sim.hx, sim.hy) * 1.1);
        bg.addColorStop(0, "#0d1422");
        bg.addColorStop(1, "#070a12");
        ctx.fillStyle = bg;
        ctx.fill();
    }
    // ---- cells: translucent water tint in river scene; thin-film interference elsewhere
    if (opts.fill) {
        const groups = sim.getFaceLoops();
        const hover = sim.hoverFace;
        for (let g = 0; g < groups.length; g++) {
            const f = groups[g].face;
            const loops = groups[g].loops;
            if (isRiver) {
                const riverCell = sim.friver[f] === 1;
                if (!riverCell && f !== hover)
                    continue;
                ctx.beginPath();
                for (let l = 0; l < loops.length; l++) {
                    const loop = loops[l];
                    ctx.moveTo(nx[loop[0]], ny[loop[0]]);
                    for (let i = 1; i < loop.length; i++)
                        ctx.lineTo(nx[loop[i]], ny[loop[i]]);
                    ctx.closePath();
                }
                ctx.fillStyle = riverCell
                    ? isErosion
                        ? (mapView === "delta"
                            ? (f === hover ? "rgba(62,188,248,0.22)" : "rgba(38,162,232,0.14)")
                            : (f === hover ? "rgba(56,178,240,0.36)" : "rgba(32,150,220,0.26)"))
                        : (f === hover ? "rgba(62,188,248,0.44)" : "rgba(38,162,232,0.34)")
                    : "rgba(255,255,255,0.03)";
                ctx.fill("evenodd");
                continue;
            }
            const hue = 172 + sim.fhue[f] * 158; // teal → blue → violet → magenta
            const p = sim.fP[f];
            let a = 0.15 + (p - 1) * 0.7;
            if (a < 0.05)
                a = 0.05;
            else if (a > 0.5)
                a = 0.5;
            if (f === hover)
                a += 0.07;
            ctx.beginPath();
            for (let l = 0; l < loops.length; l++) {
                const loop = loops[l];
                ctx.moveTo(nx[loop[0]], ny[loop[0]]);
                for (let i = 1; i < loop.length; i++)
                    ctx.lineTo(nx[loop[i]], ny[loop[i]]);
                ctx.closePath();
            }
            ctx.fillStyle = `hsla(${hue.toFixed(0)},78%,62%,${a.toFixed(3)})`;
            ctx.fill("evenodd");
        }
    }
    // ---- films
    const nE = ea.length;
    ctx.beginPath();
    for (let e = 0; e < nE; e++) {
        if (!ealive[e] || ewall[e])
            continue;
        const a = ea[e];
        const b = eb[e];
        ctx.moveTo(nx[a], ny[a]);
        ctx.lineTo(nx[b], ny[b]);
    }
    if (!lite) {
        if (isErosion) {
            ctx.strokeStyle = "rgba(6,12,20,0.42)";
            ctx.lineWidth = 4.6;
            ctx.stroke();
        }
        ctx.strokeStyle = isRiver ? "rgba(120,210,255,0.22)" : "rgba(140,200,255,0.10)";
        ctx.lineWidth = isRiver ? 6 : 5;
        ctx.stroke();
    }
    if (isBanks) {
        if (!lite) {
            ctx.beginPath();
            for (let e = 0; e < nE; e++) {
                if (!ealive[e] || ewall[e])
                    continue;
                const fill = edgeFill(sim, e);
                if (fill <= 0.6)
                    continue;
                const a = ea[e];
                const b = eb[e];
                ctx.moveTo(nx[a], ny[a]);
                ctx.lineTo(nx[b], ny[b]);
            }
            ctx.strokeStyle = "rgba(255,172,72,0.34)";
            ctx.lineWidth = 6.8;
            ctx.lineCap = "round";
            ctx.stroke();
        }
        ctx.lineCap = "round";
        for (let band = 0; band < 4; band++) {
            const lo = BANK_BAND_CUTS[band];
            const hi = BANK_BAND_CUTS[band + 1];
            ctx.beginPath();
            for (let e = 0; e < nE; e++) {
                if (!ealive[e] || ewall[e])
                    continue;
                const fill = edgeFill(sim, e);
                if (fill <= lo || fill > hi)
                    continue;
                const a = ea[e];
                const b = eb[e];
                ctx.moveTo(nx[a], ny[a]);
                ctx.lineTo(nx[b], ny[b]);
            }
            ctx.strokeStyle = BANK_BAND_STROKES[band];
            ctx.lineWidth = BANK_BAND_WIDTHS[band];
            ctx.stroke();
        }
        ctx.lineCap = "butt";
    }
    else {
        ctx.strokeStyle = isRiver ? "rgba(236,248,255,0.88)" : "rgba(222,238,255,0.58)";
        ctx.lineWidth = isRiver ? 1.6 : 1.1;
        ctx.stroke();
    }
    // ---- border
    ctx.beginPath();
    for (let e = 0; e < nE; e++) {
        if (!ealive[e] || !ewall[e])
            continue;
        const a = ea[e];
        const b = eb[e];
        ctx.moveTo(nx[a], ny[a]);
        ctx.lineTo(nx[b], ny[b]);
    }
    if (!lite) {
        ctx.strokeStyle = "rgba(160,205,255,0.10)";
        ctx.lineWidth = 7;
        ctx.stroke();
    }
    ctx.strokeStyle = "rgba(240,246,255,0.8)";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // ---- dots
    const nN = nx.length;
    if (opts.dots) {
        ctx.beginPath();
        for (let i = 0; i < nN; i++) {
            if (!nalive[i] || !nwall[i] || adj[i].length >= 3)
                continue;
            const x = nx[i];
            const y = ny[i];
            if (lite)
                ctx.rect(x - 1, y - 1, 2, 2);
            else {
                ctx.moveTo(x + 1.15, y);
                ctx.arc(x, y, 1.15, 0, TWO_PI);
            }
        }
        ctx.fillStyle = "rgba(240,246,255,0.75)";
        ctx.fill();
        ctx.beginPath();
        for (let i = 0; i < nN; i++) {
            if (!nalive[i] || nwall[i] || adj[i].length >= 3)
                continue;
            const x = nx[i];
            const y = ny[i];
            if (lite)
                ctx.rect(x - 1.6, y - 1.6, 3.2, 3.2);
            else {
                ctx.moveTo(x + 1.75, y);
                ctx.arc(x, y, 1.75, 0, TWO_PI);
            }
        }
        ctx.fillStyle = "#f4faff";
        ctx.fill();
    }
    // ---- junctions
    ctx.beginPath();
    for (let i = 0; i < nN; i++) {
        if (!nalive[i] || adj[i].length < 3)
            continue;
        const x = nx[i];
        const y = ny[i];
        ctx.moveTo(x + 5.2, y);
        ctx.arc(x, y, 5.2, 0, TWO_PI);
    }
    ctx.fillStyle = "rgba(255,184,107,0.16)";
    ctx.fill();
    ctx.beginPath();
    for (let i = 0; i < nN; i++) {
        if (!nalive[i] || adj[i].length < 3)
            continue;
        const x = nx[i];
        const y = ny[i];
        ctx.moveTo(x + 2.6, y);
        ctx.arc(x, y, 2.6, 0, TWO_PI);
    }
    ctx.fillStyle = "#ffb86b";
    ctx.fill();
    // ---- fixed crown anchors
    if (isRiver && !lite) {
        ctx.beginPath();
        ctx.arc(sim.riverSpawnX, sim.riverCrownY + 8, Math.max(8, sim.riverSpawnHalfW * 0.55), 0, TWO_PI);
        ctx.fillStyle = "rgba(255,184,107,0.10)";
        ctx.fill();
    }
    for (let i = 0; i < nN; i++) {
        if (!nalive[i] || !npinned[i])
            continue;
        ctx.beginPath();
        ctx.arc(nx[i], ny[i], 4.5, 0, TWO_PI);
        ctx.strokeStyle = "rgba(255,184,107,0.9)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(nx[i], ny[i], 1.5, 0, TWO_PI);
        ctx.fillStyle = "#ffb86b";
        ctx.fill();
    }
    // ---- particles
    if (isRiver) {
        const parts = sim.particles;
        const nP = parts.length;
        const invMax = 1 / Math.max(1, sim.params.maxSpeed);
        const invSed = 1 / Math.max(1e-6, sim.params.sedimentCapacity * 0.85);
        if (!lite && nP > 0) {
            if (isErosion) {
                for (let warm = 0; warm < 2; warm++) {
                    ctx.beginPath();
                    for (let i = 0; i < nP; i++) {
                        const p = parts[i];
                        const isWarm = (p.sediment || 0) * invSed >= 0.65;
                        if (isWarm !== (warm === 1))
                            continue;
                        let tx = p.vx * 0.048;
                        let ty = p.vy * 0.048;
                        const m2 = tx * tx + ty * ty;
                        if (m2 > 225) {
                            const s = 15 / Math.sqrt(m2);
                            tx *= s;
                            ty *= s;
                        }
                        ctx.moveTo(p.x - tx, p.y - ty);
                        ctx.lineTo(p.x, p.y);
                    }
                    ctx.strokeStyle = warm === 0 ? "rgba(134,228,255,0.44)" : "rgba(255,204,118,0.52)";
                    ctx.lineWidth = 1.5;
                    ctx.stroke();
                }
            }
            else {
                ctx.beginPath();
                for (let i = 0; i < nP; i++) {
                    const p = parts[i];
                    let tx = p.vx * 0.045;
                    let ty = p.vy * 0.045;
                    const m2 = tx * tx + ty * ty;
                    if (m2 > 196) {
                        const s = 14 / Math.sqrt(m2);
                        tx *= s;
                        ty *= s;
                    }
                    ctx.moveTo(p.x - tx, p.y - ty);
                    ctx.lineTo(p.x, p.y);
                }
                ctx.strokeStyle = "rgba(148,232,255,0.45)";
                ctx.lineWidth = 1.5;
                ctx.stroke();
            }
            ctx.beginPath();
            for (let i = 0; i < nP; i++) {
                const p = parts[i];
                const rr = p.radius + 2.4;
                ctx.moveTo(p.x + rr, p.y);
                ctx.arc(p.x, p.y, rr, 0, TWO_PI);
            }
            ctx.fillStyle = isErosion ? "rgba(96,208,255,0.14)" : "rgba(96,208,255,0.18)";
            ctx.fill();
        }
        if (isErosion) {
            // batch into 4 sediment-load bands: clear cyan (eroding) -> warm golden-amber (loaded/depositing)
            for (let band = 0; band < 4; band++) {
                const lo = SED_BAND_CUTS[band];
                const hi = SED_BAND_CUTS[band + 1];
                ctx.beginPath();
                for (let i = 0; i < nP; i++) {
                    const p = parts[i];
                    const t = (p.sediment || 0) * invSed;
                    if (t <= lo || t > hi)
                        continue;
                    ctx.moveTo(p.x + p.radius, p.y);
                    ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
                }
                ctx.fillStyle = SED_BAND_FILLS[band];
                ctx.fill();
            }
        }
        else {
            // batch into slow/mid/fast fills so 150 droplets draw with 3 fill calls instead of 150
            for (let band = 0; band < 3; band++) {
                const lo = band === 0 ? -1 : band === 1 ? 0.35 : 0.7;
                const hi = band === 0 ? 0.35 : band === 1 ? 0.7 : Infinity;
                ctx.beginPath();
                for (let i = 0; i < nP; i++) {
                    const p = parts[i];
                    const t = Math.hypot(p.vx, p.vy) * invMax;
                    if (t <= lo || t > hi)
                        continue;
                    ctx.moveTo(p.x + p.radius, p.y);
                    ctx.arc(p.x, p.y, p.radius, 0, TWO_PI);
                }
                ctx.fillStyle = band === 0 ? "#7ad6ff" : band === 1 ? "#c6f2ff" : "#f6fdff";
                ctx.fill();
            }
        }
    }
    else {
        for (const particle of sim.particles) {
            if (!lite) {
                ctx.beginPath();
                ctx.moveTo(particle.previousX, particle.previousY);
                ctx.lineTo(particle.x, particle.y);
                ctx.strokeStyle = "rgba(126,220,255,0.42)";
                ctx.lineWidth = 1.2;
                ctx.stroke();
            }
            ctx.beginPath();
            ctx.arc(particle.x, particle.y, particle.radius + 2.2, 0, TWO_PI);
            ctx.fillStyle = "rgba(110,210,255,0.18)";
            ctx.fill();
            ctx.beginPath();
            ctx.arc(particle.x, particle.y, particle.radius, 0, TWO_PI);
            ctx.fillStyle = sim.params.gravity ? "#ffc782" : "#c3f2ff";
            ctx.fill();
        }
    }
    // ---- brush
    const br = sim.brush;
    const mode = isRiver ? 0 : sim.gasMode;
    const tint = mode > 0 ? "255,196,120" : mode < 0 ? "255,120,160" : "255,255,255";
    if (br.r > 1) {
        const M = sim.params.magnet;
        const band = haloWidth(br.r);
        if (M !== 0) {
            const halo = ctx.createRadialGradient(br.x, br.y, br.r, br.x, br.y, br.r + band);
            const c = M > 0 ? "255,205,140" : "140,205,255";
            halo.addColorStop(0, `rgba(${c},${(0.11 * Math.abs(M)).toFixed(3)})`);
            halo.addColorStop(1, `rgba(${c},0)`);
            ctx.beginPath();
            ctx.arc(br.x, br.y, br.r + band, 0, TWO_PI);
            ctx.arc(br.x, br.y, br.r, 0, TWO_PI, true);
            ctx.fillStyle = halo;
            ctx.fill("evenodd");
        }
        ctx.beginPath();
        ctx.arc(br.x, br.y, br.r, 0, TWO_PI);
        ctx.fillStyle = `rgba(${tint},${mode !== 0 ? 0.08 : 0.03})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${tint},0.85)`;
        ctx.lineWidth = 1.3;
        ctx.stroke();
        if (mode !== 0) {
            const pulse = (sim.time * 1.6) % 1;
            const rr = mode > 0 ? br.r * (0.25 + 0.75 * pulse) : br.r * (1 - 0.75 * pulse);
            ctx.beginPath();
            ctx.arc(br.x, br.y, rr, 0, TWO_PI);
            ctx.strokeStyle = `rgba(${tint},${(0.55 * (1 - pulse)).toFixed(3)})`;
            ctx.lineWidth = 1;
            ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(br.x - 4, br.y);
        ctx.lineTo(br.x + 4, br.y);
        if (mode >= 0) {
            ctx.moveTo(br.x, br.y - 4);
            ctx.lineTo(br.x, br.y + 4);
        }
        ctx.strokeStyle = `rgba(${tint},0.7)`;
        ctx.lineWidth = 1;
        ctx.stroke();
    }
    else if (opts.cursorShown) {
        ctx.beginPath();
        ctx.arc(opts.cursorX, opts.cursorY, sim.params.brushRadius, 0, TWO_PI);
        ctx.setLineDash([3, 5]);
        ctx.strokeStyle = "rgba(255,255,255,0.35)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
    }
}
