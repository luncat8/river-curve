import { haloWidth } from "./Sim";
const TWO_PI = Math.PI * 2;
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
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#05070b";
    ctx.fillRect(0, 0, w, h);
    ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);
    ctx.lineJoin = "round";
    ctx.lineCap = "butt";
    const lite = opts.lite;
    // ---- the vessel
    borderPath(ctx, sim);
    const bg = ctx.createRadialGradient(sim.cx, sim.cy * 0.8, 0, sim.cx, sim.cy, Math.max(sim.hx, sim.hy) * 1.1);
    bg.addColorStop(0, "#0d1422");
    bg.addColorStop(1, "#070a12");
    ctx.fillStyle = bg;
    ctx.fill();
    // ---- cells, tinted like thin-film interference; denser gas glows brighter
    if (opts.fill) {
        const groups = sim.getFaceLoops();
        const hover = sim.hoverFace;
        for (let g = 0; g < groups.length; g++) {
            const f = groups[g].face;
            const loops = groups[g].loops;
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
        ctx.strokeStyle = "rgba(140,200,255,0.10)";
        ctx.lineWidth = 5;
        ctx.stroke();
    }
    ctx.strokeStyle = "rgba(222,238,255,0.58)";
    ctx.lineWidth = 1.1;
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
    // ---- gas particles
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
    // ---- brush
    const br = sim.brush;
    const mode = sim.gasMode;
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
