import { closestPointOnSegment, dist, segmentIntersection } from './geometry';
import { Cell, Edge, SimParams, Vertex } from './types';

export interface RemeshContext {
  vertices: Vertex[];
  vertexMap: Map<number, Vertex>;
  edges: Edge[];
  cells: Cell[];
  nextVertexId: number;
  nextEdgeId: number;
}

function buildAdjacency(edges: Edge[]): Map<number, Set<number>> {
  const adj = new Map<number, Set<number>>();
  for (const e of edges) {
    let s0 = adj.get(e.v0);
    if (!s0) {
      s0 = new Set();
      adj.set(e.v0, s0);
    }
    s0.add(e.v1);

    let s1 = adj.get(e.v1);
    if (!s1) {
      s1 = new Set();
      adj.set(e.v1, s1);
    }
    s1.add(e.v0);
  }
  return adj;
}

function getEdgesForVertex(edges: Edge[]): Map<number, Edge[]> {
  const map = new Map<number, Edge[]>();
  for (const e of edges) {
    let l0 = map.get(e.v0);
    if (!l0) {
      l0 = [];
      map.set(e.v0, l0);
    }
    l0.push(e);

    let l1 = map.get(e.v1);
    if (!l1) {
      l1 = [];
      map.set(e.v1, l1);
    }
    l1.push(e);
  }
  return map;
}

function otherEnd(e: Edge, vid: number): number {
  return e.v0 === vid ? e.v1 : e.v0;
}

/** Collect all vertices within maxHops of startId */
function getHopNeighborhood(startId: number, adj: Map<number, Set<number>>, maxHops: number): Set<number> {
  const visited = new Set<number>([startId]);
  let frontier = [startId];
  for (let hop = 0; hop < maxHops; hop++) {
    const nextFrontier: number[] = [];
    for (const u of frontier) {
      const neighbors = adj.get(u);
      if (!neighbors) continue;
      for (const w of neighbors) {
        if (!visited.has(w)) {
          visited.add(w);
          nextFrontier.push(w);
        }
      }
    }
    if (nextFrontier.length === 0) break;
    frontier = nextFrontier;
  }
  return visited;
}

function removeVertexById(ctx: RemeshContext, vid: number): void {
  ctx.vertexMap.delete(vid);
  const idx = ctx.vertices.findIndex((v) => v.id === vid);
  if (idx >= 0) ctx.vertices.splice(idx, 1);
}

function removeEdgeById(ctx: RemeshContext, eid: number): void {
  const idx = ctx.edges.findIndex((e) => e.id === eid);
  if (idx >= 0) ctx.edges.splice(idx, 1);
}

/** Rewire edge `e` so endpoint `oldVid` becomes `newVid`, preserving half-edge orientation metadata */
function rewireEdgeEndpoint(e: Edge, oldVid: number, newVid: number): void {
  if (e.v0 === oldVid) {
    e.v0 = newVid;
  } else if (e.v1 === oldVid) {
    e.v1 = newVid;
  }
}

/**
 * Clean up drained/empty cells that user sucked dry with RMB.
 */
export function cleanupDrainedCells(ctx: RemeshContext): boolean {
  let changed = false;
  for (const cell of ctx.cells) {
    if (cell.gasAmount > 90 || cell.rawArea > 150) continue;

    // Standalone small loop (all vertices degree <= 2) -> pop cleanly
    let allSimple = true;
    for (const vid of cell.vertexIds) {
      const v = ctx.vertexMap.get(vid);
      if (v && v.degree > 2) {
        allSimple = false;
        break;
      }
    }

    if (allSimple && cell.vertexIds.length <= 14) {
      const deadVerts = new Set(cell.vertexIds);
      ctx.edges = ctx.edges.filter((e) => !deadVerts.has(e.v0) && !deadVerts.has(e.v1));
      ctx.vertices = ctx.vertices.filter((v) => !deadVerts.has(v.id));
      for (const vid of deadVerts) ctx.vertexMap.delete(vid);
      changed = true;
      break;
    }
  }
  return changed;
}

