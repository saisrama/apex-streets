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
    const body = JSON.stringify({ kind, path: thin(path, 400), radiusM });
    const p = (async () => {
      let status = 0;
      // retry with backoff: the public Overpass servers are often busy
      for (const wait of [0, 4000, 10000, 20000]) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        try {
          const res = await fetch("/api/overpass", { method: "POST", headers: { "content-type": "application/json" }, body });
          if (res.ok) return (await res.json()) as OsmFeatures;
          status = res.status;
          if (status !== 502 && status !== 504 && status !== 429) break;
        } catch {
          status = 0;
        }
      }
      this.cache.delete(k);
      throw new Error(`OpenStreetMap ${kind} data unavailable (${status || "network error"})`);
    })();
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
