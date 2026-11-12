import type { LngLat } from "@apex/shared";

/** Drivable highway classes loaded into the routing graph (service/pedestrian/raceway included, tagged for penalties). */
export const ROUTABLE_HIGHWAYS = [
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "unclassified",
  "residential",
  "service",
  "pedestrian",
  "raceway",
  "living_street",
  "road",
  "motorway_link",
  "trunk_link",
  "primary_link",
  "secondary_link",
  "tertiary_link",
];

export type BBox = { s: number; w: number; n: number; e: number };

/** Highway ways inside a bbox, for the routing graph (SPEC 4.2 step 1). */
export function roadsQuery(b: BBox): string {
  return `[out:json][timeout:60];way["highway"~"^(${ROUTABLE_HIGHWAYS.join("|")})$"](${b.s.toFixed(6)},${b.w.toFixed(6)},${b.n.toFixed(6)},${b.e.toFixed(6)});out geom;`;
}

/** Douglas-Peucker style thinning by distance so the `around` polyline stays short. */
export function thinPath(path: LngLat[], maxPoints = 120): LngLat[] {
  if (path.length <= maxPoints) return path;
  const step = path.length / maxPoints;
  const out: LngLat[] = [];
  for (let i = 0; i < maxPoints; i++) out.push(path[Math.floor(i * step)]);
  out.push(path[path.length - 1]);
  return out;
}

const aroundList = (path: LngLat[]) => thinPath(path).map(([lng, lat]) => `${lat.toFixed(6)},${lng.toFixed(6)}`).join(",");

/**
 * Corridor query for feasibility (SPEC 4.3).
 * SPEC-DEVIATION: the spec writes `way(around:...)["tag"]`; the public Overpass servers reject that
 * form for long polylines in practice, so we use the canonical `way["tag"](around:...)` order.
 */
export function corridorQuery(path: LngLat[], radiusM = 120): string {
  const a = `(around:${Math.round(radiusM)},${aroundList(path)})`;
  return `[out:json][timeout:60];
(
  way["highway"]${a};
  way["building"]${a};
  way["railway"]${a};
  way["barrier"]${a};
  way["landuse"]${a};
  way["amenity"~"parking|hospital|school|fuel|clinic"]${a};
  way["leisure"]${a};
  way["natural"~"water|wood|tree_row|coastline"]${a};
  way["waterway"]${a};
  way["tourism"]${a};
  way["historic"]${a};
  node["natural"="tree"]${a};
  node["railway"="level_crossing"]${a};
  node["traffic_calming"]${a};
  node["highway"~"traffic_signals|crossing|bus_stop"]${a};
  node["public_transport"]${a};
  node["amenity"~"hospital|school|fuel|clinic"]${a};
  node["tourism"~"attraction|viewpoint|museum"]${a};
  node["historic"]${a};
  way["tunnel"]${a};
  way["bridge"]${a};
);
out geom;`;
}

/** Wider paddock-site query around a pit-lane candidate (SPEC 4.3 / 8.6). */
export function paddockQuery(path: LngLat[], radiusM = 600): string {
  const a = `(around:${Math.round(radiusM)},${aroundList(path)})`;
  return `[out:json][timeout:60];
(
  way["amenity"="parking"]${a};
  way["landuse"~"brownfield|industrial|retail|commercial|construction"]${a};
  way["leisure"~"park|pitch|stadium"]${a};
  way["aeroway"]${a};
  way["building"~"stadium|warehouse|industrial|commercial|retail|civic|public|convention_centre|hangar"]${a};
  way["amenity"~"hospital|clinic"]${a};
  node["amenity"~"hospital|clinic"]${a};
);
out geom;`;
}

/** Pit-lane tagging: handle both raceway=pit_lane and raceway=pitlane (SPEC 2.4). */
export const isPitLane = (tags: Record<string, string>) => tags.highway === "raceway" && (tags.raceway === "pit_lane" || tags.raceway === "pitlane");

/* ---------------- tiles (SPEC 4.2: 1 km tiles, cached) ---------------- */

export type TileKey = string;
export const tileKey = (ix: number, iy: number): TileKey => `${ix}_${iy}`;

export function tileOf([lng, lat]: LngLat, size: number): [number, number] {
  return [Math.floor(lng / size), Math.floor(lat / size)];
}

export function tileBBox(ix: number, iy: number, size: number): BBox {
  return { w: ix * size, s: iy * size, e: (ix + 1) * size, n: (iy + 1) * size };
}

/** Tiles in a (2r+1) x (2r+1) block around a point. */
export function tilesAround(p: LngLat, size: number, r: number): [number, number][] {
  const [cx, cy] = tileOf(p, size);
  const out: [number, number][] = [];
  for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) out.push([cx + dx, cy + dy]);
  return out;
}

/** Tiles covering the bbox of a set of points, padded by `pad` tiles. */
export function tilesCovering(points: LngLat[], size: number, pad = 1): [number, number][] {
  const xs = points.map((p) => tileOf(p, size)[0]);
  const ys = points.map((p) => tileOf(p, size)[1]);
  const out: [number, number][] = [];
  for (let x = Math.min(...xs) - pad; x <= Math.max(...xs) + pad; x++) for (let y = Math.min(...ys) - pad; y <= Math.max(...ys) + pad; y++) out.push([x, y]);
  return out;
}

/** Merge tiles into a minimal set of rectangular bboxes (row runs) to limit request count. */
export function tilesToBBoxes(tiles: [number, number][], size: number): BBox[] {
  const byRow = new Map<number, number[]>();
  for (const [x, y] of tiles) {
    if (!byRow.has(y)) byRow.set(y, []);
    byRow.get(y)!.push(x);
  }
  const out: BBox[] = [];
  for (const [y, xs] of byRow) {
    xs.sort((a, b) => a - b);
    let start = xs[0];
    let prev = xs[0];
    for (let i = 1; i <= xs.length; i++) {
      if (i < xs.length && xs[i] === prev + 1) {
        prev = xs[i];
        continue;
      }
      out.push({ w: start * size, e: (prev + 1) * size, s: y * size, n: (y + 1) * size });
      if (i < xs.length) {
        start = xs[i];
        prev = xs[i];
      }
    }
  }
  // merge vertically adjacent runs with the same x-span into rectangles (fewer Overpass calls:
  // the public instance only allows ~2 concurrent requests per IP)
  out.sort((a, b) => a.w - b.w || a.e - b.e || a.s - b.s);
  const merged: BBox[] = [];
  for (const b of out) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(last.w - b.w) < 1e-9 && Math.abs(last.e - b.e) < 1e-9 && Math.abs(last.n - b.s) < 1e-9) last.n = b.n;
    else merged.push({ ...b });
  }
  return merged;
}
