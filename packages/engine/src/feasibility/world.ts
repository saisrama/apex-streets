import RBush from "rbush";
import type { OsmFeatures, XY } from "@apex/shared";
import type { Projection } from "../geo/project";
import { pointInPolygon, polygonArea, SegmentIndex } from "../geo/spatial";

export interface RoadRef {
  wayId: number;
  tags: Record<string, string>;
  highway: string;
  name?: string;
}

export type ObstacleKind = "building" | "barrier" | "water" | "tree";
export interface Obstacle {
  kind: ObstacleKind;
  tags: Record<string, string>;
}

export interface AreaFeature {
  ring: XY[];
  tags: Record<string, string>;
  areaM2: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  wayId: number;
}

export interface PointFeature {
  xy: XY;
  tags: Record<string, string>;
  id: number;
}

/** OSM features projected into local metres with spatial indices. */
export interface World {
  hasData: boolean;
  roads: SegmentIndex<RoadRef>;
  obstacles: SegmentIndex<Obstacle>;
  rails: SegmentIndex<{ tags: Record<string, string>; wayId: number }>;
  buildings: RBush<AreaFeature>;
  areas: AreaFeature[];
  points: PointFeature[];
  lines: { pts: XY[]; tags: Record<string, string>; wayId: number }[];
}

const OBSTACLE_BARRIERS = new Set(["wall", "fence", "retaining_wall", "city_wall"]);
const NON_DRIVABLE = new Set(["footway", "cycleway", "path", "steps", "bridleway", "corridor", "proposed", "construction", "platform", "elevator"]);

function isClosed(g: XY[]): boolean {
  if (g.length < 4) return false;
  const a = g[0];
  const b = g[g.length - 1];
  return Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
}

export function buildWorld(features: OsmFeatures | undefined, proj: Projection): World {
  const roads = new SegmentIndex<RoadRef>();
  const obstacles = new SegmentIndex<Obstacle>();
  const rails = new SegmentIndex<{ tags: Record<string, string>; wayId: number }>();
  const buildings = new RBush<AreaFeature>();
  const areas: AreaFeature[] = [];
  const points: PointFeature[] = [];
  const lines: World["lines"] = [];
  const buildingItems: AreaFeature[] = [];
  const seen = new Set<number>();

  for (const w of features?.ways ?? []) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    if (w.geometry.length < 2) continue;
    const g = w.geometry.map((p) => proj.toXY(p));
    const t = w.tags;
    const closed = isClosed(g);
    if (t.highway && !NON_DRIVABLE.has(t.highway) && t.area !== "yes") {
      roads.addPolyline(g, { wayId: w.id, tags: t, highway: t.highway, name: t.name });
    }
    if (t.railway && ["rail", "tram", "light_rail", "narrow_gauge", "subway", "monorail"].includes(t.railway)) {
      rails.addPolyline(g, { tags: t, wayId: w.id });
    }
    if (t.building && closed) {
      obstacles.addPolyline(g, { kind: "building", tags: t });
    } else if (t.barrier && OBSTACLE_BARRIERS.has(t.barrier)) {
      obstacles.addPolyline(g, { kind: "barrier", tags: t }, closed);
    } else if ((t.natural === "water" || t.waterway === "riverbank" || t.natural === "coastline") && !t.tunnel) {
      obstacles.addPolyline(g, { kind: "water", tags: t }, closed);
    } else if (t.natural === "tree_row") {
      obstacles.addPolyline(g, { kind: "tree", tags: t });
    }
    if (closed) {
      const ring = g.slice(0, -1);
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      const af: AreaFeature = {
        ring,
        tags: t,
        areaM2: polygonArea(ring),
        minX: Math.min(...xs),
        minY: Math.min(...ys),
        maxX: Math.max(...xs),
        maxY: Math.max(...ys),
        wayId: w.id,
      };
      areas.push(af);
      if (t.building) buildingItems.push(af);
    } else {
      lines.push({ pts: g, tags: t, wayId: w.id });
    }
  }
  buildings.load(buildingItems);
  const seenN = new Set<number>();
  for (const nd of features?.nodes ?? []) {
    if (seenN.has(nd.id)) continue;
    seenN.add(nd.id);
    const xy = proj.toXY(nd.lngLat);
    points.push({ xy, tags: nd.tags, id: nd.id });
    if (nd.tags.natural === "tree") obstacles.addPoint(xy, 1, { kind: "tree", tags: nd.tags });
  }
  roads.build();
  obstacles.build();
  rails.build();
  const hasData = (features?.ways.length ?? 0) > 0;
  return { hasData, roads, obstacles, rails, buildings, areas, points, lines };
}

/** Is point p inside any building footprint? */
export function inBuilding(w: World, p: XY): boolean {
  const c = w.buildings.search({ minX: p[0], minY: p[1], maxX: p[0], maxY: p[1] });
  return c.some((b) => pointInPolygon(p, b.ring));
}
