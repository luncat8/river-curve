import { MembraneSim } from './engine';

export function renderSimulation(
  ctx: CanvasRenderingContext2D,
  sim: MembraneSim,
  dpr: number,
  nowMs: number
): void {
  const { width, height, params, pointer, topo, vertexMap, edges } = sim;

  ctx.save();
  ctx.scale(dpr, dpr);

  // 1. Abyssal backdrop with subtle radial depth
  const bgGrad = ctx.createRadialGradient(
    width * 0.5,
    height * 0.45,
    40,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.72
  );
  bgGrad.addColorStop(0, '#0c141f');
  bgGrad.addColorStop(1, '#060a0f');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Subtle reference grid inside map border (helps perceive slow px/s drift)
  const m = params.borderMargin;
  const innerW = Math.max(20, width - m * 2);
  const innerH = Math.max(20, height - m * 2);

  ctx.save();
  ctx.beginPath();
  ctx.rect(m, m, innerW, innerH);
  ctx.clip();

  const gridStep = 40;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.04)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = m + (gridStep - (m % gridStep)) % gridStep; x < width - m; x += gridStep) {
    ctx.moveTo(x, m);
    ctx.lineTo(x, height - m);
  }
  for (let y = m + (gridStep - (m % gridStep)) % gridStep; y < height - m; y += gridStep) {
    ctx.moveTo(m, y);
    ctx.lineTo(width - m, y);
  }
  ctx.stroke();

  // 3. Closed gas / water cells (draw largest rawArea first so nested cells sit cleanly on top)
  const sortedCells = [...topo.cells].sort((a, b) => b.rawArea - a.rawArea);
  const isSoap = params.mediumStyle === 'soap';

  for (const cell of sortedCells) {
    if (cell.vertexIds.length < 3) continue;

    ctx.beginPath();
    let started = false;
    for (let i = 0; i < cell.vertexIds.length; i++) {
      const v = vertexMap.get(cell.vertexIds[i]);
      if (!v) continue;
      if (!started) {
        ctx.moveTo(v.x, v.y);
        started = true;
      } else {
        ctx.lineTo(v.x, v.y);
      }
    }
    if (!started) continue;
    ctx.closePath();

    const pRatio = cell.pressure / Math.max(0.05, params.ambientPressure);
    const pressureDelta = Math.max(-0.6, Math.min(1.8, pRatio - 1.0));
    const isHovered = cell.id === pointer.hoveredCellId;

    if (isSoap) {
      // Iridescent soap-film interference shading
      const hue = (cell.hue + pressureDelta * 58 + 360) % 360;
      const radiusEst = Math.max(24, Math.sqrt(cell.rawArea / Math.PI) * 1.15);
      const grad = ctx.createRadialGradient(
        cell.interiorX - radiusEst * 0.2,
        cell.interiorY - radiusEst * 0.2,
        radiusEst * 0.08,
        cell.interiorX,
        cell.interiorY,
        radiusEst
      );
      const baseAlpha = isHovered ? 0.17 : 0.11;
      const rimAlpha = Math.min(0.32, baseAlpha + 0.08 + Math.max(0, pressureDelta) * 0.07);
      grad.addColorStop(0, `hsla(${hue}, 82%, 68%, ${baseAlpha * 0.55})`);
      grad.addColorStop(0.72, `hsla(${(hue + 28) % 360}, 86%, 62%, ${baseAlpha})`);
      grad.addColorStop(1, `hsla(${(hue + 64) % 360}, 92%, 68%, ${rimAlpha})`);
      ctx.fillStyle = grad;
      ctx.fill();
    } else {
      // Cerulean water-surface meniscus shading
      const radiusEst = Math.max(24, Math.sqrt(cell.rawArea / Math.PI) * 1.15);
      const grad = ctx.createRadialGradient(
        cell.interiorX,
        cell.interiorY,
        radiusEst * 0.05,
        cell.interiorX,
        cell.interiorY,
        radiusEst
      );
      const alphaCore = isHovered ? 0.2 : 0.13;
      const alphaEdge = Math.min(0.36, alphaCore + 0.1 + Math.max(0, pressureDelta) * 0.08);
      grad.addColorStop(0, `rgba(14, 165, 233, ${alphaCore * 0.65})`);
      grad.addColorStop(0.75, `rgba(56, 189, 248, ${alphaCore})`);
      grad.addColorStop(1, `rgba(45, 212, 191, ${alphaEdge})`);
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }

  // 4. Curve lines (edges joining chains of dots)
  // Soft atmospheric glow pass
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = isSoap ? 'rgba(103, 232, 249, 0.18)' : 'rgba(56, 189, 248, 0.24)';
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const u = vertexMap.get(e.v0);
    const v = vertexMap.get(e.v1);
    if (!u || !v) continue;
    ctx.moveTo(u.x, u.y);
    ctx.lineTo(v.x, v.y);
  }
  ctx.stroke();

  // Crisp primary membrane line pass
  ctx.strokeStyle = isSoap ? 'rgba(186, 230, 253, 0.78)' : 'rgba(125, 211, 252, 0.85)';
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const u = vertexMap.get(e.v0);
    const v = vertexMap.get(e.v1);
    if (!u || !v) continue;
    ctx.moveTo(u.x, u.y);
    ctx.lineTo(v.x, v.y);
  }
  ctx.stroke();

  // 5. Dots (chain points, free endpoints, and junction nodes)
  // Regular chain dots (degree 2)
  ctx.fillStyle = isSoap ? '#e0f2fe' : '#bae6fd';
  ctx.beginPath();
  for (let i = 0; i < sim.vertices.length; i++) {
    const v = sim.vertices[i];
    if (v.degree !== 2) continue;
    ctx.moveTo(v.x + 2.35, v.y);
    ctx.arc(v.x, v.y, 2.35, 0, Math.PI * 2);
  }
  ctx.fill();

  // Outer thin cyan ring on chain dots for crisp dot-chain legibility
  ctx.strokeStyle = isSoap ? 'rgba(56, 189, 248, 0.65)' : 'rgba(45, 212, 191, 0.72)';
  ctx.lineWidth = 0.85;
  ctx.beginPath();
  for (let i = 0; i < sim.vertices.length; i++) {
    const v = sim.vertices[i];
    if (v.degree !== 2) continue;
    ctx.moveTo(v.x + 3.0, v.y);
    ctx.arc(v.x, v.y, 3.0, 0, Math.PI * 2);
  }
  ctx.stroke();

  // Free endpoints (degree <= 1)
  ctx.fillStyle = '#67e8f9';
  ctx.beginPath();
  for (let i = 0; i < sim.vertices.length; i++) {
    const v = sim.vertices[i];
    if (v.degree > 1) continue;
    ctx.moveTo(v.x + 3.2, v.y);
    ctx.arc(v.x, v.y, 3.2, 0, Math.PI * 2);
  }
  ctx.fill();

  // Junction nodes (degree >= 3) — prominent glowing star/ring markers
  for (let i = 0; i < sim.vertices.length; i++) {
    const v = sim.vertices[i];
    if (v.degree < 3) continue;

    ctx.beginPath();
    ctx.arc(v.x, v.y, 6.8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(v.x, v.y, 4.1, 0, Math.PI * 2);
    ctx.fillStyle = '#fef08a';
    ctx.fill();
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = '#f59e0b';
    ctx.stroke();
  }

  // 6. Optional cell pressure & area readouts
  if (params.showPressureLabels) {
    ctx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const cell of sortedCells) {
      if (cell.rawArea < 400) continue;
      const pRel = cell.pressure / Math.max(0.05, params.ambientPressure);
      const label = `${pRel.toFixed(2)} P₀`;
      const tw = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(7, 11, 16, 0.68)';
      ctx.beginPath();
      ctx.roundRect(cell.interiorX - tw * 0.5 - 6, cell.interiorY - 9, tw + 12, 18, 5);
      ctx.fill();

      ctx.fillStyle = pRel > 1.08 ? '#fde68a' : pRel < 0.92 ? '#fda4af' : '#bae6fd';
      ctx.fillText(label, cell.interiorX, cell.interiorY + 0.5);
    }
  }

  ctx.restore(); // end inner clip

  // 7. Arena border frame ("border around map")
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.25)';
  ctx.lineWidth = 1.25;
  ctx.strokeRect(m, m, innerW, innerH);

  // Corner registration brackets on map border
  const bLen = 12;
  ctx.strokeStyle = 'rgba(103, 232, 249, 0.68)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(m, m + bLen);
  ctx.lineTo(m, m);
  ctx.lineTo(m + bLen, m);
  // Top-right
  ctx.moveTo(width - m - bLen, m);
  ctx.lineTo(width - m, m);
  ctx.lineTo(width - m, m + bLen);
  // Bottom-right
  ctx.moveTo(width - m, height - m - bLen);
  ctx.lineTo(width - m, height - m);
  ctx.lineTo(width - m - bLen, height - m);
  // Bottom-left
  ctx.moveTo(m + bLen, height - m);
  ctx.lineTo(m, height - m);
  ctx.lineTo(m, height - m - bLen);
  ctx.stroke();

  // 8. Circular pointer brush & magnet halo
  if (pointer.inside) {
    const br = params.brushRadius;
    const magR = br * params.magnetRadiusMultiplier;

    const addingGas =
      sim.activeTool === 'magnetGas' && pointer.leftDown && !pointer.rightDown;
    const sinkingGas =
      (sim.activeTool === 'magnetGas' || sim.activeTool === 'sculptLmb') && pointer.rightDown;

    // Outer magnet range ring
    if (sim.activeTool !== 'drawCurve') {
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, magR, 0, Math.PI * 2);
      if (pointer.magnetActive) {
        ctx.strokeStyle =
          params.magnetPolarity === 'pull'
            ? 'rgba(103, 232, 249, 0.34)'
            : 'rgba(251, 191, 36, 0.34)';
      } else {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
      }
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // Subtle gas pump / sink animated ripple inside brush
    const pulse = (nowMs * 0.0028) % 1;
    if (addingGas) {
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, br * (0.35 + pulse * 0.65), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(52, 211, 153, ${0.55 * (1 - pulse)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    } else if (sinkingGas) {
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, br * (1.0 - pulse * 0.7), 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(251, 113, 133, ${0.55 * (1 - pulse)})`;
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Hard circular brush perimeter (points stop at this exact edge)
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, br, 0, Math.PI * 2);
    if (addingGas) {
      ctx.fillStyle = 'rgba(52, 211, 153, 0.07)';
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
    } else if (sinkingGas) {
      ctx.fillStyle = 'rgba(251, 113, 133, 0.07)';
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.9)';
    } else if (pointer.magnetActive) {
      ctx.fillStyle =
        params.magnetPolarity === 'pull'
          ? 'rgba(103, 232, 249, 0.06)'
          : 'rgba(251, 191, 36, 0.06)';
      ctx.strokeStyle =
        params.magnetPolarity === 'pull'
          ? 'rgba(103, 232, 249, 0.88)'
          : 'rgba(251, 191, 36, 0.88)';
    } else {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.025)';
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.62)';
    }
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Crisp center crosshair dot inside brush
    ctx.beginPath();
    ctx.arc(pointer.x, pointer.y, 1.8, 0, Math.PI * 2);
    ctx.fillStyle = addingGas
      ? '#34d399'
      : sinkingGas
      ? '#fb7185'
      : pointer.magnetActive
      ? params.magnetPolarity === 'pull'
        ? '#67e8f9'
        : '#fbbf24'
      : 'rgba(226, 232, 240, 0.65)';
    ctx.fill();
  }

  ctx.restore();
}
