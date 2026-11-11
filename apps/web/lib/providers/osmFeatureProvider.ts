import type { LngLat, OsmFeatures } from "@apex/shared";
import type { FeatureProvider } from "./roadProvider";

/** Overpass corridor/paddock features via our cached proxy (SPEC 4.3). */
export class OsmFeatureProvider implements FeatureProvider {
  private cache = new Map<string, Promise<OsmFeatures>>();

  private key(kind: string, path: LngLat[], r: number) {
    // coarse key: thinned path rounded to ~10 m
    const step = Math.max(1, Math.floor(path.length / 60));
    const parts: string[] = [];
    for (let i = 0; i < path.length; i += step) parts.push(`${path[i][0].toFixed(4)},${path[i][1].toFixed(4)}`);
    return `${kind}|${r}|${parts.join(";")}`;
  }

  private fetchKind(kind: "corridor" | "paddock", path: LngLat[], radiusM: number): Promise<OsmFeatures> {
    const k = this.key(kind, path, radiusM);
    const hit = this.cache.get(k);
    if (hit) return hit;
    const p = fetch("/api/overpass", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind, path: thin(path, 400), radiusM }) }).then(async (res) => {
      if (!res.ok) {
        this.cache.delete(k);
        throw new Error(`OSM ${kind} request failed (${res.status})`);
      }
      return (await res.json()) as OsmFeatures;
    });
    this.cache.set(k, p);
    return p;
  }

  corridor(path: LngLat[], radiusM: number) {
    return this.fetchKind("corridor", path, radiusM);
  }

  paddock(path: LngLat[], radiusM: number) {
    return this.fetchKind("paddock", path, radiusM);
  }
}

function thin(path: LngLat[], max: number): LngLat[] {
  if (path.length <= max) return path;
  const step = path.length / max;
  return Array.from({ length: max }, (_, i) => path[Math.floor(i * step)]);
}
