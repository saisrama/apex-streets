import type { ApexConfig, Crest, ElevationStats } from "@apex/shared";
import { movingAverage } from "../geo/smooth";

export const NO_ELEVATION: ElevationStats = { available: false, minM: 0, maxM: 0, totalClimbM: 0, maxGradientPct: 0, crests: [] };

/**
 * Elevation stats from z sampled at uniform ds (SPEC 4.5, 5.4). Smooths with a 30 m window first:
 * gradient is never computed on raw samples.
 */
export function elevationStats(zRaw: number[], ds: number, closed: boolean, cfg: ApexConfig): { stats: ElevationStats; z: number[]; gradientPct: number[] } {
  const e = cfg.elevation;
  const n = zRaw.length;
  if (n < 3) return { stats: NO_ELEVATION, z: zRaw, gradientPct: zRaw.map(() => 0) };
  const z = movingAverage(zRaw, Math.max(1, Math.round(e.smoothWindowM / ds)), closed);
  const at = (i: number) => z[closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i))];
  const h = Math.max(1, Math.round(5 / ds)); // gradient over +/- 5 m -> 10 m baseline
  const gradientPct = z.map((_, i) => ((at(i + h) - at(i - h)) / (2 * h * ds)) * 100);

  let climb = 0;
  for (let i = 1; i < n; i++) climb += Math.max(0, z[i] - z[i - 1]);
  if (closed) climb += Math.max(0, z[0] - z[n - 1]);

  // second derivative over a 20 m baseline, then crests
  const h2 = Math.max(1, Math.round(10 / ds));
  const zpp = z.map((_, i) => (at(i + h2) - 2 * at(i) + at(i - h2)) / (h2 * ds) ** 2);
  const crests: Crest[] = [];
  const look = Math.max(1, Math.round(50 / ds));
  for (let i = 0; i < n; i++) {
    if (!closed && (i < h2 || i >= n - h2)) continue;
    if (!(at(i) >= at(i - 1) && at(i) > at(i + 1))) continue;
    if (-zpp[i] < e.crestMinCurvature) continue;
    // preceding gradient: mean over the 50 m before the crest
    const pre = ((at(i) - at(i - look)) / (look * ds)) * 100;
    if (pre < e.crestMinPrecedingGradientPct) continue;
    const radiusM = 1 / Math.max(1e-9, -zpp[i]);
    crests.push({ s: i * ds, elevationM: z[i], radiusM, blind: radiusM < e.blindCrestMaxRadiusM });
  }

  const stats: ElevationStats = {
    available: true,
    minM: Math.min(...z),
    maxM: Math.max(...z),
    totalClimbM: climb,
    maxGradientPct: Math.max(...gradientPct.map(Math.abs)),
    crests,
  };
  return { stats, z, gradientPct };
}
