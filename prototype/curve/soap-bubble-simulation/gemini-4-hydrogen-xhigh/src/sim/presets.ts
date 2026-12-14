import { dist } from './geometry';
import { Edge, PresetId, SimParams, Vertex } from './types';

export interface SceneBuildResult {
  vertices: Vertex[];
  vertexMap: Map<number, Vertex>;
  edges: Edge[];
  nextVertexId: number;
  nextEdgeId: number;
  /** Optional pressure overrides mapped by seed index */
  initialCellPressureMultiplier?: number;
}

class SceneBuilder {
  vertices: Vertex[] = [];
  vertexMap = new Map<number, Vertex>();
  edges: Edge[] = [];
  nextVertexId = 1;
  nextEdgeId = 1;
  spacing: number;

  constructor(spacing = 11) {
    this.spacing = spacing;
  }

  addVertex(x: number, y: number): Vertex {
    const id = this.nextVertexId++;
    const v: Vertex = {
      id,
      x,
      y,
      vx: 0,
      vy: 0,
      fx: 0,
      fy: 0,
      degree: 0,
    };
    this.vertices.push(v);
    this.vertexMap.set(id, v);
    return v;
  }

  addEdge(v0: Vertex, v1: Vertex): Edge {
    const d = dist(v0.x, v0.y, v1.x, v1.y);
    const e: Edge = {
      id: this.nextEdgeId++,
      v0: v0.id,
      v1: v1.id,
      restLength: d,
      prevCell01: -1,
      prevCell10: -1,
    };
    this.edges.push(e);
    return e;
  }

  /** Subdivided smooth quadratic/circular arc between existing vertices a and b */
  addArc(a: Vertex, b: Vertex, bulge: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const chord = Math.hypot(dx, dy);
    if (chord < 1e-3) return;

    // Perpendicular unit normal to the left of a -> b
    const nx = -dy / chord;
    const ny = dx / chord;
    const steps = Math.max(2, Math.round((chord + Math.abs(bulge) * 1.4) / this.spacing));

    let prev = a;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      // Parabolic/sine arch
      const offset = bulge * Math.sin(Math.PI * t);
      const px = a.x + dx * t + nx * offset;
      const py = a.y + dy * t + ny * offset;
      const curr = this.addVertex(px, py);
      this.addEdge(prev, curr);
      prev = curr;
    }
    this.addEdge(prev, b);
  }

  addCircle(cx: number, cy: number, radius: number, squashX = 1, squashY = 1): void {
    const circumference = 2 * Math.PI * radius * 0.5 * (squashX + squashY);
    const count = Math.max(12, Math.round(circumference / this.spacing));
    const ring: Vertex[] = [];
    for (let i = 0; i < count; i++) {
      // Clockwise in screen space (+y down)
      const angle = (i / count) * Math.PI * 2;
      const x = cx + Math.cos(angle) * radius * squashX;
      const y = cy + Math.sin(angle) * radius * squashY;
      ring.push(this.addVertex(x, y));
    }
    for (let i = 0; i < count; i++) {
      this.addEdge(ring[i], ring[(i + 1) % count]);
    }
  }

  addCapsule(cx: number, cy: number, halfWidth: number, radius: number): void {
    const perimeter = 2 * Math.PI * radius + 4 * halfWidth;
    const totalPts = Math.max(20, Math.round(perimeter / this.spacing));
    const pts: Vertex[] = [];

    for (let i = 0; i < totalPts; i++) {
      const s = (i / totalPts) * perimeter;
      let x = cx;
      let y = cy;
      const topLen = 2 * halfWidth;
      const arcLen = Math.PI * radius;

      if (s < topLen) {
        x = cx - halfWidth + s;
        y = cy - radius;
      } else if (s < topLen + arcLen) {
        const a = -Math.PI / 2 + ((s - topLen) / arcLen) * Math.PI;
        x = cx + halfWidth + Math.cos(a) * radius;
        y = cy + Math.sin(a) * radius;
      } else if (s < 2 * topLen + arcLen) {
        x = cx + halfWidth - (s - topLen - arcLen);
        y = cy + radius;
      } else {
        const a = Math.PI / 2 + ((s - 2 * topLen - arcLen) / arcLen) * Math.PI;
        x = cx - halfWidth + Math.cos(a) * radius;
        y = cy + Math.sin(a) * radius;
      }
      pts.push(this.addVertex(x, y));
    }

    for (let i = 0; i < pts.length; i++) {
      this.addEdge(pts[i], pts[(i + 1) % pts.length]);
    }
  }

  addOpenWave(x0: number, y0: number, x1: number, y1: number, amp: number, cycles: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    const nx = -dy / (len || 1);
    const ny = dx / (len || 1);
    const steps = Math.max(6, Math.round(len / this.spacing));

    let prev = this.addVertex(x0, y0);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const wave = amp * Math.sin(t * Math.PI * 2 * cycles) * Math.sin(t * Math.PI);
      const curr = this.addVertex(x0 + dx * t + nx * wave, y0 + dy * t + ny * wave);
      this.addEdge(prev, curr);
      prev = curr;
    }
  }
}

