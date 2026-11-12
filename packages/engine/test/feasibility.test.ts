import { describe, expect, it } from "vitest";
import { defaultConfig as cfg, type AnalyseInput } from "@apex/shared";
import { analyse, classifySurface, parseWidth, widthFromTags, widthSeverity } from "../src/index";
import { boulevardWorld, ll, roundedRectXY, withCarPark, withLevelCrossing, withTightBuildings } from "./worlds";

describe("width fallback table (SPEC 7.1)", () => {
  it("parses width tags", () => {
    expect(parseWidth("12")).toBe(12);
    expect(parseWidth("12 m")).toBe(12);
    expect(parseWidth("7,5")).toBe(7.5);
    expect(parseWidth("40'")).toBeCloseTo(12.19, 2);
    expect(parseWidth("wide")).toBeNull();
  });
  it("uses width tag, then lanes x 3.5, then highway default with low confidence", () => {
    expect(widthFromTags({ highway: "residential", width: "9" }, cfg)).toMatchObject({ m: 9, confidence: "high" });
    expect(widthFromTags({ highway: "residential", lanes: "4" }, cfg)).toMatchObject({ m: 14, confidence: "medium" });
    const table: [string, number][] = [
      ["motorway", 14],
      ["trunk", 14],
      ["primary", 10.5],
      ["secondary", 8.75],
      ["tertiary", 7],
      ["residential", 6],
      ["service", 4],
      ["raceway", 12],
    ];
    for (const [hw, m] of table) expect(widthFromTags({ highway: hw }, cfg)).toMatchObject({ m, confidence: "low" });
  });
  it("12 m+ green, 10-12 amber, under 10 red", () => {
    expect(widthSeverity(12, cfg)).toBe("green");
    expect(widthSeverity(11, cfg)).toBe("amber");
    expect(widthSeverity(9.9, cfg)).toBe("red");
  });
});

describe("surface classification (SPEC 7.1)", () => {
  it("asphalt/concrete green, setts red, unknown amber low-confidence, poor smoothness amber", () => {
    expect(classifySurface({ surface: "asphalt" }).severity).toBe("green");
    expect(classifySurface({ surface: "concrete" }).severity).toBe("green");
    for (const s of ["paving_stones", "cobblestone", "sett"]) expect(classifySurface({ surface: s }).severity).toBe("red");
    expect(classifySurface({})).toMatchObject({ severity: "amber", confidence: "low" });
    expect(classifySurface({ surface: "asphalt", smoothness: "intermediate" }).severity).toBe("amber");
    expect(classifySurface({ surface: "sett" }, "asphalt").severity).toBe("green");
  });
});

