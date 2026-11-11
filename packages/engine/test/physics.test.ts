import { describe, expect, it } from "vitest";
import { defaultConfig as cfg } from "@apex/shared";
import { aeroK, brakingDistance, brakingTime, cornerSpeed, flatOutRadius, kph, ms } from "../src/physics/cornerSpeed";
import { speedProfile } from "../src/physics/speedProfile";
import { buildTrackXY } from "../src/track/track";
import { proj, stadiumXY } from "./fixtures";

const within = (actual: number, expected: number, relTol: number) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(relTol);

describe("corner speed with aero (SPEC 6.1)", () => {
  it("k = 0.0048 and flat-out radius 208 m", () => {
    within(aeroK(cfg.car), 0.0048, 1e-9);
    within(flatOutRadius(cfg.car), 208.3, 0.002);
  });
  it.each([
    [20, 18.6, 67.1],
    [50, 32.1, 115.7],
    [100, 54.9, 197.8],
    [150, 91.7, 330],
  ])("r = %d m -> %d m/s", (r, vMs, vKph) => {
    const v = cornerSpeed(r, cfg.car);
    within(v, vMs, 0.005);
    within(kph(v), vKph, 0.005);
  });
  it("250 m is flat out (capped)", () => {
    expect(cornerSpeed(250, cfg.car)).toBe(cfg.car.vCapMs);
  });
});

describe("braking (SPEC 6.2)", () => {
  it("300 -> 80 km/h at 40 m/s^2 = 80.6 m in 1.53 s", () => {
    within(brakingDistance(ms(300), ms(80), 40), 80.6, 0.005);
    within(brakingTime(ms(300), ms(80), 40), 1.53, 0.005);
  });
  it("250 -> 80 km/h = 54.1 m", () => {
    within(brakingDistance(ms(250), ms(80), 40), 54.1, 0.005);
  });
});

/** Exact signed curvature of the SPEC 5.3 stadium sampled every ds metres (straight first). */
function stadiumKappa(ds = 1): number[] {
  const L = 400;
  const arc = Math.PI * 100;
  const total = 2 * L + 2 * arc;
  const n = Math.round(total / ds);
  return Array.from({ length: n }, (_, i) => {
    const s = (i * total) / n;
    const m = s % (L + arc);
    return m >= L ? 0.01 : 0;
  });
}

describe("stadium speed profile golden test (SPEC 6.4)", () => {
  // Golden numbers are for the exact stadium curvature at ds = 1 m.
  const sp = speedProfile(stadiumKappa(1), 1, true, cfg.car);
  it("min speed = corner speed at r = 100 m (197.8 km/h)", () => within(sp.minSpeedKph, 197.8, 0.005));
  it("top speed about 322 km/h", () => within(sp.topSpeedKph, 322, 0.02));
  it("lap time about 22.0 s (2%)", () => within(sp.lapTimeS, 22.0, 0.02));

  it("full pipeline (resample + smoothing) stays close: lap within 5%", () => {
    // Gaussian smoothing spreads curvature at the arc ends, so the pipeline is slightly faster.
    const t = buildTrackXY(stadiumXY(400, 100, 1), true, cfg, proj, 1);
    const p = speedProfile(t.kappa, t.ds, true, cfg.car);
    within(p.lapTimeS, 22.0, 0.05);
    within(p.minSpeedKph, 197.8, 0.01);
  });
});