/**
 * Subdivide segments longer than segmentMax, and safely collapse segments shorter than segmentMin.
 */
export function adaptEdgeLengths(ctx: RemeshContext, params: SimParams): void {
  const maxLen = params.segmentMax;
  const minLen = params.segmentMin;
  const maxLenSq = maxLen * maxLen;
  const minLenSq = minLen * minLen;

  // 1. Subdivide long edges (cap per step to keep frame smooth)
  let splitCount = 0;
  const edgesSnapshot = [...ctx.edges];
  for (const e of edgesSnapshot) {
    if (splitCount >= 28) break;
    const va = ctx.vertexMap.get(e.v0);
    const vb = ctx.vertexMap.get(e.v1);
    if (!va || !vb) continue;

    const dx = vb.x - va.x;
    const dy = vb.y - va.y;
    const dSq = dx * dx + dy * dy;
    if (dSq > maxLenSq) {
      const midId = ctx.nextVertexId++;
      const mid: Vertex = {
        id: midId,
        x: 0.5 * (va.x + vb.x),
        y: 0.5 * (va.y + vb.y),
        vx: 0.5 * (va.vx + vb.vx),
        vy: 0.5 * (va.vy + vb.vy),
        fx: 0,
        fy: 0,
        degree: 2,
      };
      ctx.vertices.push(mid);
      ctx.vertexMap.set(midId, mid);

      const oldV1 = e.v1;
      const halfRest = Math.max(minLen, Math.min(maxLen, 0.5 * e.restLength));
      e.v1 = midId;
      e.restLength = halfRest;

      const newEdge: Edge = {
        id: ctx.nextEdgeId++,
        v0: midId,
        v1: oldV1,
        restLength: halfRest,
        prevCell01: e.prevCell01,
        prevCell10: e.prevCell10,
      };
      ctx.edges.push(newEdge);
      splitCount++;
    }
  }

  // 2. Collapse short edges (safe topological checks)
  let adj = buildAdjacency(ctx.edges);
  let vertEdges = getEdgesForVertex(ctx.edges);
  let collapseCount = 0;

  // Iterate over a copy since we mutate ctx.edges
  const candidateEdges = [...ctx.edges];
  const deadEdges = new Set<number>();
  const deadVerts = new Set<number>();

  for (const e of candidateEdges) {
    if (collapseCount >= 20) break;
    if (deadEdges.has(e.id)) continue;
    if (deadVerts.has(e.v0) || deadVerts.has(e.v1)) continue;

    const va = ctx.vertexMap.get(e.v0);
    const vb = ctx.vertexMap.get(e.v1);
    if (!va || !vb) continue;

    const dx = vb.x - va.x;
    const dy = vb.y - va.y;
    const dSq = dx * dx + dy * dy;
    if (dSq >= minLenSq) continue;

    const degA = adj.get(va.id)?.size ?? 0;
    const degB = adj.get(vb.id)?.size ?? 0;

    // Case A: Dangling tip shrinking too small
    if ((degA === 1 && degB >= 2) || (degB === 1 && degA >= 2)) {
      if (dSq < minLenSq * 0.45) {
        const tip = degA === 1 ? va : vb;
        const anchor = degA === 1 ? vb : va;
        deadEdges.add(e.id);
        deadVerts.add(tip.id);
        adj.get(anchor.id)?.delete(tip.id);
        adj.delete(tip.id);
        collapseCount++;
      }
      continue;
    }

    // Case B: Both degree 2 (standard chain points)
    if (degA === 2 && degB === 2) {
      const edgesA = (vertEdges.get(va.id) ?? []).filter((ed) => !deadEdges.has(ed.id));
      const edgesB = (vertEdges.get(vb.id) ?? []).filter((ed) => !deadEdges.has(ed.id));
      const otherEdgeA = edgesA.find((ed) => ed.id !== e.id);
      const otherEdgeB = edgesB.find((ed) => ed.id !== e.id);
      if (!otherEdgeA || !otherEdgeB) continue;

      const neighborA = otherEnd(otherEdgeA, va.id);
      const neighborB = otherEnd(otherEdgeB, vb.id);

      // Guard against collapsing a 3-vertex triangle into a 2-gon!
      if (neighborA === neighborB) continue;

      // Collapse vb into va at midpoint
      va.x = 0.5 * (va.x + vb.x);
      va.y = 0.5 * (va.y + vb.y);
      va.vx = 0.5 * (va.vx + vb.vx);
      va.vy = 0.5 * (va.vy + vb.vy);

      rewireEdgeEndpoint(otherEdgeB, vb.id, va.id);
      otherEdgeA.restLength = Math.max(minLen, dist(va.x, va.y, ctx.vertexMap.get(neighborA)!.x, ctx.vertexMap.get(neighborA)!.y));
      otherEdgeB.restLength = Math.max(minLen, dist(va.x, va.y, ctx.vertexMap.get(neighborB)!.x, ctx.vertexMap.get(neighborB)!.y));

      // Update adj and vertEdges incrementally
      adj.get(va.id)?.delete(vb.id);
      adj.get(va.id)?.add(neighborB);
      adj.get(neighborB)?.delete(vb.id);
      adj.get(neighborB)?.add(va.id);
      adj.delete(vb.id);

      const listA = vertEdges.get(va.id);
      if (listA) listA.push(otherEdgeB);

      deadEdges.add(e.id);
      deadVerts.add(vb.id);
      collapseCount++;
      continue;
    }

    // Case C: One degree-2 vertex next to a junction (degree >= 3)
    if ((degA === 2 && degB >= 3) || (degB === 2 && degA >= 3)) {
      const simple = degA === 2 ? va : vb;
      const junction = degA === 2 ? vb : va;
      const edgesS = (vertEdges.get(simple.id) ?? []).filter((ed) => !deadEdges.has(ed.id));
      const otherEdge = edgesS.find((ed) => ed.id !== e.id);
      if (!otherEdge) continue;
      const neighborS = otherEnd(otherEdge, simple.id);

      // Don't collapse if it creates a duplicate edge or self-loop
      if (neighborS === junction.id || adj.get(junction.id)?.has(neighborS)) continue;

      rewireEdgeEndpoint(otherEdge, simple.id, junction.id);
      const nVert = ctx.vertexMap.get(neighborS)!;
      otherEdge.restLength = Math.max(minLen, dist(junction.x, junction.y, nVert.x, nVert.y));

      adj.get(junction.id)?.delete(simple.id);
      adj.get(junction.id)?.add(neighborS);
      adj.get(neighborS)?.delete(simple.id);
      adj.get(neighborS)?.add(junction.id);
      adj.delete(simple.id);

      const listJ = vertEdges.get(junction.id);
      if (listJ) listJ.push(otherEdge);

      deadEdges.add(e.id);
      deadVerts.add(simple.id);
      collapseCount++;
      continue;
    }

    // Case D: Two junctions (or any vertices) squeezed below 0.45 * segmentMin -> merge & dissolve tiny sliver triangles
    if (degA >= 3 && degB >= 3 && dSq < minLenSq * 0.22) {
      const nA = adj.get(va.id);
      const nB = adj.get(vb.id);
      if (!nA || !nB) continue;

      // Check shared neighbors: only merge if shared neighbor forms a tiny sliver (< 85 px^2)
      let largeShared = false;
      for (const w of nB) {
        if (w === va.id || !nA.has(w)) continue;
        const vw = ctx.vertexMap.get(w);
        if (!vw) {
          largeShared = true;
          break;
        }
        const triArea = 0.5 * Math.abs((vb.x - va.x) * (vw.y - va.y) - (vw.x - va.x) * (vb.y - va.y));
        if (triArea > 85) {
          largeShared = true;
          break;
        }
      }
      if (largeShared) continue;

      va.x = 0.5 * (va.x + vb.x);
      va.y = 0.5 * (va.y + vb.y);
      va.vx = 0.5 * (va.vx + vb.vx);
      va.vy = 0.5 * (va.vy + vb.vy);

      const edgesB = (vertEdges.get(vb.id) ?? []).filter((ed) => !deadEdges.has(ed.id));
      for (const ed of edgesB) {
        if (ed.id === e.id) continue;
        const w = otherEnd(ed, vb.id);
        if (w === va.id || nA.has(w)) {
          // Dissolve duplicate edge of tiny sliver triangle
          deadEdges.add(ed.id);
          adj.get(w)?.delete(vb.id);
        } else {
          rewireEdgeEndpoint(ed, vb.id, va.id);
          nA.add(w);
          adj.get(w)?.delete(vb.id);
          adj.get(w)?.add(va.id);
          vertEdges.get(va.id)?.push(ed);
        }
      }
      nA.delete(vb.id);
      adj.delete(vb.id);
      deadEdges.add(e.id);
      deadVerts.add(vb.id);
      collapseCount++;
    }
  }

  if (deadEdges.size > 0 || deadVerts.size > 0) {
    ctx.edges = ctx.edges.filter((e) => !deadEdges.has(e.id));
    ctx.vertices = ctx.vertices.filter((v) => !deadVerts.has(v.id));
    for (const vid of deadVerts) ctx.vertexMap.delete(vid);
  }
}

