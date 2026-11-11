import type { LngLat, OsmFeatures, OsmWay, XY } from "@apex/shared";
import { proj } from "./fixtures";

/** Rounded rectangle centred on the origin, anticlockwise, starting mid bottom edge. ~1 m spacing. */
export function roundedRectXY(W = 1400, H = 400, r = 30, step = 5): XY[] {
  const pts: XY[] = [];
  const hw = W / 2;
  const hh = H / 2;
  const line = (a: XY, b: XY) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(L / step));
    for (let i = 0; i < n; i++) pts.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]);
  };
  const arc = (c: XY, a0: number) => {
    const n = Math.max(4, Math.round((Math.PI / 2) * r / step));
    for (let i = 0; i < n; i++) {
      const a = a0 + ((Math.PI / 2) * i) / n;
      pts.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
    }
  };
  line([0, -hh], [hw - r, -hh]);
  arc([hw - r, -hh + r], -Math.PI / 2);
  line([hw, -hh + r], [hw, hh - r]);
  arc([hw - r, hh - r], 0);
  line([hw - r, hh], [-hw + r, hh]);
  arc([-hw + r, hh - r], Math.PI / 2);
  line([-hw, hh - r], [-hw, -hh + r]);
  arc([-hw + r, -hh + r], Math.PI);
  line([-hw + r, -hh], [0, -hh]);
  return pts;
}

export const ll = (p: XY): LngLat => proj.toLngLat(p);

let nextId = 1000;
const way = (tags: Record<string, string>, xy: XY[]): OsmWay => ({ id: nextId++, tags, geometry: xy.map(ll) });

/** Axis-aligned rectangle polygon (closed ring). */
export function rect(x0: number, y0: number, x1: number, y1: number): XY[] {
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}

/** A clean boulevard world: the circuit runs on a 16 m wide asphalt primary road. */
export function boulevardWorld(circuit: XY[], extraTags: Record<string, string> = {}): OsmFeatures {
  const road = way({ highway: "primary", width: "16", surface: "asphalt", name: "Grand Boulevard", ...extraTags }, [...circuit, circuit[0]]);
  // a hospital and a park well away from the track
  const hospital = way({ amenity: "hospital", name: "City Hospital" }, rect(-200, -900, -100, -800));
  return { ways: [road, hospital], nodes: [] };
}

export function withLevelCrossing(f: OsmFeatures, at: XY): OsmFeatures {
  return { ways: f.ways, nodes: [...f.nodes, { id: nextId++, tags: { railway: "level_crossing" }, lngLat: ll(at) }] };
}

/** Buildings 6 m from the track edge along both sides of the long straights. */
export function withTightBuildings(f: OsmFeatures, W = 1400, H = 400): OsmFeatures {
  const ways = [...f.ways];
  const off = 8 + 6; // half width + 6 m
  for (let x = -W / 2 + 60; x < W / 2 - 60; x += 40) {
    for (const y of [-H / 2, H / 2]) {
      ways.push(way({ building: "yes" }, rect(x, y + off, x + 35, y + off + 15)));
      ways.push(way({ building: "yes" }, rect(x, y - off - 15, x + 35, y - off)));
    }
  }
  return { ways, nodes: f.nodes };
}

/** A big car park beside the bottom straight, outside the loop. */
export function withCarPark(f: OsmFeatures, H = 400): OsmFeatures {
  return { ways: [...f.ways, way({ amenity: "parking", name: "Stadium car park" }, rect(-150, -H / 2 - 60, 150, -H / 2 - 160))], nodes: f.nodes };
}
