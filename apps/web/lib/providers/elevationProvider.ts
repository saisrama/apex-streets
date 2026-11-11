import type { LngLat } from "@apex/shared";
import type { ElevationProvider } from "./roadProvider";

/** Elevation through our server route (Google Elevation with the server key, or Open-Meteo). */
export class ServerElevationProvider implements ElevationProvider {
  source = "unknown";

  async sample(points: LngLat[]): Promise<number[]> {
    const out: number[] = [];
    // keep requests modest; the server batches again for the upstream API
    for (let i = 0; i < points.length; i += 1500) {
      const chunk = points.slice(i, i + 1500);
      const res = await fetch("/api/elevation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ points: chunk }) });
      if (!res.ok) throw new Error(`Elevation request failed (${res.status})`);
      const data = (await res.json()) as { values: number[]; source: string };
      this.source = data.source;
      out.push(...data.values);
    }
    return out;
  }
}
