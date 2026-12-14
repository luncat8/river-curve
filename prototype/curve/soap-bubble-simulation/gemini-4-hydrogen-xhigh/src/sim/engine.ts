import { dist, pointInPolygon, Pt } from './geometry';
import { stepPhysicsSubstep } from './physics';
import { buildPresetScene } from './presets';
import {
  adaptEdgeLengths,
  cleanupDrainedCells,
  detectAndMergeCollisions,
  RemeshContext,
} from './remesh';
import { extractTopologyAndUpdateGas, TopologyResult } from './topology';
import {
  Cell,
  DEFAULT_SIM_PARAMS,
  Edge,
  InteractionTool,
  PointerState,
  PresetId,
  SimParams,
  SimStats,
  Vertex,
} from './types';

export class MembraneSim {
  vertices: Vertex[] = [];
  vertexMap = new Map<number, Vertex>();
  edges: Edge[] = [];
  topo: TopologyResult;
  params: SimParams;
  pointer: PointerState;

  width: number;
  height: number;
  paused = false;
  activeTool: InteractionTool = 'magnetGas';
  currentPreset: PresetId = 'foam';

  private nextVertexId = 1;
  private nextEdgeId = 1;
  private nextCellId = 1;
  private spawnCooldown = 0;
  private activePumpCellId = -1;
  private activeDrawLastVertexId = -1;

  constructor(width: number, height: number, initialParams?: Partial<SimParams>) {
    this.width = Math.max(320, width);
    this.height = Math.max(320, height);
    this.params = { ...DEFAULT_SIM_PARAMS, ...initialParams };
    this.pointer = {
      inside: false,
      x: this.width * 0.5,
      y: this.height * 0.5,
      prevX: this.width * 0.5,
      prevY: this.height * 0.5,
      vx: 0,
      vy: 0,
      leftDown: false,
      rightDown: false,
      middleDown: false,
      spaceDown: false,
      lastMoveTime: 0,
      magnetActive: false,
      hoveredCellId: -1,
    };

    this.topo = {
      halfEdges: [],
      cells: [],
      cellMap: new Map(),
      exteriorCycles: [],
      adjacencyByVertex: new Map(),
      nextCellId: 1,
    };

    this.loadPreset('foam');
  }

  loadPreset(preset: PresetId): void {
    this.currentPreset = preset;
    const built = buildPresetScene(preset, this.width, this.height, this.params);
    this.vertices = built.vertices;
    this.vertexMap = built.vertexMap;
    this.edges = built.edges;
    this.nextVertexId = built.nextVertexId;
    this.nextEdgeId = built.nextEdgeId;
    this.nextCellId = 1;
    this.activePumpCellId = -1;
    this.activeDrawLastVertexId = -1;

    this.topo = extractTopologyAndUpdateGas(
      this.vertices,
      this.vertexMap,
      this.edges,
      [],
      this.nextCellId,
      this.params
    );
    this.nextCellId = this.topo.nextCellId;
  }

  resize(width: number, height: number): void {
    const newW = Math.max(320, width);
    const newH = Math.max(320, height);
    const dx = (newW - this.width) * 0.5;
    const dy = (newH - this.height) * 0.5;
    this.width = newW;
    this.height = newH;

    const margin = this.params.borderMargin;
    for (const v of this.vertices) {
      v.x = Math.min(newW - margin, Math.max(margin, v.x + dx));
      v.y = Math.min(newH - margin, Math.max(margin, v.y + dy));
    }
  }

  findCellAtPoint(x: number, y: number): Cell | null {
    // Cells are sorted smallest rawArea first in topology output, so inner nested cells match first!
    for (const cell of this.topo.cells) {
      if (x < cell.minX || x > cell.maxX || y < cell.minY || y > cell.maxY) continue;
      const poly: Pt[] = [];
      for (const vid of cell.vertexIds) {
        const v = this.vertexMap.get(vid);
        if (v) poly.push({ x: v.x, y: v.y });
      }
      if (poly.length >= 3 && pointInPolygon(x, y, poly)) {
        return cell;
      }
    }
    return null;
  }

  /** Fallback: find closest cell near brush perimeter (useful when sinking small cells) */
  findCellNearBrush(x: number, y: number, maxReach: number): Cell | null {
    const direct = this.findCellAtPoint(x, y);
    if (direct) return direct;

    let best: Cell | null = null;
    let bestD = maxReach;
    for (const cell of this.topo.cells) {
      for (const vid of cell.vertexIds) {
        const v = this.vertexMap.get(vid);
        if (!v) continue;
        const d = Math.hypot(v.x - x, v.y - y);
        if (d < bestD) {
          bestD = d;
          best = cell;
        }
      }
    }
    return best;
  }

