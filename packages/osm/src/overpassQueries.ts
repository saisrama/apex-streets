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

const CORRIDOR_TILE_DEG = 0.004; // ~450 m tiles for corridor coverage

/** Tile-aligned bboxes covering every point of `path` padded by `radiusM`. */
export function corridorBBoxes(path: LngLat[], radiusM: number): BBox[] {
  const tiles = new Map<string, [number, number]>();
  const dLat = radiusM / 111_320;
  for (const [lng, lat] of thinPath(path, 2000)) {
    const dLng = dLat / Math.max(0.1, Math.cos((lat * Math.PI) / 180));
    const x0 = Math.floor((lng - dLng) / CORRIDOR_TILE_DEG);
    const x1 = Math.floor((lng + dLng) / CORRIDOR_TILE_DEG);
    const y0 = Math.floor((lat - dLat) / CORRIDOR_TILE_DEG);
    const y1 = Math.floor((lat + dLat) / CORRIDOR_TILE_DEG);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) tiles.set(tileKey(x, y), [x, y]);
  }
  return tilesToBBoxes([...tiles.values()], CORRIDOR_TILE_DEG);
}

const bb = (b: BBox) => `(${b.s.toFixed(6)},${b.w.toFixed(6)},${b.n.toFixed(6)},${b.e.toFixed(6)})`;

function unionQuery(boxes: BBox[], statements: string[]): string {
  const body = boxes.flatMap((b) => statements.map((st) => `  ${st}${bb(b)};`)).join("\n");
  return `[out:json][timeout:90];\n(\n${body}\n);\nout geom;`;
}

const CORRIDOR_STATEMENTS = [
  'way["highway"]',
  'way["building"]',
  'way["railway"]',
  'way["barrier"]',
  'way["landuse"]',
  'way["amenity"~"parking|hospital|school|fuel|clinic"]',
  'way["leisure"]',
  'way["natural"~"water|wood|tree_row|coastline"]',
  'way["waterway"]',
  'way["tourism"]',
  'way["historic"]',
  'node["natural"="tree"]',
  'node["railway"="level_crossing"]',
  'node["traffic_calming"]',
  'node["highway"~"traffic_signals|crossing|bus_stop"]',
  'node["public_transport"]',
  'node["amenity"~"hospital|school|fuel|clinic"]',
  'node["tourism"~"attraction|viewpoint|museum"]',
  'node["historic"]',
];

const PADDOCK_STATEMENTS = [
  'way["amenity"="parking"]',
  'way["landuse"~"brownfield|industrial|retail|commercial|construction"]',
  'way["leisure"~"park|pitch|stadium"]',
  'way["aeroway"]',
  'way["building"~"stadium|warehouse|industrial|commercial|retail|civic|public|convention_centre|hangar"]',
  'way["amenity"~"hospital|clinic"]',
  'node["amenity"~"hospital|clinic"]',
];

/**
 * Corridor query for feasibility (SPEC 4.3).
 * SPEC-DEVIATION: the spec uses `(around:R, polyline)` filters. On the public Overpass servers we
 * observed polyline `around` queries returning empty results (and timeouts), while bbox queries are
 * reliable. We query tile-aligned bboxes covering the corridor and clip to R locally with
 * `clipToCorridor`. Tile alignment also makes responses cacheable.
 */
export function corridorQuery(path: LngLat[], radiusM = 120): string {
  return unionQuery(corridorBBoxes(path, radiusM), CORRIDOR_STATEMENTS);
}

/** Wider paddock-site query around a pit-lane candidate (SPEC 4.3 / 8.6). Same bbox approach. */
export function paddockQuery(path: LngLat[], radiusM = 600): string {
  return unionQuery(corridorBBoxes(path, radiusM), PADDOCK_STATEMENTS);
}

/** Keep features with a vertex within radiusM of the path (or polygons whose bbox contains a path point). */
export function clipToCorridor<T extends { ways: { geometry: LngLat[] }[]; nodes: { lngLat: LngLat }[] }>(f: T, path: LngLat[], radiusM: number): T {
  const pts = thinPath(path, 3000);
  const cell = Math.max(radiusM, 50) / 111_320;
  const grid = new Map<string, LngLat[]>();
  for (const p of pts) {
    const k = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(p);
  }
  const R2 = radiusM * radiusM;
  const near = (q: LngLat) => {
    const cx = Math.floor(q[0] / cell);
    const cy = Math.floor(q[1] / cell);
    const kx = 111_320 * Math.cos((q[1] * Math.PI) / 180);
    for (let dx = -3; dx <= 3; dx++)
      for (let dy = -1; dy <= 1; dy++) {
        for (const p of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          const ex = (p[0] - q[0]) * kx;
          const ey = (p[1] - q[1]) * 111_320;
          if (ex * ex + ey * ey <= R2) return true;
        }
      }
    return false;
  };
  const wayNear = (g: LngLat[]) => {
    if (g.some(near)) return true;
    const xs = g.map((p) => p[0]);
    const ys = g.map((p) => p[1]);
    const w = Math.min(...xs), e = Math.max(...xs), s = Math.min(...ys), n = Math.max(...ys);
    return pts.some(([x, y]) => x >= w && x <= e && y >= s && y <= n);
  };
  return { ...f, ways: f.ways.filter((w) => wayNear(w.geometry)), nodes: f.nodes.filter((nd) => near(nd.lngLat)) };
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
