import { haloWidth } from "./Sim";
const TWO_PI = Math.PI * 2;
const HEIGHT_VIEW_RANGE = 0.15;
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
const terrainCache = {
    canvas: null,
    ctx: null,
    image: null,
    map: null,
    version: -1,
    view: "",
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
function ensureTerrainCanvas(map, version, view) {
    if (terrainCache.map === map && terrainCache.version === version && terrainCache.view === view && terrainCache.canvas)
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
    const tilt = map.tilt > 0 ? map.tilt : 0;
    const totalRange = HEIGHT_VIEW_RANGE + 2 * tilt;
    const totalBase = -tilt;
    for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
            const i = x + y * nx;
            if (view === "height") {
                rampColor(TERRAIN_RAMP, map.heights[i] / HEIGHT_VIEW_RANGE, rgbScratch);
            }
            else if (view === "total") {
                rampColor(TERRAIN_RAMP, (map.groundAt(i) - totalBase) / totalRange, rgbScratch);
            }
            else {
                const left = x > 0 ? i - 1 : i;
                const right = x < nx - 1 ? i + 1 : i;
                const up = y > 0 ? i - nx : i;
                const down = y < ny - 1 ? i + nx : i;
                const gx = (map.groundAt(right) - map.groundAt(left)) / (x > 0 && x < nx - 1 ? 2 : 1);
                const gy = (map.groundAt(down) - map.groundAt(up)) / (y > 0 && y < ny - 1 ? 2 : 1);
                rampColor(SLOPE_RAMP, Math.sqrt(gx * gx + gy * gy) / GRADIENT_VIEW_RANGE, rgbScratch);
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
    terrainCache.view = view;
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
    const isRiver = sim.scene === "river";
    const mapView = opts.mapView || "total";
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
        const tex = ensureTerrainCanvas(sim.map, sim.mapVersion, mapView);
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(tex, x0, y0, bw, bh);
        // subtle dim glaze so bright river banks and droplets read clearly across light terrain
        ctx.fillStyle = mapView === "gradient" ? "rgba(5,8,14,0.18)" : "rgba(5,8,14,0.30)";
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
                    ? (f === hover ? "rgba(62,188,248,0.44)" : "rgba(38,162,232,0.34)")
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
        ctx.strokeStyle = isRiver ? "rgba(120,210,255,0.22)" : "rgba(140,200,255,0.10)";
        ctx.lineWidth = isRiver ? 6 : 5;
        ctx.stroke();
    }
    ctx.strokeStyle = isRiver ? "rgba(236,248,255,0.88)" : "rgba(222,238,255,0.58)";
    ctx.lineWidth = isRiver ? 1.6 : 1.1;
    ctx.stroke();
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
        if (!lite && nP > 0) {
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
            ctx.beginPath();
            for (let i = 0; i < nP; i++) {
                const p = parts[i];
                const rr = p.radius + 2.4;
                ctx.moveTo(p.x + rr, p.y);
                ctx.arc(p.x, p.y, rr, 0, TWO_PI);
            }
            ctx.fillStyle = "rgba(96,208,255,0.18)";
            ctx.fill();
        }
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
