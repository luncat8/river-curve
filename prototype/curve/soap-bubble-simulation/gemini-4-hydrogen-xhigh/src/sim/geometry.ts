export interface Pt {
  x: number;
  y: number;
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { x: number; y: number; t: number; distSq: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = 0;
  if (lenSq > 1e-10) {
    t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return { x: cx, y: cy, t, distSq: ex * ex + ey * ey };
}

/** Proper open/closed segment intersection check; returns null if parallel or non-intersecting */
export function segmentIntersection(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): { x: number; y: number; t: number; s: number } | null {
  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;

  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-8) return null;

  const qpx = cx - ax;
  const qpy = cy - ay;
  const t = (qpx * sY - qpy * sX) / denom;
  const s = (qpx * rY - qpy * rX) / denom;

  if (t >= 0.001 && t <= 0.999 && s >= 0.001 && s <= 0.999) {
    return {
      x: ax + t * rX,
      y: ay + t * rY,
      t,
      s,
    };
  }
  return null;
}

export function pointInPolygon(px: number, py: number, poly: Pt[]): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + (yj === yi ? 1e-12 : 0)) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function computePolygonAreaAndBounds(poly: Pt[]): {
  signedArea: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  centroidX: number;
  centroidY: number;
} {
  const n = poly.length;
  if (n === 0) {
    return { signedArea: 0, minX: 0, minY: 0, maxX: 0, maxY: 0, centroidX: 0, centroidY: 0 };
  }
  let minX = poly[0].x;
  let minY = poly[0].y;
  let maxX = poly[0].x;
  let maxY = poly[0].y;
  let areaSum = 0;
  let cxSum = 0;
  let cySum = 0;

  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
    const cross = a.x * b.y - b.x * a.y;
    areaSum += cross;
    cxSum += (a.x + b.x) * cross;
    cySum += (a.y + b.y) * cross;
  }

  const signedArea = 0.5 * areaSum;
  let centroidX = 0;
  let centroidY = 0;
  if (Math.abs(signedArea) > 1e-5) {
    const inv = 1 / (6 * signedArea);
    centroidX = cxSum * inv;
    centroidY = cySum * inv;
  } else {
    for (let i = 0; i < n; i++) {
      centroidX += poly[i].x;
      centroidY += poly[i].y;
    }
    centroidX /= n;
    centroidY /= n;
  }

  return { signedArea, minX, minY, maxX, maxY, centroidX, centroidY };
}

/**
 * Finds a point strictly inside any simple/weakly-simple polygon (even C-shaped pipes)
 * using horizontal scanline intersections at a robust y-level.
 */
export function findInteriorPoint(poly: Pt[], centroidX: number, centroidY: number, minY: number, maxY: number): Pt {
  if (poly.length >= 3 && pointInPolygon(centroidX, centroidY, poly)) {
    return { x: centroidX, y: centroidY };
  }

  // Try scanlines at several fractions of height
  const fractions = [0.5, 0.37, 0.63, 0.25, 0.75, 0.15, 0.85];
  const crossings: number[] = [];

  for (const f of fractions) {
    const scanY = minY + (maxY - minY) * f;
    crossings.length = 0;
    const n = poly.length;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const a = poly[j];
      const b = poly[i];
      if ((a.y <= scanY && b.y > scanY) || (b.y <= scanY && a.y > scanY)) {
        const x = a.x + ((scanY - a.y) * (b.x - a.x)) / (b.y - a.y);
        crossings.push(x);
      }
    }
    if (crossings.length >= 2) {
      crossings.sort((u, v) => u - v);
      // Pick the widest interior span
      let bestMidX = 0;
      let bestSpan = -1;
      for (let k = 0; k + 1 < crossings.length; k += 2) {
        const span = crossings[k + 1] - crossings[k];
        if (span > bestSpan) {
          bestSpan = span;
          bestMidX = 0.5 * (crossings[k] + crossings[k + 1]);
        }
      }
      if (bestSpan > 1e-4) {
        return { x: bestMidX, y: scanY };
      }
    }
  }

  return { x: centroidX, y: centroidY };
}