export function buildPresetScene(
  preset: PresetId,
  width: number,
  height: number,
  params: SimParams
): SceneBuildResult {
  const spacing = 0.5 * (params.segmentMin + params.segmentMax);
  const b = new SceneBuilder(spacing);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const minDim = Math.max(280, Math.min(width, height));
  const scale = Math.min(1.15, minDim / 680);

  if (preset === 'foam') {
    // Organic 4-cell soap foam cluster (left-center) + standalone bubble + free wave filament
    const fcX = cx - 105 * scale;
    const fcY = cy + 8 * scale;
    const rIn = 58 * scale;
    const rOut = 148 * scale;

    // 3 inner triangle junctions + 3 outer ring junctions -> 4 cells (1 center + 3 outer petals)
    const inner: Vertex[] = [];
    const outer: Vertex[] = [];
    for (let k = 0; k < 3; k++) {
      const ang = -Math.PI / 2 + (k * Math.PI * 2) / 3;
      inner.push(b.addVertex(fcX + Math.cos(ang) * rIn, fcY + Math.sin(ang) * rIn));
      outer.push(b.addVertex(fcX + Math.cos(ang) * rOut, fcY + Math.sin(ang) * rOut));
    }

    // Inner triangle walls (gentle outward bulge of central cell)
    for (let k = 0; k < 3; k++) {
      b.addArc(inner[k], inner[(k + 1) % 3], -14 * scale);
    }
    // Radial spoke walls connecting inner -> outer
    for (let k = 0; k < 3; k++) {
      b.addArc(inner[k], outer[k], 0);
    }
    // Outer petal lobes (curved smoothly outward)
    for (let k = 0; k < 3; k++) {
      b.addArc(outer[k], outer[(k + 1) % 3], -52 * scale);
    }

    // Standalone free bubble on top-right ready to push & collide!
    b.addCircle(cx + 155 * scale, cy - 68 * scale, 64 * scale);

    // Smaller droplet on bottom-right
    b.addCircle(cx + 130 * scale, cy + 98 * scale, 44 * scale, 1.12, 0.92);

    // Open unpinned free filament curve nearby
    b.addOpenWave(
      cx + 210 * scale,
      cy + 16 * scale,
      cx + 315 * scale,
      cy + 132 * scale,
      26 * scale,
      1.0
    );
  } else if (preset === 'pipes') {
    // Large deformable membrane ideal for pushing into long curved pipes and channels
    b.addCapsule(cx, cy - 10 * scale, 125 * scale, 88 * scale);
    b.addCircle(cx - 210 * scale, cy - 95 * scale, 44 * scale);
    b.addCircle(cx + 210 * scale, cy + 95 * scale, 48 * scale);
    b.addOpenWave(
      cx - 190 * scale,
      cy + 145 * scale,
      cx + 140 * scale,
      cy + 155 * scale,
      22 * scale,
      1.0
    );
  } else if (preset === 'lattice') {
    // 7-cell hexagonal soap-film honeycomb
    const rHex = 58 * scale;
    const rOuter = 148 * scale;
    const inner: Vertex[] = [];
    const outer: Vertex[] = [];

    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      inner.push(b.addVertex(cx + Math.cos(a) * rHex, cy + Math.sin(a) * rHex));
      outer.push(b.addVertex(cx + Math.cos(a) * rOuter, cy + Math.sin(a) * rOuter));
    }

    for (let k = 0; k < 6; k++) {
      b.addArc(inner[k], inner[(k + 1) % 6], -6 * scale);
      b.addArc(inner[k], outer[k], 0);
      b.addArc(outer[k], outer[(k + 1) % 6], -28 * scale);
    }
  } else if (preset === 'nested') {
    // Nested gas/water cells inside outer cell + companion bubble
    b.addCircle(cx - 45 * scale, cy, 168 * scale, 1.06, 0.96);
    b.addCircle(cx - 95 * scale, cy - 18 * scale, 64 * scale);
    b.addCircle(cx - 95 * scale, cy - 18 * scale, 26 * scale);
    b.addCircle(cx + 32 * scale, cy + 32 * scale, 48 * scale);
    b.addCircle(cx + 215 * scale, cy - 42 * scale, 56 * scale);
  } else if (preset === 'empty') {
    // Empty bounded chamber
  }

  return {
    vertices: b.vertices,
    vertexMap: b.vertexMap,
    edges: b.edges,
    nextVertexId: b.nextVertexId,
    nextEdgeId: b.nextEdgeId,
  };
}