/**
 * Splits a degree-4 junction formed by grazing/bubble collision (acute exterior wedges < 62 deg)
 * into two degree-3 Y-junctions joined by a short shared wall, creating clean soap-film junctions.
 */
export function resolveAcuteDegree4Junctions(ctx: RemeshContext, params: SimParams): void {
  const adjEdges = getEdgesForVertex(ctx.edges);
  const splitDist = params.segmentMin * 0.34;
  let splitCount = 0;

  for (const v of [...ctx.vertices]) {
    if (splitCount >= 3) break;
    const inc = adjEdges.get(v.id);
    if (!inc || inc.length !== 4) continue;

    // Sort incident edges ascending by angle
    const sorted = inc
      .map((e) => {
        const oid = otherEnd(e, v.id);
        const ov = ctx.vertexMap.get(oid);
        if (!ov) return null;
        return {
          edge: e,
          otherId: oid,
          other: ov,
          angle: Math.atan2(ov.y - v.y, ov.x - v.x),
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.angle - b.angle);

    if (sorted.length !== 4) continue;

    const diffs: number[] = [];
    for (let i = 0; i < 4; i++) {
      const a0 = sorted[i].angle;
      const a1 = sorted[(i + 1) % 4].angle;
      let d = a1 - a0;
      if (d <= 0) d += Math.PI * 2;
      diffs.push(d);
    }

    // Check if opposite pairs (0, 2) or (1, 3) are acute wedges (< 64 deg) while alternating pairs are obtuse (> 112 deg)
    const rad64 = (64 * Math.PI) / 180;
    const rad112 = (112 * Math.PI) / 180;

    let pairStart = -1;
    if (diffs[0] < rad64 && diffs[2] < rad64 && diffs[1] > rad112 && diffs[3] > rad112) {
      pairStart = 0;
    } else if (diffs[1] < rad64 && diffs[3] < rad64 && diffs[0] > rad112 && diffs[2] > rad112) {
      pairStart = 1;
    }

    if (pairStart < 0) continue;

    const p0 = sorted[pairStart];
    const p1 = sorted[(pairStart + 1) % 4];
    const p2 = sorted[(pairStart + 2) % 4];
    const p3 = sorted[(pairStart + 3) % 4];

    // Bisectors of the two acute wedges (p0, p1) and (p2, p3)
    const dirA_x = Math.cos(p0.angle) + Math.cos(p1.angle);
    const dirA_y = Math.sin(p0.angle) + Math.sin(p1.angle);
    const lenA = Math.hypot(dirA_x, dirA_y) || 1;

    const dirB_x = Math.cos(p2.angle) + Math.cos(p3.angle);
    const dirB_y = Math.sin(p2.angle) + Math.sin(p3.angle);
    const lenB = Math.hypot(dirB_x, dirB_y) || 1;

    // Move v to J1 and spawn J2 (keep tiny initial offset so they don't cross neighbor edges)
    const vx0 = v.x;
    const vy0 = v.y;
    const safeSplit = Math.min(splitDist, 1.8);

    v.x = vx0 + (dirA_x / lenA) * safeSplit;
    v.y = vy0 + (dirA_y / lenA) * safeSplit;

    const j2Id = ctx.nextVertexId++;
    const j2: Vertex = {
      id: j2Id,
      x: vx0 + (dirB_x / lenB) * safeSplit,
      y: vy0 + (dirB_y / lenB) * safeSplit,
      vx: v.vx,
      vy: v.vy,
      fx: 0,
      fy: 0,
      degree: 3,
    };
    ctx.vertices.push(j2);
    ctx.vertexMap.set(j2Id, j2);

    // Rewire p2 and p3 from v to j2
    rewireEdgeEndpoint(p2.edge, v.id, j2Id);
    rewireEdgeEndpoint(p3.edge, v.id, j2Id);

    // Determine cell IDs on either side of bridge v -> j2:
    // Positive cycle in wedge (p1, p2) traverses p2 -> j2 -> v -> p1,
    // so j2 -> v (prevCell10) matches v -> p1, and v -> j2 (prevCell01) matches p0 -> v.
    const cellInWedge12 = p1.edge.v0 === v.id ? p1.edge.prevCell01 : p1.edge.prevCell10;
    const cellInWedge30 = p0.edge.v0 === v.id ? p0.edge.prevCell10 : p0.edge.prevCell01;

    const bridge: Edge = {
      id: ctx.nextEdgeId++,
      v0: v.id,
      v1: j2Id,
      restLength: Math.max(params.segmentMin * 0.65, dist(v.x, v.y, j2.x, j2.y)),
      prevCell01: cellInWedge30,
      prevCell10: cellInWedge12,
    };
    ctx.edges.push(bridge);
    splitCount++;
  }
}

/**
 * Detects collisions between non-adjacent segments or vertex-to-segment proximity
 * and merges them at a shared junction point.
 */
export function detectAndMergeCollisions(ctx: RemeshContext, params: SimParams): void {
  if (!params.autoMerge || ctx.edges.length < 2) return;

  const cellSize = Math.max(params.segmentMax * 1.4, 24);
  const grid = new Map<string, number[]>();

  // Spatial hash of all edge bounding boxes
  for (let ei = 0; ei < ctx.edges.length; ei++) {
    const e = ctx.edges[ei];
    const va = ctx.vertexMap.get(e.v0);
    const vb = ctx.vertexMap.get(e.v1);
    if (!va || !vb) continue;

    const minGX = Math.floor((Math.min(va.x, vb.x) - 6) / cellSize);
    const maxGX = Math.floor((Math.max(va.x, vb.x) + 6) / cellSize);
    const minGY = Math.floor((Math.min(va.y, vb.y) - 6) / cellSize);
    const maxGY = Math.floor((Math.max(va.y, vb.y) + 6) / cellSize);

    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gy = minGY; gy <= maxGY; gy++) {
        const key = `${gx},${gy}`;
        let list = grid.get(key);
        if (!list) {
          list = [];
          grid.set(key, list);
        }
        list.push(ei);
      }
    }
  }

  let adj = buildAdjacency(ctx.edges);
  let mergesDone = 0;
  const maxProximityMerges = 2;
  const mergedVerts = new Set<number>();
  const touchDist = 3.8;
  const touchDistSq = touchDist * touchDist;
  const snapEndpointDist = Math.min(4.5, params.segmentMin * 0.5);

  // Cache 5-hop neighborhoods for proximity merges (prevents sliver zip-up next to a fresh junction)
  const proxHopCache = new Map<number, Set<number>>();
  const getProxHops = (vid: number): Set<number> => {
    let s = proxHopCache.get(vid);
    if (!s) {
      s = getHopNeighborhood(vid, adj, 5);
      proxHopCache.set(vid, s);
    }
    return s;
  };

  // Pass 1: Vertex-to-Segment / Vertex-to-Vertex proximity merge
  for (const v of [...ctx.vertices]) {
    if (mergesDone >= maxProximityMerges) break;
    if (mergedVerts.has(v.id)) continue;

    const gx = Math.floor(v.x / cellSize);
    const gy = Math.floor(v.y / cellSize);
    const hops = getProxHops(v.id);

    let bestEdgeIdx = -1;
    let bestDistSq = touchDistSq;
    let bestProjX = 0;
    let bestProjY = 0;
    let bestT = 0;

    const checkedEdges = new Set<number>();
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const bucket = grid.get(`${gx + ox},${gy + oy}`);
        if (!bucket) continue;
        for (const ei of bucket) {
          if (checkedEdges.has(ei)) continue;
          checkedEdges.add(ei);
          const e = ctx.edges[ei];
          if (!e) continue;
          if (hops.has(e.v0) || hops.has(e.v1)) continue;
          if (mergedVerts.has(e.v0) || mergedVerts.has(e.v1)) continue;

          const va = ctx.vertexMap.get(e.v0);
          const vb = ctx.vertexMap.get(e.v1);
          if (!va || !vb) continue;

          const cp = closestPointOnSegment(v.x, v.y, va.x, va.y, vb.x, vb.y);
          if (cp.distSq < bestDistSq) {
            bestDistSq = cp.distSq;
            bestEdgeIdx = ei;
            bestProjX = cp.x;
            bestProjY = cp.y;
            bestT = cp.t;
          }
        }
      }
    }

    if (bestEdgeIdx >= 0) {
      const e = ctx.edges[bestEdgeIdx];
      const va = ctx.vertexMap.get(e.v0)!;
      const vb = ctx.vertexMap.get(e.v1)!;

      const distToA = dist(bestProjX, bestProjY, va.x, va.y);
      const distToB = dist(bestProjX, bestProjY, vb.x, vb.y);

      if (distToA < snapEndpointDist || distToB < snapEndpointDist) {
        // Merge v directly with closest endpoint (va or vb)
        const target = distToA <= distToB ? va : vb;
        const nV = adj.get(v.id);
        const nT = adj.get(target.id);
        let conflict = false;
        if (nV && nT) {
          for (const w of nV) {
            if (w === target.id || nT.has(w)) {
              conflict = true;
              break;
            }
          }
        }
        if (!conflict) {
          target.x = 0.5 * (target.x + v.x);
          target.y = 0.5 * (target.y + v.y);
          target.vx = 0.5 * (target.vx + v.vx);
          target.vy = 0.5 * (target.vy + v.vy);

          for (const ed of ctx.edges) {
            if (ed.v0 === v.id || ed.v1 === v.id) {
              rewireEdgeEndpoint(ed, v.id, target.id);
            }
          }
          removeVertexById(ctx, v.id);
          mergedVerts.add(target.id);
          mergedVerts.add(v.id);
          mergesDone++;
          continue;
        }
      }

      // Split edge e(va, vb) at vertex v!
      if (bestT > 0.05 && bestT < 0.95 && !adj.get(v.id)?.has(va.id) && !adj.get(v.id)?.has(vb.id)) {
        v.x = 0.5 * (v.x + bestProjX);
        v.y = 0.5 * (v.y + bestProjY);
        v.vx = 0.5 * (v.vx + va.vx * (1 - bestT) + vb.vx * bestT);
        v.vy = 0.5 * (v.vy + va.vy * (1 - bestT) + vb.vy * bestT);

        const oldV1 = e.v1;
        const oldRest = e.restLength;
        e.v1 = v.id;
        e.restLength = Math.max(params.segmentMin * 0.5, oldRest * bestT);

        const newEdge: Edge = {
          id: ctx.nextEdgeId++,
          v0: v.id,
          v1: oldV1,
          restLength: Math.max(params.segmentMin * 0.5, oldRest * (1 - bestT)),
          prevCell01: e.prevCell01,
          prevCell10: e.prevCell10,
        };
        ctx.edges.push(newEdge);

        mergedVerts.add(v.id);
        mergedVerts.add(va.id);
        mergedVerts.add(vb.id);
        mergesDone++;
      }
    }
  }

  // Convert grazing degree-4 bubble contacts into clean 3-way soap-film Y-junction septa BEFORE Pass 2
  resolveAcuteDegree4Junctions(ctx, params);

  // Pass 2: Resolve strict Segment-vs-Segment crossings (X-intersections) cleanly
  // after Pass 1 & acute-4 splits, rebuilding spatial grid so no crossing remains unsplit!
  const grid2 = new Map<string, number[]>();
  for (let ei = 0; ei < ctx.edges.length; ei++) {
    const e = ctx.edges[ei];
    const va = ctx.vertexMap.get(e.v0);
    const vb = ctx.vertexMap.get(e.v1);
    if (!va || !vb) continue;
    const minGX = Math.floor((Math.min(va.x, vb.x) - 2) / cellSize);
    const maxGX = Math.floor((Math.max(va.x, vb.x) + 2) / cellSize);
    const minGY = Math.floor((Math.min(va.y, vb.y) - 2) / cellSize);
    const maxGY = Math.floor((Math.max(va.y, vb.y) + 2) / cellSize);
    for (let gx = minGX; gx <= maxGX; gx++) {
      for (let gy = minGY; gy <= maxGY; gy++) {
        const key = `${gx},${gy}`;
        let list = grid2.get(key);
        if (!list) {
          list = [];
          grid2.set(key, list);
        }
        list.push(ei);
      }
    }
  }

  let crossSplits = 0;
  const maxCrossSplits = 12;
  const minSplitLen = 1.8;
  const numEdges = ctx.edges.length;
  const splitInPass = new Set<number>();
  adj = buildAdjacency(ctx.edges);

  for (let i = 0; i < numEdges && crossSplits < maxCrossSplits; i++) {
    if (splitInPass.has(i)) continue;
    const e1 = ctx.edges[i];
    if (!e1) continue;
    const va = ctx.vertexMap.get(e1.v0);
    const vb = ctx.vertexMap.get(e1.v1);
    if (!va || !vb) continue;
    const len1 = Math.hypot(vb.x - va.x, vb.y - va.y);
    if (len1 < minSplitLen) continue;

    const minGX = Math.floor((Math.min(va.x, vb.x) - 2) / cellSize);
    const maxGX = Math.floor((Math.max(va.x, vb.x) + 2) / cellSize);
    const minGY = Math.floor((Math.min(va.y, vb.y) - 2) / cellSize);
    const maxGY = Math.floor((Math.max(va.y, vb.y) + 2) / cellSize);
    const checked = new Set<number>();

    let crossed = false;
    for (let gx = minGX; gx <= maxGX && !crossed; gx++) {
      for (let gy = minGY; gy <= maxGY && !crossed; gy++) {
        const bucket = grid2.get(`${gx},${gy}`);
        if (!bucket) continue;
        for (const j of bucket) {
          if (j <= i || splitInPass.has(j) || checked.has(j)) continue;
          checked.add(j);
          const e2 = ctx.edges[j];
          if (!e2) continue;
          if (e1.v0 === e2.v0 || e1.v0 === e2.v1 || e1.v1 === e2.v0 || e1.v1 === e2.v1) {
            continue;
          }

          const vc = ctx.vertexMap.get(e2.v0);
          const vd = ctx.vertexMap.get(e2.v1);
          if (!vc || !vd) continue;
          const len2 = Math.hypot(vd.x - vc.x, vd.y - vc.y);
          if (len2 < minSplitLen) continue;

          const hit = segmentIntersection(va.x, va.y, vb.x, vb.y, vc.x, vc.y, vd.x, vd.y);
          if (!hit) continue;

          // Check if crossing is very close to an endpoint -> snap/reuse existing vertex when safe
          const d1A = len1 * hit.t;
          const d1B = len1 * (1 - hit.t);
          const d2C = len2 * hit.s;
          const d2D = len2 * (1 - hit.s);

          let jVert: Vertex | null = null;
          let reuse1: Vertex | null = null;
          let reuse2: Vertex | null = null;

          if (d1A < 2.2) reuse1 = va;
          else if (d1B < 2.2) reuse1 = vb;

          if (d2C < 2.2) reuse2 = vc;
          else if (d2D < 2.2) reuse2 = vd;

          if (reuse1 && !adj.get(reuse1.id)?.has(e2.v0) && !adj.get(reuse1.id)?.has(e2.v1)) {
            jVert = reuse1;
            const oldD = e2.v1;
            const rest2 = e2.restLength;
            e2.v1 = jVert.id;
            e2.restLength = Math.max(params.segmentMin * 0.5, rest2 * hit.s);
            ctx.edges.push({
              id: ctx.nextEdgeId++,
              v0: jVert.id,
              v1: oldD,
              restLength: Math.max(params.segmentMin * 0.5, rest2 * (1 - hit.s)),
              prevCell01: e2.prevCell01,
              prevCell10: e2.prevCell10,
            });
          } else if (reuse2 && !adj.get(reuse2.id)?.has(e1.v0) && !adj.get(reuse2.id)?.has(e1.v1)) {
            jVert = reuse2;
            const oldB = e1.v1;
            const rest1 = e1.restLength;
            e1.v1 = jVert.id;
            e1.restLength = Math.max(params.segmentMin * 0.5, rest1 * hit.t);
            ctx.edges.push({
              id: ctx.nextEdgeId++,
              v0: jVert.id,
              v1: oldB,
              restLength: Math.max(params.segmentMin * 0.5, rest1 * (1 - hit.t)),
              prevCell01: e1.prevCell01,
              prevCell10: e1.prevCell10,
            });
          } else {
            const jId = ctx.nextVertexId++;
            jVert = {
              id: jId,
              x: hit.x,
              y: hit.y,
              vx: 0.25 * (va.vx + vb.vx + vc.vx + vd.vx),
              vy: 0.25 * (va.vy + vb.vy + vc.vy + vd.vy),
              fx: 0,
              fy: 0,
              degree: 4,
            };
            ctx.vertices.push(jVert);
            ctx.vertexMap.set(jId, jVert);

            const oldB = e1.v1;
            const rest1 = e1.restLength;
            e1.v1 = jId;
            e1.restLength = Math.max(params.segmentMin * 0.5, rest1 * hit.t);
            ctx.edges.push({
              id: ctx.nextEdgeId++,
              v0: jId,
              v1: oldB,
              restLength: Math.max(params.segmentMin * 0.5, rest1 * (1 - hit.t)),
              prevCell01: e1.prevCell01,
              prevCell10: e1.prevCell10,
            });

            const oldD = e2.v1;
            const rest2 = e2.restLength;
            e2.v1 = jId;
            e2.restLength = Math.max(params.segmentMin * 0.5, rest2 * hit.s);
            ctx.edges.push({
              id: ctx.nextEdgeId++,
              v0: jId,
              v1: oldD,
              restLength: Math.max(params.segmentMin * 0.5, rest2 * (1 - hit.s)),
              prevCell01: e2.prevCell01,
              prevCell10: e2.prevCell10,
            });
          }

          splitInPass.add(i);
          splitInPass.add(j);
          crossSplits++;
          crossed = true;
          break;
        }
      }
    }
  }

  // Silence unused import warning if removeEdgeById isn't needed externally
  void removeEdgeById;
}