  private spawnBubbleAroundPointer(): Cell | null {
    const r = Math.max(16, this.params.brushRadius + 14);
    const margin = this.params.borderMargin + r + 4;
    if (
      this.pointer.x < margin ||
      this.pointer.x > this.width - margin ||
      this.pointer.y < margin ||
      this.pointer.y > this.height - margin
    ) {
      // Clamp spawn center slightly inward from map border
    }
    const cx = Math.min(this.width - this.params.borderMargin - r - 2, Math.max(this.params.borderMargin + r + 2, this.pointer.x));
    const cy = Math.min(this.height - this.params.borderMargin - r - 2, Math.max(this.params.borderMargin + r + 2, this.pointer.y));

    const spacing = 0.5 * (this.params.segmentMin + this.params.segmentMax);
    const count = Math.max(12, Math.round((2 * Math.PI * r) / spacing));
    const ring: Vertex[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2;
      const v: Vertex = {
        id: this.nextVertexId++,
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r,
        vx: 0,
        vy: 0,
        fx: 0,
        fy: 0,
        degree: 2,
      };
      this.vertices.push(v);
      this.vertexMap.set(v.id, v);
      ring.push(v);
    }

    for (let i = 0; i < count; i++) {
      const u = ring[i];
      const v = ring[(i + 1) % count];
      this.edges.push({
        id: this.nextEdgeId++,
        v0: u.id,
        v1: v.id,
        restLength: dist(u.x, u.y, v.x, v.y),
        prevCell01: -1,
        prevCell10: -1,
      });
    }

    this.topo = extractTopologyAndUpdateGas(
      this.vertices,
      this.vertexMap,
      this.edges,
      this.topo.cells,
      this.nextCellId,
      this.params
    );
    this.nextCellId = this.topo.nextCellId;
    return this.findCellAtPoint(cx, cy);
  }

  startDrawStroke(x: number, y: number): void {
    const v: Vertex = {
      id: this.nextVertexId++,
      x,
      y,
      vx: 0,
      vy: 0,
      fx: 0,
      fy: 0,
      degree: 0,
    };
    this.vertices.push(v);
    this.vertexMap.set(v.id, v);
    this.activeDrawLastVertexId = v.id;
  }

