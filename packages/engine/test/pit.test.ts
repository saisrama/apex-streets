import { describe, expect, it } from "vitest";
import { defaultConfig as cfg, withConfig } from "@apex/shared";
import { entryDecelDistance, exitAccelDistance, gridRequirement, ms, pitLaneTime, pitTimeLoss } from "../src/index";

const within = (actual: number, expected: number, relTol: number) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(relTol);

describe("pit lane golden numbers (SPEC 8.3-8.5, 13.1)", () => {
  it("garage frontage 11 x 15 = 165 m (154 at 14, 176 at 16)", () => {
    expect(cfg.pit.garageFrontageM).toBe(165);
    expect(cfg.pit.teams * cfg.pit.boxSpacingMinM).toBe(154);
    expect(cfg.pit.teams * cfg.pit.boxSpacingComfortM).toBe(176);
  });
  it("lateral corridor needed about 28 m and lane length min 245 m", () => {
    expect(cfg.pit.lateralCorridorNeededM).toBe(28);
    expect(cfg.pit.laneLengthMinM).toBe(245);
  });
  it("derived constants follow config overrides", () => {
    const c = withConfig({ pit: { teams: 10 } });
    expect(c.pit.laneLengthMinM).toBe(c.pit.garageFrontageM + 80);
  });
  it("400 m at 60 km/h = 24.0 s, at 80 km/h = 18.0 s, saving 6.0 s", () => {
    within(pitLaneTime(400, 60), 24.0, 0.002);
    within(pitLaneTime(400, 80), 18.0, 0.002);
    within(pitLaneTime(400, 60) - pitLaneTime(400, 80), 6.0, 0.005);
  });
  it("racing the same 400 m at 180 km/h takes 8.0 s, so lane-only loss at 80 km/h is 10.0 s", () => {
    const loss = pitTimeLoss({ totalLengthM: 400, vLocalMs: ms(180), limitKph: 80, stationaryS: 2.5, aBrake: 40, aExit: 12 });
    within(loss.laneOnlyLossS, 10.0, 0.002);
    expect(loss.totalS).toBeGreaterThan(12.5);
  });
  it("entry decel 300 -> 80 km/h: 80.6 m x 1.5 = about 121 m", () => {
    within(entryDecelDistance(ms(300), 80, cfg.car.aBrakeMs2, cfg.pit.entryDecelSafetyFactor), 120.9, 0.005);
  });
  it("exit accel 80 -> 150 km/h at 12 m/s^2 = 51.8 m", () => {
    within(exitAccelDistance(80, 150, cfg.pit.exitAccelMs2), 51.8, 0.01);
  });
  it("grid 22 x 8 = 176 m, + 250 m to T1 = 426 m", () => {
    const g = gridRequirement(cfg);
    expect(g.gridLengthM).toBe(176);
    expect(g.requiredM).toBe(426);
  });
});
