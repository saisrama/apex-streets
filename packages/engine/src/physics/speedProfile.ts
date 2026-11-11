import type { ApexConfig, SpeedProfile } from "@apex/shared";
import { accel, cornerSpeedFromKappa, kph } from "./cornerSpeed";
import { lapTime } from "./lapTime";

/**
 * Quasi-steady-state forward/backward pass (SPEC Section 6.3).
 * kappa is sampled at uniform spacing ds. Closed loops run both passes around the loop
 * several times so the seam converges.
 */
export function speedProfile(kappa: number[], ds: number, closed: boolean, car: ApexConfig["car"]): SpeedProfile {
  const n = kappa.length;
  const vLim = kappa.map((k) => Math.min(cornerSpeedFromKappa(Math.abs(k), car), car.vCapMs));
  const v = vLim.slice();
  if (n === 0) return { ds, s: [], vMs: [], lapTimeS: 0, topSpeedKph: 0, minSpeedKph: 0, meanSpeedKph: 0 };

  const passes = closed ? 3 : 1;
  if (!closed) v[0] = Math.min(v[0], 0.1); // standing start for an open path
  for (let p = 0; p < passes; p++) {
    // forward (acceleration)
    for (let step = 1; step <= n; step++) {
      const i = closed ? step % n : step;
      if (!closed && i >= n) break;
      const prev = closed ? (i - 1 + n) % n : i - 1;
      const a = accel(v[prev], car);
      v[i] = Math.min(v[i], vLim[i], Math.sqrt(v[prev] * v[prev] + 2 * a * ds));
    }
    // backward (braking)
    for (let step = n - 2; step >= (closed ? -n : 0); step--) {
      const i = closed ? ((step % n) + n) % n : step;
      const next = closed ? (i + 1) % n : i + 1;
      if (!closed && next >= n) continue;
      v[i] = Math.min(v[i], Math.sqrt(v[next] * v[next] + 2 * car.aBrakeMs2 * ds));
    }
  }

  const s = v.map((_, i) => i * ds);
  const lt = lapTime(v, ds, closed);
  const top = Math.max(...v);
  const min = Math.min(...v.filter((x) => x > 0.5));
  const length = closed ? n * ds : (n - 1) * ds;
  return {
    ds,
    s,
    vMs: v,
    lapTimeS: lt,
    topSpeedKph: kph(top),
    minSpeedKph: kph(min),
    meanSpeedKph: lt > 0 ? kph(length / lt) : 0,
  };
}
