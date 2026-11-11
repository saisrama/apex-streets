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
    const res = await fetch(`/api/overpass?kind=roads&bbox=${q}`);
    if (!res.ok) throw new Error(`Road data request failed (${res.status})`);
    const data = (await res.json()) as { ways: ParsedWay[] };
    this.graph.addWays(data.ways);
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
