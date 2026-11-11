import type { XY } from "@apex/shared";
import { gaussianSmooth } from "./smooth";

export function wrapPi(a: number): number {
  let d = a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

export function unwrap(angles: number[]): number[] {
  const out = angles.slice();
  for (let i = 1; i < out.length; i++) out[i] = out[i - 1] + wrapPi(out[i] - out[i - 1]);
  return out;
}

/** Heading theta_i = atan2(dy, dx) at each sample (central differences), unwrapped. */
export function headings(pts: XY[], closed: boolean): number[] {
  const n = pts.length;
  const raw: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
    const b = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
    raw.push(Math.atan2(b[1] - a[1], b[0] - a[0]));
  }
  return unwrap(raw);
}

/** Signed curvature kappa = d(theta)/ds in 1/m. Positive = left turn (anticlockwise). */
export function curvature(pts: XY[], ds: number, closed: boolean, smoothSigmaSamples = 0): number[] {
  const n = pts.length;
  const th = headings(pts, closed);
  const k: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    if (closed) {
      const d = wrapPi(th[(i + 1) % n] - th[(i - 1 + n) % n]);
      k[i] = d / (2 * ds);
    } else {
      const prev = Math.max(0, i - 1);
      const next = Math.min(n - 1, i + 1);
      const span = (next - prev) * ds;
      k[i] = span > 0 ? (th[next] - th[prev]) / span : 0;
    }
  }
  return smoothSigmaSamples > 0 ? gaussianSmooth(k, smoothSigmaSamples, closed) : k;
}

/** Signed area (shoelace). Positive = anticlockwise. */
export function signedArea(pts: XY[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
