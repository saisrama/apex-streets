import { describe, expect, it } from "vitest";
import type { LngLat, OsmWay } from "@apex/shared";
import { distM, parseOverpass, RoadGraph, tilesToBBoxes, isPitLane, corridorQuery } from "../src/index";

// A 3x3 block grid of streets 0.002 deg (~220 m) apart near the equator-ish
const O: LngLat = [77.6, 12.97];
const d = 0.002;
const P = (i: number, j: number): LngLat => [O[0] + i * d, O[1] + j * d];

function gridWays(): OsmWay[] {
  const ways: OsmWay[] = [];
  let id = 1;
  for (let j = 0; j <= 3; j++) ways.push({ id: id++, tags: { highway: "residential", oneway: j === 1 ? "yes" : "no", name: `Row ${j}` }, geometry: [0, 1, 2, 3].map((i) => P(i, j)) });
  for (let i = 0; i <= 3; i++) ways.push({ id: id++, tags: { highway: "tertiary", name: `Col ${i}` }, geometry: [0, 1, 2, 3].map((j) => P(i, j)) });
  return ways;
}

describe("OSM graph router (SPEC 4.2)", () => {
  const g = new RoadGraph();
  g.addWays(gridWays());

  it("builds an undirected graph sharing intersection nodes", () => {
    expect(g.size.nodes).toBe(16);
    expect(g.size.edges).toBe(24);
  });

  it("snaps a click onto the nearest edge", () => {
    const click: LngLat = [P(1, 1)[0] + d / 2, P(1, 1)[1] + 0.00005];
    const s = g.snap(click)!;
    expect(s.distM).toBeLessThan(10);
    expect(s.point[1]).toBeCloseTo(P(1, 1)[1], 6);
  });

  it("routes against a one-way street (race circuits ignore oneway)", () => {
    // Row 1 is oneway=yes west->east; route east->west along it
    const r = g.route([P(3, 1), P(0, 1)], { closeLoop: false });
    expect(r.ok).toBe(true);
    expect(r.legs[0].lengthM).toBeCloseTo(distM(P(3, 1), P(0, 1)), 0);
  });

  it("follows roads instead of cutting corners and closes the loop", () => {
    const r = g.route([P(0, 0), P(3, 0), P(3, 3), P(0, 3)], { closeLoop: true });
    expect(r.ok).toBe(true);
    expect(r.closed).toBe(true);
    // 4 sides of a 3x3 block square
    const total = r.legs.reduce((a, l) => a + l.lengthM, 0);
    const side = distM(P(0, 0), P(3, 0));
    expect(total).toBeGreaterThan(3.9 * side);
    expect(total).toBeLessThan(4.2 * side);
    // no duplicate consecutive points, and first != last for a closed loop
    for (let i = 1; i < r.polyline.length; i++) expect(r.polyline[i]).not.toEqual(r.polyline[i - 1]);
    expect(r.polyline[0]).not.toEqual(r.polyline[r.polyline.length - 1]);
  });

  it("handles both points on the same edge", () => {
    const a: LngLat = [P(0, 0)[0] + d * 0.2, P(0, 0)[1]];
    const b: LngLat = [P(0, 0)[0] + d * 0.8, P(0, 0)[1]];
    const r = g.route([a, b], { closeLoop: false });
    expect(r.legs[0].lengthM).toBeCloseTo(distM(a, b), 0);
  });
});

describe("Overpass helpers", () => {
  it("parses out geom JSON", () => {
    const f = parseOverpass({
      elements: [
        { type: "way", id: 1, tags: { highway: "primary" }, nodes: [10, 11], geometry: [{ lat: 1, lon: 2 }, { lat: 1.001, lon: 2.001 }] },
        { type: "node", id: 5, lat: 1, lon: 2, tags: { railway: "level_crossing" } },
      ],
    });
    expect(f.ways[0].geometry[0]).toEqual([2, 1]);
    expect(f.nodes[0].tags.railway).toBe("level_crossing");
  });
  it("recognises both pit lane tag spellings", () => {
    expect(isPitLane({ highway: "raceway", raceway: "pit_lane" })).toBe(true);
    expect(isPitLane({ highway: "raceway", raceway: "pitlane" })).toBe(true);
  });
  it("merges tiles into row bboxes", () => {
    const b = tilesToBBoxes([[0, 0], [1, 0], [2, 0], [5, 0], [0, 1]], 0.01);
    expect(b.length).toBe(3);
    // a full 3x3 block collapses into one rectangle
    const sq = tilesToBBoxes([0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => [x, y] as [number, number])), 0.01);
    expect(sq.length).toBe(1);
  });
  it("corridor query uses around with lat,lon order", () => {
    const q = corridorQuery([[2, 1], [2.001, 1.001]], 120);
    expect(q).toContain("around:120,1.000000,2.000000");
    expect(q).toContain('node["railway"="level_crossing"](around:120');
  });
});
