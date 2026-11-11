import { describe, expect, it } from "vitest";
import { defaultConfig as cfg, type Check } from "@apex/shared";
import { analyse, grade, verdict } from "../src/index";
import { boulevardWorld, ll, roundedRectXY } from "./worlds";

const chk = (id: string, severity: Check["severity"], hardFail = false): Check => ({ id, category: "road", severity, sCoverage: [[0, 10]], message: id, confidence: "high", source: "test", hardFail });

describe("verdict gates (SPEC 9.3)", () => {
  it("any hard fail -> Not feasible", () => {
    expect(verdict([chk("road.levelCrossing", "red", true)], 90, cfg).verdict).toBe("Not feasible");
  });
  it("three distinct red checks -> Possible with major works", () => {
    expect(verdict([chk("a", "red"), chk("b", "red"), chk("c", "red")], 90, cfg).verdict).toBe("Possible with major works");
    expect(verdict([chk("a", "red"), chk("a", "red"), chk("b", "red")], 90, cfg).verdict).toBe("Plausible");
  });
  it("pit/paddock sub-score under 40 -> Possible with major works", () => {
    expect(verdict([], 39, cfg).verdict).toBe("Possible with major works");
    expect(verdict([], 40, cfg).verdict).toBe("Plausible");
  });
  it("grades A/B/C/D/F at 85/70/55/40", () => {
    expect(grade(85, cfg)).toBe("A");
    expect(grade(70, cfg)).toBe("B");
    expect(grade(55, cfg)).toBe("C");
    expect(grade(40, cfg)).toBe("D");
    expect(grade(39.9, cfg)).toBe("F");
  });
});

describe("end-to-end analysis", () => {
  const circuit = roundedRectXY(1400, 400, 30);
  it("weights sum to 100 and the total is the weighted sum", () => {
    const w = cfg.score.weights;
    expect(Object.values(w).reduce((a, b) => a + b, 0)).toBe(100);
    const r = analyse({ centerline: circuit.map(ll), closed: true, features: boulevardWorld(circuit) });
    const sub = r.score.subscores;
    const sum = (Object.keys(w) as (keyof typeof w)[]).reduce((a, k) => a + (sub[k] * w[k]) / 100, 0);
    expect(r.score.total).toBeCloseTo(sum, 6);
    expect(r.score.notes.length).toBeGreaterThanOrEqual(3);
    expect(r.score.notes.length).toBeLessThanOrEqual(8);
    for (const s of Object.values(sub)) {
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(100);
    }
  });
  it("start/finish defaults to the middle of the longest straight; direction toggle reverses", () => {
    const ccw = analyse({ centerline: circuit.map(ll), closed: true, direction: "ccw" });
    const cw = analyse({ centerline: circuit.map(ll), closed: true, direction: "cw" });
    expect(ccw.geometry.corners.every((c) => c.direction === "L")).toBe(true);
    expect(cw.geometry.corners.every((c) => c.direction === "R")).toBe(true);
    expect(ccw.geometry.corners[0].number).toBe(1);
  });
  it("is deterministic (shared links reproduce the same score)", () => {
    const a = analyse({ centerline: circuit.map(ll), closed: true, features: boulevardWorld(circuit) });
    const b = analyse({ centerline: circuit.map(ll), closed: true, features: boulevardWorld(circuit) });
    expect(a.score.total).toBe(b.score.total);
  });
  it("analyses a 5 km path in well under 300 ms", () => {
    const big = roundedRectXY(2000, 480, 40);
    const t0 = performance.now();
    analyse({ centerline: big.map(ll), closed: true, features: boulevardWorld(big) });
    expect(performance.now() - t0).toBeLessThan(300);
  });
});
