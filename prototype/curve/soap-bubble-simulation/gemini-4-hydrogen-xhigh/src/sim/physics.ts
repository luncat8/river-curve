import { closestPointOnSegment } from './geometry';
import { TopologyResult } from './topology';
import { Edge, PointerState, SimParams, Vertex } from './types';

export function stepPhysicsSubstep(
  vertices: Vertex[],
  vertexMap: Map<number, Vertex>,
  edges: Edge[],
  topo: TopologyResult,
  pointer: PointerState,
  params: SimParams,
  width: number,
  height: number,
  dt: number
): void {
  // 1. Reset forces
  for (const v of vertices) {
    v.fx = 0;
    v.fy = 0;
  }

  // 2. Gas pressure forces (PV = nRT) on all cycles
  const pScale = params.pressureScale;
  const maxPressure = params.ambientPressure * 7.5;

  for (const cell of topo.cells) {
    const p = Math.min(maxPressure, Math.max(0, cell.pressure)) * pScale;
    const heIndices = cell.halfEdgeIndices;
    for (let i = 0; i < heIndices.length; i++) {
      const h = topo.halfEdges[heIndices[i]];
      const u = vertexMap.get(h.from);
      const v = vertexMap.get(h.to);
      if (!u || !v) continue;
      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const fx = 0.5 * p * dy;
      const fy = -0.5 * p * dx;
      u.fx += fx;
      u.fy += fy;
      v.fx += fx;
      v.fy += fy;
    }
  }

  for (const ext of topo.exteriorCycles) {
    let outP = params.ambientPressure;
    if (ext.parentId >= 0) {
      const parentCell = topo.cellMap.get(ext.parentId);
      if (parentCell) outP = Math.min(maxPressure, Math.max(0, parentCell.pressure));
    }
    const p = outP * pScale;
    const heIndices = ext.halfEdgeIndices;
    for (let i = 0; i < heIndices.length; i++) {
      const h = topo.halfEdges[heIndices[i]];
      const u = vertexMap.get(h.from);
      const v = vertexMap.get(h.to);
      if (!u || !v) continue;
      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const fx = 0.5 * p * dy;
      const fy = -0.5 * p * dx;
      u.fx += fx;
      u.fy += fy;
      v.fx += fx;
      v.fy += fy;
    }
  }

  // 3. Low surface tension + Maxwell viscoelastic edge spring (partial elastic return, no resin snap)
  const baseTension = params.surfaceTension * pScale * 7.0;
  const springK = params.elasticStiffness * 54;
  const plasticLerp = 1 - Math.exp(-params.plasticRelaxRate * dt);
  const edgeVisc = 2.2;

  for (const e of edges) {
    const u = vertexMap.get(e.v0);
    const v = vertexMap.get(e.v1);
    if (!u || !v) continue;

    const dx = v.x - u.x;
    const dy = v.y - u.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-5) continue;

    const nx = dx / d;
    const ny = dy / d;

    // Rest length slowly adapts toward current length so deformed pipes stay sculpted
    e.restLength += (d - e.restLength) * plasticLerp;
    if (e.restLength < params.segmentMin * 0.5) e.restLength = params.segmentMin * 0.5;
    if (e.restLength > params.segmentMax * 1.4) e.restLength = params.segmentMax * 1.4;

    const stretch = d - e.restLength;
    const fMag = baseTension + springK * stretch;

    const fx = fMag * nx;
    const fy = fMag * ny;
    u.fx += fx;
    u.fy += fy;
    v.fx -= fx;
    v.fy -= fy;

    // Subtle chain shear viscosity keeps curves coherent without jitter
    const dvx = v.vx - u.vx;
    const dvy = v.vy - u.vy;
    u.fx += dvx * edgeVisc;
    u.fy += dvy * edgeVisc;
    v.fx -= dvx * edgeVisc;
    v.fy -= dvy * edgeVisc;
  }

  // 4. Biharmonic curvature fairness on degree-2 vertices (smooths kinks, preserves circles & pipes!)
  const bendK = params.bendingStiffness * 52;
  if (bendK > 0.01) {
    for (const v of vertices) {
      if (v.degree !== 2) continue;
      const list = topo.adjacencyByVertex.get(v.id);
      if (!list || list.length !== 2) continue;
      const a = vertexMap.get(list[0].to);
      const b = vertexMap.get(list[1].to);
      if (!a || !b) continue;

      const lx = 0.5 * (a.x + b.x) - v.x;
      const ly = 0.5 * (a.y + b.y) - v.y;

      v.fx += bendK * lx;
      v.fy += bendK * ly;
      a.fx -= 0.5 * bendK * lx;
      a.fy -= 0.5 * bendK * ly;
      b.fx -= 0.5 * bendK * lx;
      b.fy -= 0.5 * bendK * ly;
    }
  }

  // 5. Slow angle relaxation at junctions (degree >= 3) toward equilibrium 2*pi / degree
  const jRate = params.junctionRelaxRate * 260;
  if (jRate > 0.01) {
    for (const jVert of vertices) {
      if (jVert.degree < 3) continue;
      const list = topo.adjacencyByVertex.get(jVert.id);
      if (!list || list.length < 3) continue;

      const deg = list.length;
      const eqAngle = (Math.PI * 2) / deg;

      for (let i = 0; i < deg; i++) {
        const h0 = list[i];
        const h1 = list[(i + 1) % deg];
        const n0 = vertexMap.get(h0.to);
        const n1 = vertexMap.get(h1.to);
        if (!n0 || !n1) continue;

        let diff = h1.angle - h0.angle;
        if (diff <= 0) diff += Math.PI * 2;
        const err = diff - eqAngle;
        if (Math.abs(err) < 1e-4) continue;

        const clampedErr = Math.max(-1.4, Math.min(1.4, err));
        const torque = jRate * clampedErr;

        // Tangent directions that widen wedge (h0, h1) when err < 0:
        // h0 rotates CCW (decreasing angle -> (+sin, -cos))
        // h1 rotates CW (increasing angle -> (-sin, +cos))
        const d0 = Math.max(12, Math.hypot(n0.x - jVert.x, n0.y - jVert.y));
        const d1 = Math.max(12, Math.hypot(n1.x - jVert.x, n1.y - jVert.y));

        const u0x = (n0.x - jVert.x) / d0;
        const u0y = (n0.y - jVert.y) / d0;
        const u1x = (n1.x - jVert.x) / d1;
        const u1y = (n1.y - jVert.y) / d1;

        // If err < 0 (too narrow), -torque > 0 pushes n0 toward (+u0y, -u0x) and n1 toward (-u1y, +u1x)
        const f0x = -torque * u0y;
        const f0y = torque * u0x;
        const f1x = torque * u1y;
        const f1y = -torque * u1x;

        n0.fx += f0x;
        n0.fy += f0y;
        n1.fx += f1x;
        n1.fy += f1y;
        jVert.fx -= f0x + f1x;
        jVert.fy -= f0y + f1y;
      }
    }
  }

  // 6. Pointer magnet force (pull or push in halo outside circular brush)
  const brushR = params.brushRadius;
  const magR = brushR * params.magnetRadiusMultiplier;
  if (pointer.inside && pointer.magnetActive) {
    const isPull = params.magnetPolarity === 'pull';
    const magForceScale = params.magnetStrength * 1450;

    for (const v of vertices) {
      const dx = v.x - pointer.x;
      const dy = v.y - pointer.y;
      const d = Math.hypot(dx, dy);
      if (d <= 1e-4 || d >= magR) continue;

      const nx = dx / d;
      const ny = dy / d;

      const span = Math.max(1, magR - brushR);
      const t = Math.max(0, Math.min(1, (d - brushR) / span));
      const weight = Math.pow(1 - t, 1.35);

      if (isPull) {
        // Pull gently toward brush edge (brushR + 2), plus soft velocity follow coupling
        const targetDist = brushR + 2;
        if (d > targetDist) {
          const pullMag = magForceScale * weight;
          v.fx -= nx * pullMag;
          v.fy -= ny * pullMag;
        }
        // Subtle drag-follow coupling along mouse motion
        v.fx += pointer.vx * weight * 3.4;
        v.fy += pointer.vy * weight * 3.4;
      } else {
        // Push radially outward away from brush
        const pushMag = magForceScale * weight * 1.15;
        v.fx += nx * pushMag;
        v.fy += ny * pushMag;
      }
    }
  }

  // 7. Semi-implicit integration with viscous damping & slow relaxation speed cap
  const dampingFactor = Math.exp(-params.frictionDamping * dt);
  const maxRelax = params.maxRelaxSpeed;
  const activeMouseCap = pointer.inside && pointer.magnetActive ? Math.max(maxRelax, 260) : maxRelax;

  for (const v of vertices) {
    v.vx = (v.vx + v.fx * dt) * dampingFactor;
    v.vy = (v.vy + v.fy * dt) * dampingFactor;

    const spd = Math.hypot(v.vx, v.vy);
    // Allow faster follow only near active magnet; everywhere else keep calm slow px/s relaxation
    let cap = maxRelax;
    if (pointer.inside && pointer.magnetActive) {
      const dPtr = Math.hypot(v.x - pointer.x, v.y - pointer.y);
      if (dPtr < magR) {
        const w = 1 - dPtr / magR;
        cap = maxRelax + (activeMouseCap - maxRelax) * w;
      }
    }

    if (spd > cap && spd > 1e-6) {
      const s = cap / spd;
      v.vx *= s;
      v.vy *= s;
    }

    v.x += v.vx * dt;
    v.y += v.vy * dt;
  }

  // 8. Circular brush hard exclusion: points & chords MUST NOT enter brush circle; they stop at edge
  if (pointer.inside) {
    const safeR = brushR + 0.25;
    const safeRSq = safeR * safeR;

    // 8a. Push vertices outside brush circle
    for (const v of vertices) {
      const dx = v.x - pointer.x;
      const dy = v.y - pointer.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < safeRSq) {
        const d = Math.sqrt(dSq);
        let nx = 1;
        let ny = 0;
        if (d > 1e-4) {
          nx = dx / d;
          ny = dy / d;
        } else {
          const pSpd = Math.hypot(pointer.vx, pointer.vy);
          if (pSpd > 1e-3) {
            nx = pointer.vx / pSpd;
            ny = pointer.vy / pSpd;
          }
        }
        v.x = pointer.x + nx * safeR;
        v.y = pointer.y + ny * safeR;

        // Cancel inward radial velocity so point glides smoothly along brush perimeter
        const vn = v.vx * nx + v.vy * ny;
        if (vn < 0) {
          v.vx -= vn * nx;
          v.vy -= vn * ny;
        }
      }
    }

    // 8b. Push segments whose chords slice inside brush circle
    for (const e of edges) {
      const u = vertexMap.get(e.v0);
      const v = vertexMap.get(e.v1);
      if (!u || !v) continue;

      const cp = closestPointOnSegment(pointer.x, pointer.y, u.x, u.y, v.x, v.y);
      if (cp.distSq < safeRSq && cp.t > 0.01 && cp.t < 0.99) {
        const d = Math.sqrt(cp.distSq);
        let nx = 0;
        let ny = 1;
        if (d > 1e-4) {
          nx = (cp.x - pointer.x) / d;
          ny = (cp.y - pointer.y) / d;
        }
        const pushOut = safeR - d;
        const w0 = 1 - cp.t;
        const w1 = cp.t;
        const normSum = w0 * w0 + w1 * w1 || 1;
        u.x += (nx * pushOut * w0) / normSum;
        u.y += (ny * pushOut * w0) / normSum;
        v.x += (nx * pushOut * w1) / normSum;
        v.y += (ny * pushOut * w1) / normSum;
      }
    }

    // 8c. Final vertex safety pass after chord push
    for (const v of vertices) {
      const dx = v.x - pointer.x;
      const dy = v.y - pointer.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < safeRSq) {
        const d = Math.sqrt(dSq) || 1;
        v.x = pointer.x + (dx / d) * safeR;
        v.y = pointer.y + (dy / d) * safeR;
      }
    }
  }

  // 9. Arena border containment (free sliding along border, NOT pinned or glued)
  const margin = params.borderMargin;
  const minX = margin;
  const maxX = Math.max(margin + 20, width - margin);
  const minY = margin;
  const maxY = Math.max(margin + 20, height - margin);

  for (const v of vertices) {
    if (v.x < minX) {
      v.x = minX;
      if (v.vx < 0) v.vx = 0;
      v.vy *= 0.94;
    } else if (v.x > maxX) {
      v.x = maxX;
      if (v.vx > 0) v.vx = 0;
      v.vy *= 0.94;
    }

    if (v.y < minY) {
      v.y = minY;
      if (v.vy < 0) v.vy = 0;
      v.vx *= 0.94;
    } else if (v.y > maxY) {
      v.y = maxY;
      if (v.vy > 0) v.vy = 0;
      v.vx *= 0.94;
    }

    // Safety NaN guard
    if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) {
      v.x = 0.5 * width;
      v.y = 0.5 * height;
      v.vx = 0;
      v.vy = 0;
    }
  }
}