describe("synthetic feasibility worlds (SPEC 13.2)", () => {
  const circuit = roundedRectXY(1400, 400, 30);
  const base = (features: AnalyseInput["features"]): AnalyseInput => ({ centerline: circuit.map(ll), closed: true, features });

  it("clean boulevard passes: no hard fail, a straight-side pit candidate, 16 m width green", () => {
    const r = analyse(base(boulevardWorld(circuit)));
    expect(r.geometry.lengthM).toBeGreaterThan(3500);
    expect(r.geometry.turnCount).toBe(4);
    expect(r.score.hardFails).toEqual([]);
    expect(r.score.verdict).not.toBe("Not feasible");
    expect(r.checks.find((c) => c.id === "road.width")?.severity).toBe("green");
    expect(r.pitCandidates.length).toBeGreaterThan(0);
    expect(r.pitCandidates[0].template).toBe("straight-side");
    expect(r.pitCandidates[0].boxes.length).toBe(11);
    expect(r.pitCandidates[0].lane.lengthM).toBeGreaterThanOrEqual(cfg.pit.laneLengthMinM);
  });

  it("level crossing on the path is a hard fail", () => {
    const r = analyse(base(withLevelCrossing(boulevardWorld(circuit), [100, -200])));
    const lc = r.checks.find((c) => c.id === "road.levelCrossing");
    expect(lc?.severity).toBe("red");
    expect(lc?.hardFail).toBe(true);
    expect(r.score.verdict).toBe("Not feasible");
  });

  it("buildings 6 m from the track reject the pit corridor on those straights", () => {
    const r = analyse(base(withTightBuildings(boulevardWorld(circuit))));
    // long straights are hemmed in; any candidate must be on the short sides or separated
    for (const c of r.pitCandidates) {
      if (c.template !== "monaco-separated") expect(c.lane.freeWidthM).toBeGreaterThanOrEqual(cfg.pit.pitLaneMinWidthM);
    }
    const longStraight = r.pitCandidates.filter((c) => c.straight.s1 - c.straight.s0 > 1000 && c.template !== "monaco-separated");
    expect(longStraight.length).toBe(0);
  });

  it("a car park next to a straight is found as the paddock site", () => {
    const r = analyse(base(withCarPark(boulevardWorld(circuit))));
    const withSite = r.pitCandidates.filter((c) => c.paddock && c.paddock.kinds.includes("parking"));
    expect(withSite.length).toBeGreaterThan(0);
    const p = withSite[0].paddock!;
    expect(p.areaM2).toBeGreaterThan(25_000);
    expect(p.availability).toBe("public-likely");
  });

  it("a hill raises gradient checks and the paddock slope penalty", () => {
    const L = analyse(base(boulevardWorld(circuit))).geometry.lengthM;
    const step = 10;
    const flat = analyse({ ...base(withCarPark(boulevardWorld(circuit))), elevation: { stepM: step, values: Array.from({ length: Math.round(L / step) }, () => 5) } });
    // 12% ramp along the first 700 m, then a gentle descent
    const values = Array.from({ length: Math.round(L / step) }, (_, i) => {
      const s = i * step;
      return s < 700 ? s * 0.12 : Math.max(0, 84 - (s - 700) * 0.03);
    });
    const r = analyse({ ...base(withCarPark(boulevardWorld(circuit))), elevation: { stepM: step, values } });
    expect(r.geometry.elevation.available).toBe(true);
    expect(r.geometry.elevation.maxGradientPct).toBeGreaterThan(10);
    expect(r.checks.some((c) => c.id === "road.gradient" && c.severity !== "green")).toBe(true);
    // compare the same pit placement (straight + side) on the flat and hilly versions
    const key = (c: (typeof r.pitCandidates)[number]) => `${Math.round(c.straight.s0)}:${c.side}`;
    const sloped = r.pitCandidates.filter((c) => c.checks.some((k) => k.id === "pit.paddock.slope" && k.severity === "amber"));
    expect(sloped.length).toBeGreaterThan(0);
    for (const c of sloped) {
      const f = flat.pitCandidates.find((x) => key(x) === key(c));
      if (f) expect(c.score).toBeLessThan(f.score);
    }
  });

  it("flags an out-and-back spur but not a genuine tight hairpin", () => {
    // spur: go 120 m up a side street from the middle of the bottom straight and come back
    const spurred = circuit.slice();
    const mid = spurred.findIndex(([x, y]) => x >= 0 && y < -150);
    const [x0, y0] = spurred[mid];
    const spur: [number, number][] = [];
    for (let d = 5; d <= 120; d += 5) spur.push([x0, y0 - d]);
    for (let d = 115; d >= 5; d -= 5) spur.push([x0 + 0.5, y0 - d]);
    spurred.splice(mid + 1, 0, ...spur);
    const r = analyse({ centerline: spurred.map(ll), closed: true });
    expect(r.checks.some((c) => c.id === "road.uTurn")).toBe(true);
    // a 12 m radius 180 degree hairpin (Grand Hotel-like) is not a spur
    const hp = analyse({ centerline: roundedRectXY(1400, 24, 12).map(ll), closed: true });
    expect(hp.checks.some((c) => c.id === "road.uTurn")).toBe(false);
  });

  it("user width override changes the result instantly", () => {
    const narrow = boulevardWorld(circuit, { width: "9" });
    const r1 = analyse(base(narrow));
    expect(r1.checks.some((c) => c.id === "road.width" && c.severity === "red")).toBe(true);
    const r2 = analyse({ ...base(narrow), overrides: { widthBySection: [{ s0: 0, s1: 10_000, m: 14 }] } });
    expect(r2.checks.some((c) => c.id === "road.width" && c.severity === "red")).toBe(false);
    expect(r2.checks.find((c) => c.id === "road.width")?.userOverride).toBe(true);
  });
});
