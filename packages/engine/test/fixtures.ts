import type { LngLat, XY } from "@apex/shared";
import { makeProjection } from "../src/geo/project";

export const ORIGIN: LngLat = [77.5946, 12.9716]; // Bengaluru, arbitrary
export const proj = makeProjection(ORIGIN);

/** Circle of radius r traced with `count` points, anticlockwise. */
export function circleXY(r = 100, count = 1000): XY[] {
  return Array.from({ length: count }, (_, i) => {
    const a = (2 * Math.PI * i) / count;
    return [r * Math.cos(a), r * Math.sin(a)] as XY;
  });
}

/** Stadium: two straights of length L joined by semicircles of radius r, anticlockwise, 1 m spacing. */
export function stadiumXY(L = 400, r = 100, step = 1): XY[] {
  const pts: XY[] = [];
  // bottom straight, left to right at y = -r
  for (let x = -L / 2; x < L / 2; x += step) pts.push([x, -r]);
  // right semicircle centred (L/2, 0), from -90 to +90 deg
  const arcN = Math.round((Math.PI * r) / step);
  for (let i = 0; i < arcN; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / arcN;
    pts.push([L / 2 + r * Math.cos(a), r * Math.sin(a)]);
  }
  // top straight, right to left
  for (let x = L / 2; x > -L / 2; x -= step) pts.push([x, r]);
  // left semicircle centred (-L/2, 0), from 90 to 270 deg
  for (let i = 0; i < arcN; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / arcN;
    pts.push([-L / 2 + r * Math.cos(a), r * Math.sin(a)]);
  }
  return pts;
}

export const toLngLat = (xy: XY[]): LngLat[] => xy.map((p) => proj.toLngLat(p));

/** Deterministic PRNG for fuzz tests. */
export function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Gaussian noise via Box-Muller. */
export function gauss(rand: () => number): number {
  const u = Math.max(1e-12, rand());
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
