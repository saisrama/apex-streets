import type { LngLat, XY } from "@apex/shared";

/** Mean earth radius in metres (same as turf). */
export const EARTH_RADIUS_M = 6371008.8;
const DEG = Math.PI / 180;

/** Equirectangular projection around an origin. Accurate to ~0.1% for spans under 10 km. */
export interface Projection {
  origin: LngLat;
  toXY(p: LngLat): XY;
  toLngLat(p: XY): LngLat;
}

export function makeProjection(origin: LngLat): Projection {
  const [lon0, lat0] = origin;
  const kx = EARTH_RADIUS_M * Math.cos(lat0 * DEG) * DEG;
  const ky = EARTH_RADIUS_M * DEG;
  return {
    origin,
    toXY: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLngLat: ([x, y]) => [lon0 + x / kx, lat0 + y / ky],
  };
}

export function centroid(points: LngLat[]): LngLat {
  let sx = 0;
  let sy = 0;
  for (const [x, y] of points) {
    sx += x;
    sy += y;
  }
  return [sx / points.length, sy / points.length];
}

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = (b[0] - a[0]) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function dist(a: XY, b: XY): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
