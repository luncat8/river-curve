import {
  computePolygonAreaAndBounds,
  findInteriorPoint,
  pointInPolygon,
  Pt,
} from './geometry';
import { Cell, Cycle, Edge, HalfEdge, SimParams, Vertex } from './types';

export interface TopologyResult {
  halfEdges: HalfEdge[];
  cells: Cell[];
  cellMap: Map<number, Cell>;
  exteriorCycles: Cycle[];
  adjacencyByVertex: Map<number, HalfEdge[]>;
  nextCellId: number;
}

const MIN_CELL_AREA = 16;
const MIN_EFFECTIVE_AREA = 45;

export function extractTopologyAndUpdateGas(
  vertices: Vertex[],
  vertexMap: Map<number, Vertex>,
  edges: Edge[],
  prevCells: Cell[],
  nextCellIdIn: number,
  params: SimParams
): TopologyResult {
  let nextCellId = nextCellIdIn;

  for (const v of vertices) {
    v.degree = 0;
  }

  const halfEdges: HalfEdge[] = [];
  const adj = new Map<number, HalfEdge[]>();

  for (let ei = 0; ei < edges.length; ei++) {
    const e = edges[ei];
    if (e.v0 === e.v1) continue;
    const va = vertexMap.get(e.v0);
    const vb = vertexMap.get(e.v1);
    if (!va || !vb) continue;

    va.degree++;
    vb.degree++;

    const dx = vb.x - va.x;
    const dy = vb.y - va.y;

    const h0Idx = halfEdges.length;
    const h1Idx = h0Idx + 1;

    const h0: HalfEdge = {
      index: h0Idx,
      edgeIndex: ei,
      from: e.v0,
      to: e.v1,
      angle: Math.atan2(dy, dx),
      twin: h1Idx,
      next: -1,
      prevCellId: e.prevCell01,
    };

    const h1: HalfEdge = {
      index: h1Idx,
      edgeIndex: ei,
      from: e.v1,
      to: e.v0,
      angle: Math.atan2(-dy, -dx),
      twin: h0Idx,
      next: -1,
      prevCellId: e.prevCell10,
    };

    halfEdges.push(h0, h1);

    let listA = adj.get(e.v0);
    if (!listA) {
      listA = [];
      adj.set(e.v0, listA);
    }
    listA.push(h0);

    let listB = adj.get(e.v1);
    if (!listB) {
      listB = [];
      adj.set(e.v1, listB);
    }
    listB.push(h1);
  }

  // Sort outgoing half-edges at each vertex ascending by angle
  const indexInVertexList = new Int32Array(halfEdges.length);
  for (const [, list] of adj) {
    list.sort((a, b) => {
      if (a.angle !== b.angle) return a.angle - b.angle;
      return a.to - b.to;
    });
    for (let i = 0; i < list.length; i++) {
      indexInVertexList[list[i].index] = i;
    }
  }

  // Link next pointers: for incoming half-edge h (from -> to),
  // next is the edge immediately preceding h.twin in cyclic ascending angle order around h.to.
  for (let i = 0; i < halfEdges.length; i++) {
    const h = halfEdges[i];
    const list = adj.get(h.to);
    if (!list || list.length === 0) continue;
    const twinPos = indexInVertexList[h.twin];
    const nextPos = (twinPos - 1 + list.length) % list.length;
    h.next = list[nextPos].index;
  }

  // Trace all planar face cycles
  const visited = new Uint8Array(halfEdges.length);
  const rawPositiveCycles: Cycle[] = [];
  const exteriorCycles: Cycle[] = [];
  const cyclePolys = new Map<number, Pt[]>();

  let tempCycleCounter = 0;
  const maxSteps = Math.max(halfEdges.length + 4, 64);

  for (let start = 0; start < halfEdges.length; start++) {
    if (visited[start]) continue;

    const heIndices: number[] = [];
    const vertIds: number[] = [];
    const poly: Pt[] = [];

    let curr = start;
    let steps = 0;
    let valid = true;

    while (!visited[curr]) {
      visited[curr] = 1;
      const h = halfEdges[curr];
      heIndices.push(curr);
      vertIds.push(h.from);
      const v = vertexMap.get(h.from)!;
      poly.push({ x: v.x, y: v.y });
      curr = h.next;
      steps++;
      if (curr < 0 || steps > maxSteps) {
        valid = false;
        break;
      }
      if (curr === start) break;
    }

    if (!valid || heIndices.length < 3 || curr !== start) {
      continue;
    }

    const stats = computePolygonAreaAndBounds(poly);
    const interior =
      stats.signedArea > MIN_CELL_AREA
        ? findInteriorPoint(poly, stats.centroidX, stats.centroidY, stats.minY, stats.maxY)
        : { x: stats.centroidX, y: stats.centroidY };

    const cid = tempCycleCounter++;
    const cycle: Cycle = {
      id: cid,
      vertexIds: vertIds,
      halfEdgeIndices: heIndices,
      signedArea: stats.signedArea,
      minX: stats.minX,
      minY: stats.minY,
      maxX: stats.maxX,
      maxY: stats.maxY,
      interiorX: interior.x,
      interiorY: interior.y,
      parentId: -1,
    };

    if (stats.signedArea > MIN_CELL_AREA) {
      rawPositiveCycles.push(cycle);
      cyclePolys.set(cid, poly);
    } else if (stats.signedArea < -MIN_CELL_AREA) {
      // Negative signed area -> outer boundary of a connected component
      exteriorCycles.push(cycle);
    }
  }

  // Sort positive cycles smallest area first for nested containment resolution
  rawPositiveCycles.sort((a, b) => a.signedArea - b.signedArea);

  // Build vertex set per positive cycle to avoid claiming shared-component cycles as parent
  const cycleVertexSets = new Map<number, Set<number>>();
  for (const c of rawPositiveCycles) {
    cycleVertexSets.set(c.id, new Set(c.vertexIds));
  }

  // Find direct enclosing parent for each positive cycle (smallest larger cycle containing interior point)
  const childAreaSum = new Map<number, number>();
  for (let i = 0; i < rawPositiveCycles.length; i++) {
    const child = rawPositiveCycles[i];
    const childVerts = cycleVertexSets.get(child.id)!;

    for (let j = i + 1; j < rawPositiveCycles.length; j++) {
      const cand = rawPositiveCycles[j];
      if (cand.signedArea <= child.signedArea * 1.02) continue;
      if (
        child.interiorX < cand.minX ||
        child.interiorX > cand.maxX ||
        child.interiorY < cand.minY ||
        child.interiorY > cand.maxY
      ) {
        continue;
      }

      // Skip if they share vertices? Wait: a disconnected inner bubble doesn't share vertices,
      // OR a bubble attached at ONE point inside another bubble's cavity has interiorX strictly inside!
      // Just check that child isn't sharing > 1 vertex (i.e. not an adjacent wall sibling)
      let sharedCount = 0;
      const candVerts = cycleVertexSets.get(cand.id)!;
      for (const vid of childVerts) {
        if (candVerts.has(vid)) {
          sharedCount++;
          if (sharedCount >= 2) break;
        }
      }
      if (sharedCount >= 2) continue;

      const candPoly = cyclePolys.get(cand.id)!;
      if (pointInPolygon(child.interiorX, child.interiorY, candPoly)) {
        child.parentId = cand.id;
        childAreaSum.set(cand.id, (childAreaSum.get(cand.id) ?? 0) + child.signedArea);
        break;
      }
    }
  }

  // Also map each negative exterior cycle to its smallest enclosing positive cycle (if nested!)
  for (const ext of exteriorCycles) {
    // Pick a vertex on ext that is not shared with candidate, or test midpoint of first non-shared vertex
    const extVertSet = new Set(ext.vertexIds);
    for (let j = 0; j < rawPositiveCycles.length; j++) {
      const cand = rawPositiveCycles[j];
      if (cand.signedArea <= Math.abs(ext.signedArea) * 1.02) continue;
      if (
        ext.minX < cand.minX ||
        ext.maxX > cand.maxX ||
        ext.minY < cand.minY ||
        ext.maxY > cand.maxY
      ) {
        continue;
      }
      const candVerts = cycleVertexSets.get(cand.id)!;
      let sharedCount = 0;
      let testPt: Pt | null = null;
      for (const vid of extVertSet) {
        if (candVerts.has(vid)) {
          sharedCount++;
        } else if (!testPt) {
          const v = vertexMap.get(vid);
          if (v) testPt = { x: v.x, y: v.y };
        }
      }
      if (sharedCount >= 2 || !testPt) continue;
      const candPoly = cyclePolys.get(cand.id)!;
      if (pointInPolygon(testPt.x, testPt.y, candPoly)) {
        ext.parentId = cand.id; // temporary cycle id; remapped to final Cell ID below
        break;
      }
    }
  }

  // Match positive cycles to previous cells to conserve PV = nRT
  const prevCellMap = new Map<number, Cell>();
  for (const pc of prevCells) {
    prevCellMap.set(pc.id, pc);
  }

  interface PendingCell {
    cycle: Cycle;
    effectiveArea: number;
    votes: Map<number, number>;
    topDonorId: number;
    claimedDonors: number[];
    finalId: number;
    gasAmount: number;
    hue: number;
  }

  const pendingCells: PendingCell[] = [];
  const donorClaimants = new Map<number, PendingCell[]>();

  for (const c of rawPositiveCycles) {
    const effArea = Math.max(c.signedArea - (childAreaSum.get(c.id) ?? 0), MIN_EFFECTIVE_AREA);
    const votes = new Map<number, number>();
    let totalOldVotes = 0;

    for (const hi of c.halfEdgeIndices) {
      const h = halfEdges[hi];
      if (h.prevCellId >= 0 && prevCellMap.has(h.prevCellId)) {
        const va = vertexMap.get(h.from)!;
        const vb = vertexMap.get(h.to)!;
        const len = Math.hypot(vb.x - va.x, vb.y - va.y);
        votes.set(h.prevCellId, (votes.get(h.prevCellId) ?? 0) + len);
        totalOldVotes += len;
      }
    }

    let topDonorId = -1;
    let topVote = -1;
    for (const [oldId, weight] of votes) {
      if (weight > topVote) {
        topVote = weight;
        topDonorId = oldId;
      }
    }

    const claimedDonors: number[] = [];
    if (totalOldVotes > 0) {
      for (const [oldId, weight] of votes) {
        if (oldId === topDonorId || weight >= totalOldVotes * 0.18) {
          claimedDonors.push(oldId);
        }
      }
    }

    const pc: PendingCell = {
      cycle: c,
      effectiveArea: effArea,
      votes,
      topDonorId,
      claimedDonors,
      finalId: -1,
      gasAmount: 0,
      hue: 192,
    };

    for (const oldId of claimedDonors) {
      let arr = donorClaimants.get(oldId);
      if (!arr) {
        arr = [];
        donorClaimants.set(oldId, arr);
      }
      arr.push(pc);
    }

    pendingCells.push(pc);
  }

  // Distribute each previous cell's conserved gasAmount across its claimants proportional to effectiveArea
  const usedCellIds = new Set<number>();
  // Sort pendingCells largest area first so dominant survivor keeps original ID/hue on a split
  const sortedForId = [...pendingCells].sort((a, b) => b.effectiveArea - a.effectiveArea);

  for (const [oldId, claimants] of donorClaimants) {
    const oldCell = prevCellMap.get(oldId)!;
    let areaSum = 0;
    for (const cl of claimants) areaSum += cl.effectiveArea;
    if (areaSum <= 0) continue;

    for (const cl of claimants) {
      cl.gasAmount += oldCell.gasAmount * (cl.effectiveArea / areaSum);
    }
  }

  // Assign stable IDs and hues
  const tempCycleToFinalCellId = new Map<number, number>();

  for (const pc of sortedForId) {
    if (pc.topDonorId >= 0 && !usedCellIds.has(pc.topDonorId)) {
      pc.finalId = pc.topDonorId;
      usedCellIds.add(pc.topDonorId);
      pc.hue = prevCellMap.get(pc.topDonorId)!.hue;
    } else {
      pc.finalId = nextCellId++;
      if (pc.topDonorId >= 0 && prevCellMap.has(pc.topDonorId)) {
        pc.hue = prevCellMap.get(pc.topDonorId)!.hue;
      } else {
        pc.hue = (178 + ((pc.finalId * 37) % 140)) % 360;
      }
    }
    tempCycleToFinalCellId.set(pc.cycle.id, pc.finalId);
  }

  // Initialize newly enclosed cells that had zero old donors (enclosed from ambient or inside a parent)
  // Resolve top-down (parents before children) so nested new cells can inherit parent pressure!
  const pendingByTempId = new Map<number, PendingCell>();
  for (const pc of pendingCells) pendingByTempId.set(pc.cycle.id, pc);

  // Process largest area first (parents always have larger rawArea than children)
  for (let i = pendingCells.length - 1; i >= 0; i--) {
    const pc = pendingCells[i];
    const finalParentId =
      pc.cycle.parentId >= 0 ? tempCycleToFinalCellId.get(pc.cycle.parentId) ?? -1 : -1;

    if (pc.claimedDonors.length === 0) {
      let outsideP = params.ambientPressure;
      if (pc.cycle.parentId >= 0) {
        const parentPending = pendingByTempId.get(pc.cycle.parentId);
        if (parentPending && parentPending.gasAmount > 0) {
          outsideP = parentPending.gasAmount / parentPending.effectiveArea;
        }
      }
      pc.gasAmount = outsideP * pc.effectiveArea;
    }
    pc.cycle.parentId = finalParentId;
  }

  // Finalize Cell objects and map exterior cycle parentIds to final Cell IDs
  const cells: Cell[] = [];
  const cellMap = new Map<number, Cell>();

  for (const pc of pendingCells) {
    const pressure = pc.gasAmount / Math.max(pc.effectiveArea, MIN_EFFECTIVE_AREA);
    const cell: Cell = {
      id: pc.finalId,
      vertexIds: pc.cycle.vertexIds,
      halfEdgeIndices: pc.cycle.halfEdgeIndices,
      rawArea: pc.cycle.signedArea,
      effectiveArea: pc.effectiveArea,
      gasAmount: pc.gasAmount,
      pressure,
      parentId: pc.cycle.parentId,
      minX: pc.cycle.minX,
      minY: pc.cycle.minY,
      maxX: pc.cycle.maxX,
      maxY: pc.cycle.maxY,
      interiorX: pc.cycle.interiorX,
      interiorY: pc.cycle.interiorY,
      hue: pc.hue,
    };
    cells.push(cell);
    cellMap.set(cell.id, cell);

    // Stamp cell ID onto half-edges' edge prevCell fields
    for (const hi of pc.cycle.halfEdgeIndices) {
      const h = halfEdges[hi];
      const e = edges[h.edgeIndex];
      if (h.from === e.v0) e.prevCell01 = cell.id;
      else e.prevCell10 = cell.id;
    }
  }

  // Clear prevCell on exterior/open half-edges and remap exterior parentId
  for (const ext of exteriorCycles) {
    if (ext.parentId >= 0) {
      ext.parentId = tempCycleToFinalCellId.get(ext.parentId) ?? -1;
    }
    for (const hi of ext.halfEdgeIndices) {
      const h = halfEdges[hi];
      const e = edges[h.edgeIndex];
      if (h.from === e.v0) e.prevCell01 = -1;
      else e.prevCell10 = -1;
    }
  }

  return {
    halfEdges,
    cells,
    cellMap,
    exteriorCycles,
    adjacencyByVertex: adj,
    nextCellId,
  };
}
