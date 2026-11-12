import { defaultConfig, type LngLat } from "@apex/shared";
import { RoadGraph, tileKey, tilesAround, tilesCovering, tilesToBBoxes, type BBox, type ParsedWay } from "@apex/osm";
import type { RoadProvider, RouteResult } from "./roadProvider";

const SIZE = defaultConfig.routing.tileSizeDeg;

/**
 * Default router (SPEC 4.2): OSM highway ways fetched in ~1 km tiles through our cached Overpass
 * proxy, an undirected graph (one-way ignored) and A* between consecutive waypoints.
 */
export class OsmGraphProvider implements RoadProvider {
  readonly graph = new RoadGraph();
  private loaded = new Set<string>();
  private inflight = new Map<string, Promise<void>>();
  private ways: ParsedWay[] = [];

  async ensureTiles(points: LngLat[]): Promise<void> {
    if (points.length === 0) return;
    const tiles = points.length === 1 ? tilesAround(points[0], SIZE, defaultConfig.routing.initialTileRadius) : tilesCovering(points, SIZE, 1);
    const missing = tiles.filter(([x, y]) => !this.loaded.has(tileKey(x, y)) && !this.inflight.has(tileKey(x, y)));
    const waits = tiles.map(([x, y]) => this.inflight.get(tileKey(x, y))).filter(Boolean) as Promise<void>[];
    if (missing.length) {
      const boxes = tilesToBBoxes(missing, SIZE);
      const job = Promise.all(boxes.map((b) => this.fetchBox(b))).then(() => {
        missing.forEach(([x, y]) => this.loaded.add(tileKey(x, y)));
      });
      missing.forEach(([x, y]) => this.inflight.set(tileKey(x, y), job));
      try {
        await job;
      } finally {
        missing.forEach(([x, y]) => this.inflight.delete(tileKey(x, y)));
      }
    }
    await Promise.all(waits);
  }

  private async fetchBox(b: BBox): Promise<void> {
    const q = `${b.s.toFixed(4)},${b.w.toFixed(4)},${b.n.toFixed(4)},${b.e.toFixed(4)}`;
    // the public Overpass servers are often busy: retry with backoff before giving up
    let res: Response | null = null;
    for (const wait of [0, 3000, 8000, 15000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      try {
        res = await fetch(`/api/overpass?kind=roads&bbox=${q}`);
        if (res.ok || (res.status !== 502 && res.status !== 504 && res.status !== 429)) break;
      } catch {
        res = null;
      }
    }
    if (!res || !res.ok) throw new Error(`OpenStreetMap is busy (${res?.status ?? "network error"}). Move a waypoint or try again in a minute.`);
    const data = (await res.json()) as { ways: ParsedWay[] };
    this.graph.addWays(data.ways);
    this.ways.push(...data.ways);
  }

  /** Road ways (already loaded for routing) within ~150 m of a path's bbox: a fallback feature set
   * when the corridor query is unavailable, so names, widths and surfaces still work. */
  roadsNear(path: LngLat[]): ParsedWay[] {
    if (!path.length) return [];
    const pad = 0.0015;
    const xs = path.map((p) => p[0]);
    const ys = path.map((p) => p[1]);
    const w = Math.min(...xs) - pad, e = Math.max(...xs) + pad, s = Math.min(...ys) - pad, n = Math.max(...ys) + pad;
    const seen = new Set<number>();
    return this.ways.filter((wy) => {
      if (seen.has(wy.id)) return false;
      seen.add(wy.id);
      return wy.geometry.some(([x, y]) => x >= w && x <= e && y >= s && y <= n);
    });
  }

  /** Every way loaded so far (passed to the engine for names, widths and surfaces). */
  wayTags(id: number) {
    return this.graph.tagsOf(id);
  }

  async route(waypoints: LngLat[], opts: { closeLoop: boolean }): Promise<RouteResult> {
    await this.ensureTiles(waypoints);
    const r = this.graph.route(waypoints, { closeLoop: opts.closeLoop });
    return { polyline: r.polyline, wayIds: r.wayIds, legs: r.legs, ok: r.ok, closed: r.closed, geometrySource: "osm" };
  }
}
