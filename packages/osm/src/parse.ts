import type { LngLat, OsmFeatures, OsmNode, OsmWay } from "@apex/shared";

/** Raw Overpass JSON element (`out geom`). */
export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
  nodes?: number[];
  geometry?: ({ lat: number; lon: number } | null)[];
}

export interface OverpassResponse {
  elements: OverpassElement[];
}

export interface ParsedWay extends OsmWay {
  nodeIds?: number[];
}

/** Overpass JSON -> typed features (lng/lat order). */
export function parseOverpass(json: OverpassResponse): OsmFeatures & { ways: ParsedWay[] } {
  const ways: ParsedWay[] = [];
  const nodes: OsmNode[] = [];
  for (const el of json.elements ?? []) {
    if (el.type === "way" && el.geometry && el.geometry.length >= 2) {
      const geometry: LngLat[] = [];
      const ids: number[] = [];
      el.geometry.forEach((g, i) => {
        if (!g) return;
        geometry.push([g.lon, g.lat]);
        if (el.nodes?.[i] !== undefined) ids.push(el.nodes[i]);
      });
      if (geometry.length >= 2) ways.push({ id: el.id, tags: el.tags ?? {}, geometry, nodeIds: ids.length === geometry.length ? ids : undefined });
    } else if (el.type === "node" && el.lat !== undefined && el.lon !== undefined && el.tags) {
      nodes.push({ id: el.id, tags: el.tags, lngLat: [el.lon, el.lat] });
    }
  }
  return { ways, nodes };
}

/** Merge feature sets, deduplicating by id. */
export function mergeFeatures(...sets: (OsmFeatures | undefined)[]): OsmFeatures {
  const ways = new Map<number, OsmWay>();
  const nodes = new Map<number, OsmNode>();
  for (const s of sets) {
    s?.ways.forEach((w) => ways.set(w.id, w));
    s?.nodes.forEach((n) => nodes.set(n.id, n));
  }
  return { ways: [...ways.values()], nodes: [...nodes.values()] };
}