  continueDrawStroke(x: number, y: number): void {
    if (this.activeDrawLastVertexId < 0) return;
    const prev = this.vertexMap.get(this.activeDrawLastVertexId);
    if (!prev) {
      this.activeDrawLastVertexId = -1;
      return;
    }

    const d = dist(prev.x, prev.y, x, y);
    const stepLen = 0.5 * (this.params.segmentMin + this.params.segmentMax);
    if (d < stepLen * 0.9) return;

    const steps = Math.max(1, Math.floor(d / stepLen));
    let last = prev;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const nx = prev.x + (x - prev.x) * t;
      const ny = prev.y + (y - prev.y) * t;
      const curr: Vertex = {
        id: this.nextVertexId++,
        x: nx,
        y: ny,
        vx: 0,
        vy: 0,
        fx: 0,
        fy: 0,
        degree: 1,
      };
      this.vertices.push(curr);
      this.vertexMap.set(curr.id, curr);
      this.edges.push({
        id: this.nextEdgeId++,
        v0: last.id,
        v1: curr.id,
        restLength: dist(last.x, last.y, curr.x, curr.y),
        prevCell01: -1,
        prevCell10: -1,
      });
      last = curr;
    }
    this.activeDrawLastVertexId = last.id;
  }

  endDrawStroke(): void {
    this.activeDrawLastVertexId = -1;
  }

  step(rawDt: number, nowMs: number): void {
    const dt = Math.min(0.033, Math.max(0.001, rawDt));
    if (this.spawnCooldown > 0) this.spawnCooldown = Math.max(0, this.spawnCooldown - dt);

    // Determine whether pointer magnet is active
    if (this.activeTool === 'magnetGas') {
      const recentlyMoved = nowMs - this.pointer.lastMoveTime < 140;
      const pumping = this.pointer.leftDown || this.pointer.rightDown;
      this.pointer.magnetActive =
        this.pointer.inside &&
        (this.pointer.spaceDown || this.pointer.middleDown || (recentlyMoved && !pumping));
    } else if (this.activeTool === 'sculptLmb') {
      this.pointer.magnetActive =
        this.pointer.inside &&
        (this.pointer.leftDown || this.pointer.spaceDown || this.pointer.middleDown);
    } else {
      this.pointer.magnetActive = this.pointer.inside && (this.pointer.spaceDown || this.pointer.middleDown);
    }

    // Update hovered cell
    const hovered = this.pointer.inside
      ? this.findCellAtPoint(this.pointer.x, this.pointer.y)
      : null;
    this.pointer.hoveredCellId = hovered ? hovered.id : -1;

    // Handle LMB add gas / RMB sink gas
    const canPumpGas = this.activeTool === 'magnetGas';
    if (this.pointer.inside && canPumpGas) {
      if (this.pointer.leftDown && !this.pointer.rightDown) {
        let target: Cell | null =
          hovered ??
          (this.activePumpCellId >= 0 ? this.topo.cellMap.get(this.activePumpCellId) ?? null : null);

        if (!target && this.spawnCooldown <= 0) {
          target = this.spawnBubbleAroundPointer();
          this.spawnCooldown = 0.35;
        }
        if (target) {
          this.activePumpCellId = target.id;
          target.gasAmount += this.params.gasPumpRate * dt;
          target.pressure = target.gasAmount / Math.max(target.effectiveArea, 45);
        }
      } else if (this.pointer.rightDown) {
        const target =
          hovered ?? this.findCellNearBrush(this.pointer.x, this.pointer.y, this.params.brushRadius + 24);
        if (target) {
          target.gasAmount = Math.max(0, target.gasAmount - this.params.gasPumpRate * 1.15 * dt);
          target.pressure = target.gasAmount / Math.max(target.effectiveArea, 45);
        }
      } else {
        this.activePumpCellId = -1;
      }
    } else if (this.activeTool === 'sculptLmb' && this.pointer.inside && this.pointer.rightDown) {
      const target =
        hovered ?? this.findCellNearBrush(this.pointer.x, this.pointer.y, this.params.brushRadius + 24);
      if (target) {
        target.gasAmount = Math.max(0, target.gasAmount - this.params.gasPumpRate * 1.15 * dt);
        target.pressure = target.gasAmount / Math.max(target.effectiveArea, 45);
      }
    }

    if (!this.paused) {
      // Sub-step physics for stability
      const substeps = 2;
      const subDt = dt / substeps;
      for (let s = 0; s < substeps; s++) {
        stepPhysicsSubstep(
          this.vertices,
          this.vertexMap,
          this.edges,
          this.topo,
          this.pointer,
          this.params,
          this.width,
          this.height,
          subDt
        );
      }

      // Adaptive subdivision, collapse, collision junction merge, and gas topology update
      const remeshCtx: RemeshContext = {
        vertices: this.vertices,
        vertexMap: this.vertexMap,
        edges: this.edges,
        cells: this.topo.cells,
        nextVertexId: this.nextVertexId,
        nextEdgeId: this.nextEdgeId,
      };

      adaptEdgeLengths(remeshCtx, this.params);
      detectAndMergeCollisions(remeshCtx, this.params);
      cleanupDrainedCells(remeshCtx);

      this.vertices = remeshCtx.vertices;
      this.vertexMap = remeshCtx.vertexMap;
      this.edges = remeshCtx.edges;
      this.nextVertexId = remeshCtx.nextVertexId;
      this.nextEdgeId = remeshCtx.nextEdgeId;

      this.topo = extractTopologyAndUpdateGas(
        this.vertices,
        this.vertexMap,
        this.edges,
        this.topo.cells,
        this.nextCellId,
        this.params
      );
      this.nextCellId = this.topo.nextCellId;
    }

    // Smoothly decay pointer velocity so stale move velocity doesn't linger
    this.pointer.vx *= Math.exp(-16 * dt);
    this.pointer.vy *= Math.exp(-16 * dt);
  }

  stepOnce(): void {
    const wasPaused = this.paused;
    this.paused = false;
    this.step(1 / 60, performance.now());
    this.paused = wasPaused;
  }

  getStats(): SimStats {
    let junctions = 0;
    for (const v of this.vertices) {
      if (v.degree >= 3) junctions++;
    }
    let totalGas = 0;
    for (const c of this.topo.cells) {
      totalGas += c.gasAmount;
    }
    return {
      vertexCount: this.vertices.length,
      edgeCount: this.edges.length,
      cellCount: this.topo.cells.length,
      junctionCount: junctions,
      totalGas,
    };
  }
}
