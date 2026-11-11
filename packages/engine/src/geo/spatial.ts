import RBush from "rbush";
import type { XY } from "@apex/shared";

export interface SegItem<T> {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  a: XY;
  b: XY;
  data: T;
}

/** R-tree of line segments with typed payloads. */
export class SegmentIndex<T> {
  private tree = new RBush<SegItem<T>>();
  private items: SegItem<T>[] = [];

  addPolyline(points: XY[], data: T, closed = false): void {
    const n = points.length;
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const a = points[i];
      const b = points[(i + 1) % n];
      this.items.push({
        minX: Math.min(a[0], b[0]),
        minY: Math.min(a[1], b[1]),
        maxX: Math.max(a[0], b[0]),
        maxY: Math.max(a[1], b[1]),
        a,
        b,
        data,
      });
    }
  }

  /** Approximate a point obstacle (e.g. a tree) as a small square. */
  addPoint(p: XY, radius: number, data: T): void {
    const r = radius;
    this.addPolyline(
      [
        [p[0] - r, p[1] - r],
        [p[0] + r, p[1] - r],
        [p[0] + r, p[1] + r],
        [p[0] - r, p[1] + r],
      ],
      data,
      true,
    );
  }

  build(): this {
    this.tree.load(this.items);
    this.items = [];
    return this;
  }

  search(minX: number, minY: number, maxX: number, maxY: number): SegItem<T>[] {
    return this.tree.search({ minX, minY, maxX, maxY });
  }

  /** First hit along a ray from origin in unit direction dir, up to maxDist. */
  raycast(origin: XY, dir: XY, maxDist: number, filter?: (d: T) => boolean): { dist: number; data: T } | null {
    const end: XY = [origin[0] + dir[0] * maxDist, origin[1] + dir[1] * maxDist];
    const cands = this.search(
      Math.min(origin[0], end[0]),
      Math.min(origin[1], end[1]),
      Math.max(origin[0], end[0]),
      Math.max(origin[1], end[1]),
    );
    let best: { dist: number; data: T } | null = null;
    for (const c of cands) {
      if (filter && !filter(c.data)) continue;
      const t = raySegment(origin, dir, c.a, c.b);
      if (t !== null && t <= maxDist && (!best || t < best.dist)) best = { dist: t, data: c.data };
    }
    return best;
  }

  /** Nearest segment within maxDist of p. */
  nearest(p: XY, maxDist: number, filter?: (d: T) => boolean): { dist: number; data: T; t: number; a: XY; b: XY } | null {
    const cands = this.search(p[0] - maxDist, p[1] - maxDist, p[0] + maxDist, p[1] + maxDist);
    let best: { dist: number; data: T; t: number; a: XY; b: XY } | null = null;
    for (const c of cands) {
      if (filter && !filter(c.data)) continue;
      const { d, t } = pointSegment(p, c.a, c.b);
      if (d <= maxDist && (!best || d < best.dist)) best = { dist: d, data: c.data, t, a: c.a, b: c.b };
    }
    return best;
  }
}

/** Distance from point p to segment ab, and the projection parameter t in [0,1]. */
export function pointSegment(p: XY, a: XY, b: XY): { d: number; t: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = a[0] + t * dx;
  const y = a[1] + t * dy;
  return { d: Math.hypot(p[0] - x, p[1] - y), t };
}

/** Ray (origin + t*dir, t>=0) vs segment ab. Returns t or null. dir must be unit. */
export function raySegment(o: XY, dir: XY, a: XY, b: XY): number | null {
  const ex = b[0] - a[0];
  const ey = b[1] - a[1];
  const denom = dir[0] * ey - dir[1] * ex;
  if (Math.abs(denom) < 1e-12) return null;
  const ax = a[0] - o[0];
  const ay = a[1] - o[1];
  const t = (ax * ey - ay * ex) / denom;
  const u = (ax * dir[1] - ay * dir[0]) / denom;
  if (t < 0 || u < 0 || u > 1) return null;
  return t;
}

/** Proper segment intersection (p1p2 vs p3p4). Returns parameters or null. */
export function segmentIntersect(p1: XY, p2: XY, p3: XY, p4: XY): { t: number; u: number } | null {
  const d1x = p2[0] - p1[0];
  const d1y = p2[1] - p1[1];
  const d2x = p4[0] - p3[0];
  const d2y = p4[1] - p3[1];
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < 1e-12) return null;
  const ax = p3[0] - p1[0];
  const ay = p3[1] - p1[1];
  const t = (ax * d2y - ay * d2x) / denom;
  const u = (ax * d1y - ay * d1x) / denom;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u };
}

export function polygonArea(ring: XY[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(a) / 2;
}

export function polygonCentroid(ring: XY[]): XY {
  let cx = 0;
  let cy = 0;
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i];
    const q = ring[(i + 1) % ring.length];
    const f = p[0] * q[1] - q[0] * p[1];
    cx += (p[0] + q[0]) * f;
    cy += (p[1] + q[1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = ring.length || 1;
    return [ring.reduce((s, p) => s + p[0], 0) / n, ring.reduce((s, p) => s + p[1], 0) / n];
  }
  return [cx / (3 * a), cy / (3 * a)];
}

export function pointInPolygon(p: XY, ring: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Minimum distance between a point and a polygon boundary (0 if inside). */
export function pointPolygonDist(p: XY, ring: XY[]): number {
  if (pointInPolygon(p, ring)) return 0;
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    best = Math.min(best, pointSegment(p, ring[i], ring[(i + 1) % ring.length]).d);
  }
  return best;
}

/** Convex hull (monotone chain). */
export function convexHull(points: XY[]): XY[] {
  const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length < 3) return pts;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: XY[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: XY[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}
