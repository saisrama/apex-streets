import type { ApexConfig, LngLat, XY } from "@apex/shared";
import { curvature, headings, signedArea } from "../geo/curvature";
import { centroid, makeProjection, type Projection } from "../geo/project";
import { resample } from "../geo/resample";
import { gaussianSmooth, smoothXY } from "../geo/smooth";

/** Everything downstream modules need about the analysed path, in local metres. */
export interface Track {
  n: number;
  ds: number;
  closed: boolean;
  lengthM: number;
  /** resampled positions on the routed centerline (unsmoothed) */
  raw: XY[];
  /** Gaussian-smoothed positions (for heading/curvature) */
  smooth: XY[];
  heading: number[];
  kappa: number[];
  /** curvature with extra smoothing, used only for the straight test */
  kappaStraight: number[];
  proj: Projection;
}

export function buildTrack(
  centerline: LngLat[],
  closed: boolean,
  cfg: ApexConfig,
  opts: { ds?: number; proj?: Projection } = {},
): Track {
  const proj = opts.proj ?? makeProjection(centroid(centerline));
  const xy = centerline.map((p) => proj.toXY(p));
  return buildTrackXY(xy, closed, cfg, proj, opts.ds);
}

export function buildTrackXY(xy: XY[], closed: boolean, cfg: ApexConfig, proj: Projection, dsTarget?: number): Track {
  const g = cfg.geometry;
  const { pts, ds, length } = resample(xy, dsTarget ?? g.resampleDsM, closed);
  const smooth = smoothXY(pts, g.smoothSigmaM / ds, closed);
  const kappa = curvature(smooth, ds, closed, g.curvatureSmoothSigmaM / ds);
  const heading = headings(smooth, closed);
  const kappaStraight = gaussianSmooth(kappa, Math.sqrt(Math.max(0, g.straightSmoothSigmaM ** 2 - g.curvatureSmoothSigmaM ** 2)) / ds, closed);
  return { n: pts.length, ds, closed, lengthM: length, raw: pts, smooth, heading, kappa, kappaStraight, proj };
}

/** Rotate a closed track so that sample index `shift` becomes index 0. */
export function rotateTrack(t: Track, shift: number): Track {
  if (!t.closed || shift === 0) return t;
  const n = t.n;
  const k = ((shift % n) + n) % n;
  const rot = <T>(a: T[]) => a.slice(k).concat(a.slice(0, k));
  const heading = rot(t.heading);
  // re-unwrap heading after rotation
  for (let i = 1; i < heading.length; i++) {
    let d = heading[i] - heading[i - 1];
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    heading[i] = heading[i - 1] + d;
  }
  return { ...t, raw: rot(t.raw), smooth: rot(t.smooth), kappa: rot(t.kappa), kappaStraight: rot(t.kappaStraight), heading };
}

/** "cw" or "ccw" orientation of a closed loop. */
export function orientation(xy: XY[]): "cw" | "ccw" {
  return signedArea(xy) >= 0 ? "ccw" : "cw";
}

export const sOf = (t: Track, i: number) => i * t.ds;
export const indexOf = (t: Track, s: number) => {
  const i = Math.round(s / t.ds);
  return t.closed ? ((i % t.n) + t.n) % t.n : Math.max(0, Math.min(t.n - 1, i));
};
export const wrapIndex = (t: Track, i: number) => (t.closed ? ((i % t.n) + t.n) % t.n : Math.max(0, Math.min(t.n - 1, i)));

/** Unit tangent and left normal at index i (from smoothed heading). */
export function frame(t: Track, i: number): { tan: XY; left: XY } {
  const th = t.heading[wrapIndex(t, i)];
  const tan: XY = [Math.cos(th), Math.sin(th)];
  return { tan, left: [-tan[1], tan[0]] };
}

/** Offset polyline over [s0, s1] at signed lateral offset (positive = left). */
export function offsetPolyline(t: Track, s0: number, s1: number, offsetStart: number, offsetEnd = offsetStart, stepM = 10): LngLat[] {
  const out: LngLat[] = [];
  const len = Math.max(0, s1 - s0);
  const steps = Math.max(1, Math.ceil(len / stepM));
  for (let k = 0; k <= steps; k++) {
    const s = s0 + (len * k) / steps;
    const f = steps === 0 ? 0 : k / steps;
    const off = offsetStart + (offsetEnd - offsetStart) * smoothstep(f);
    const i = indexOf(t, s);
    const { left } = frame(t, i);
    const p = t.raw[i];
    out.push(t.proj.toLngLat([p[0] + left[0] * off, p[1] + left[1] * off]));
  }
  return out;
}

function smoothstep(x: number): number {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
}

/** Forward distance from s0 to s1 along the loop. */
export function forwardDist(t: Track, s0: number, s1: number): number {
  if (!t.closed) return s1 - s0;
  const L = t.n * t.ds;
  return (((s1 - s0) % L) + L) % L;
}
