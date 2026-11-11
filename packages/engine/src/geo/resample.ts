import type { XY } from "@apex/shared";
import { dist } from "./project";

export function polylineLength(points: XY[], closed: boolean): number {
  let L = 0;
  for (let i = 1; i < points.length; i++) L += dist(points[i - 1], points[i]);
  if (closed && points.length > 1) L += dist(points[points.length - 1], points[0]);
  return L;
}

/** Remove consecutive duplicates (and the closing duplicate for loops). */
export function dedupe(points: XY[], closed: boolean, eps = 1e-6): XY[] {
  const out: XY[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || dist(last, p) > eps) out.push(p);
  }
  if (closed && out.length > 2 && dist(out[0], out[out.length - 1]) <= eps) out.pop();
  return out;
}

/**
 * Resample at uniform arc length. For a closed loop the step is adjusted so n * ds == length
 * exactly (no seam); for an open path the last point is the end.
 */
export function resample(points: XY[], targetDs: number, closed: boolean): { pts: XY[]; ds: number; length: number } {
  const p = dedupe(points, closed);
  const length = polylineLength(p, closed);
  if (p.length < 2 || length === 0) return { pts: p.slice(), ds: targetDs, length };
  const n = Math.max(closed ? 3 : 1, Math.round(length / targetDs));
  const ds = length / n;
  const count = closed ? n : n + 1;
  const segs: [XY, XY, number][] = [];
  for (let i = 1; i < p.length; i++) segs.push([p[i - 1], p[i], dist(p[i - 1], p[i])]);
  if (closed) segs.push([p[p.length - 1], p[0], dist(p[p.length - 1], p[0])]);
  const out: XY[] = [];
  let segIdx = 0;
  let segStart = 0;
  for (let k = 0; k < count; k++) {
    const s = Math.min(k * ds, length);
    while (segIdx < segs.length - 1 && segStart + segs[segIdx][2] < s) {
      segStart += segs[segIdx][2];
      segIdx++;
    }
    const [a, b, l] = segs[segIdx];
    const t = l > 0 ? Math.min(1, Math.max(0, (s - segStart) / l)) : 0;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return { pts: out, ds, length };
}

/** Cumulative arc length per vertex. */
export function cumulative(points: XY[]): number[] {
  const s = [0];
  for (let i = 1; i < points.length; i++) s.push(s[i - 1] + dist(points[i - 1], points[i]));
  return s;
}

/** Interpolate a series sampled at uniform step `step` at arc length s (wrapping when closed). */
export function interpAt(values: number[], step: number, s: number, closed: boolean): number {
  const n = values.length;
  if (n === 0) return NaN;
  let f = s / step;
  if (closed) f = ((f % n) + n) % n;
  else f = Math.max(0, Math.min(n - 1, f));
  const i0 = Math.floor(f);
  const i1 = closed ? (i0 + 1) % n : Math.min(n - 1, i0 + 1);
  const t = f - i0;
  return values[i0] * (1 - t) + values[i1] * t;
}
