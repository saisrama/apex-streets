import { defaultConfig, type LngLat } from "@apex/shared";
import { distM } from "@apex/osm";
import type { RoadProvider, RouteResult } from "./roadProvider";

/**
 * Fallback router (SPEC 4.2 step 5): Roads API snapToRoads with interpolate=true, batches of at most
 * 100 points with overlap, waypoints no more than 300 m apart. Results are Google-derived: the
 * circuit is marked geometrySource "google", never stored, and only shown on the Google map.
 * Requires the browser key to have the Roads API enabled.
 */
export class GoogleSnapProvider implements RoadProvider {
  constructor(private key: string) {}

  static densify(points: LngLat[], maxGapM: number): LngLat[] {
    const out: LngLat[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      out.push(a);
      const b = points[i + 1];
      if (!b) break;
      const d = distM(a, b);
      const k = Math.ceil(d / maxGapM);
      for (let j = 1; j < k; j++) out.push([a[0] + ((b[0] - a[0]) * j) / k, a[1] + ((b[1] - a[1]) * j) / k]);
    }
    return out;
  }

  static batches<T>(items: T[], size: number, overlap: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += size - overlap) {
      out.push(items.slice(i, i + size));
      if (i + size >= items.length) break;
    }
    return out;
  }

  async route(waypoints: LngLat[], opts: { closeLoop: boolean }): Promise<RouteResult> {
    const r = defaultConfig.routing;
    const pts = opts.closeLoop && waypoints.length >= 3 ? [...waypoints, waypoints[0]] : waypoints;
    const dense = GoogleSnapProvider.densify(pts, r.googleSnapMaxGapM);
    const polyline: LngLat[] = [];
    for (const batch of GoogleSnapProvider.batches(dense, r.googleSnapMaxPoints, r.googleSnapOverlap)) {
      const path = batch.map(([lng, lat]) => `${lat},${lng}`).join("|");
      const res = await fetch(`https://roads.googleapis.com/v1/snapToRoads?interpolate=true&path=${encodeURIComponent(path)}&key=${this.key}`);
      if (!res.ok) throw new Error(`snapToRoads failed (${res.status})`);
      const data = (await res.json()) as { snappedPoints?: { location: { latitude: number; longitude: number } }[] };
      const snapped = (data.snappedPoints ?? []).map((p) => [p.location.longitude, p.location.latitude] as LngLat);
      // drop the overlap already present
      const startAt = polyline.length ? Math.min(snapped.length, r.googleSnapOverlap) : 0;
      polyline.push(...snapped.slice(startAt));
    }
    const len = polyline.reduce((a, p, i) => (i ? a + distM(polyline[i - 1], p) : 0), 0);
    return { polyline, wayIds: polyline.map(() => -1), legs: [{ ok: polyline.length > 1, path: polyline, lengthM: len }], ok: polyline.length > 1, closed: opts.closeLoop, geometrySource: "google" };
  }
}
