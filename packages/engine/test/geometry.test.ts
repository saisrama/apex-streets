import { describe, expect, it } from "vitest";
import { defaultConfig as cfg, type XY } from "@apex/shared";
import * as turf from "@turf/turf";
import { makeProjection } from "../src/geo/project";
import { buildTrackXY } from "../src/track/track";
import { analyseTrackGeometry } from "../src/track/geometry";
import { circleXY, gauss, mulberry32, proj, stadiumXY } from "./fixtures";

const within = (actual: number, expected: number, relTol: number) => expect(Math.abs(actual - expected) / expected).toBeLessThanOrEqual(relTol);

describe("projection (SPEC 5.1 step 1)", () => {
  it("matches turf distance within 0.1% for spans under 10 km", () => {
    const p = makeProjection([2.3522, 48.8566]);
    const rand = mulberry32(7);
    for (let k = 0; k < 200; k++) {
      const a: [number, number] = [2.3522 + (rand() - 0.5) * 0.1, 48.8566 + (rand() - 0.5) * 0.07];
      const b: [number, number] = [2.3522 + (rand() - 0.5) * 0.1, 48.8566 + (rand() - 0.5) * 0.07];
      const ta = turf.distance(a, b, { units: "meters" });
      if (ta < 50) continue;
      const pa = p.toXY(a);
      const pb = p.toXY(b);
      within(Math.hypot(pb[0] - pa[0], pb[1] - pa[1]), ta, 0.001);
    }
  });
});

describe("circle golden test (SPEC 5.2)", () => {
  const t = buildTrackXY(circleXY(100, 1000), true, cfg, proj);
  const geo = analyseTrackGeometry(t, cfg);
  it("length 628.3 m within 0.5%", () => within(t.lengthM, 628.3, 0.005));
  it("one 360 degree corner, min radius ~100 m, no straights", () => {
    expect(geo.corners.length).toBe(1);
    expect(geo.straights.length).toBe(0);
    expect(geo.corners[0].headingChangeDeg).toBeCloseTo(360, -1);
    within(geo.corners[0].minRadiusM, 100, 0.01);
  });
});

describe("stadium golden test (SPEC 5.3)", () => {
  const t = buildTrackXY(stadiumXY(400, 100), true, cfg, proj);
  const geo = analyseTrackGeometry(t, cfg);
  it("length 1428.3 m within 0.5%", () => within(t.lengthM, 1428.3, 0.005));
  it("two counted 180 degree hairpins", () => {
    expect(geo.corners.length).toBe(2);
    for (const c of geo.corners) {
      expect(Math.abs(c.headingChangeDeg - 180)).toBeLessThanOrEqual(3);
      expect(c.class).toBe("hairpin");
      expect(c.direction).toBe("L");
    }
  });
  it("two 400 m straights (+/- 15 m)", () => {
    expect(geo.straights.length).toBe(2);
    for (const s of geo.straights) expect(Math.abs(s.lengthM - 400)).toBeLessThanOrEqual(15);
    expect(Math.abs(geo.longestStraightM - 400)).toBeLessThanOrEqual(15);
  });
});

describe("hysteresis robustness (SPEC 13.1)", () => {
  it("does not flicker on 0.5 m noise", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const rand = mulberry32(seed);
      // OSM-like vertex spacing of ~10 m
      const base = stadiumXY(400, 100, 10);
      const noisy: XY[] = base.map(([x, y]) => [x + 0.5 * gauss(rand), y + 0.5 * gauss(rand)]);
      const t = buildTrackXY(noisy, true, cfg, proj);
      const geo = analyseTrackGeometry(t, cfg);
      expect(geo.corners.length).toBe(2);
      expect(geo.straights.length).toBe(2);
      expect(geo.kinks.length).toBe(0);
    }
  });
});

describe("open path and right angle", () => {
  it("an L-shaped open path has one ~90 degree right turn", () => {
    const pts: XY[] = [];
    for (let x = 0; x <= 300; x += 10) pts.push([x, 0]);
    // 20 m radius quarter circle turning right (clockwise)
    for (let i = 1; i < 16; i++) {
      const a = Math.PI / 2 - (Math.PI / 2) * (i / 16);
      pts.push([300 + 20 * Math.cos(a), -20 + 20 * Math.sin(a)]);
    }
    for (let y = -20; y >= -320; y -= 10) pts.push([320, y]);
    const t = buildTrackXY(pts, false, cfg, proj);
    const geo = analyseTrackGeometry(t, cfg);
    expect(geo.corners.length).toBe(1);
    expect(geo.corners[0].direction).toBe("R");
    expect(Math.abs(geo.corners[0].headingChangeDeg - 90)).toBeLessThan(4);
    expect(geo.corners[0].class).toBe("slow");
  });
});
