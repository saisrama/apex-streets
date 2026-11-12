import { defaultConfig, storedCircuitSchema, type LngLat, type Overrides, type StoredCircuit } from "@apex/shared";

/** User-authored circuit state (what we persist; SPEC 12). Never the routed polyline. */
export interface CircuitDraft {
  name: string;
  waypoints: LngLat[];
  closed: boolean;
  direction: "cw" | "ccw";
  startFinishS?: number;
  overrides: Overrides;
  pitCandidateIndex: number;
  geometrySource: "osm" | "google";
}

export const emptyDraft = (): CircuitDraft => ({
  name: "Untitled street circuit",
  waypoints: [],
  closed: false,
  direction: "cw",
  startFinishS: undefined,
  overrides: {},
  pitCandidateIndex: 0,
  geometrySource: "osm",
});

export function toStored(d: CircuitDraft, result?: StoredCircuit["result"], id = "", createdAt = new Date().toISOString()): StoredCircuit {
  return {
    id,
    name: d.name,
    createdAt,
    waypoints: d.waypoints.map(([a, b]) => [round6(a), round6(b)]),
    closed: d.closed,
    direction: d.direction,
    startFinishS: d.startFinishS ?? 0,
    overrides: d.overrides,
    pitChoice: { candidateIndex: d.pitCandidateIndex, side: "left" },
    geometrySource: d.geometrySource,
    result,
    engineVersion: defaultConfig.engineVersion,
  };
}

export function fromStored(s: StoredCircuit): CircuitDraft {
  return {
    name: s.name,
    waypoints: s.waypoints as LngLat[],
    closed: s.closed,
    direction: s.direction,
    startFinishS: s.startFinishS || undefined,
    overrides: s.overrides ?? {},
    pitCandidateIndex: s.pitChoice?.candidateIndex ?? 0,
    geometrySource: s.geometrySource,
  };
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/* ---- URL-encoded share ids (used when no database is configured) ---- */

export function encodeShareId(s: StoredCircuit): string {
  const json = JSON.stringify({ ...s, id: "" });
  const b64 = typeof btoa === "function" ? btoa(unescape(encodeURIComponent(json))) : Buffer.from(json, "utf8").toString("base64");
  return "u." + b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeShareId(id: string): StoredCircuit | null {
  if (!id.startsWith("u.")) return null;
  try {
    const b64 = id.slice(2).replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64 + "===".slice((b64.length + 3) % 4);
    const json = typeof atob === "function" ? decodeURIComponent(escape(atob(pad))) : Buffer.from(pad, "base64").toString("utf8");
    const parsed = storedCircuitSchema.safeParse({ ...JSON.parse(json), id: "" });
    return parsed.success ? { ...parsed.data, id } : null;
  } catch {
    return null;
  }
}

const LS_KEY = "apex-streets:draft:v1";
export function saveLocal(d: CircuitDraft) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(d));
  } catch {
    /* private mode */
  }
}
export function loadLocal(): CircuitDraft | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as CircuitDraft;
    if (!Array.isArray(d.waypoints)) return null;
    return { ...emptyDraft(), ...d };
  } catch {
    return null;
  }
}

export function editTokenKey(id: string) {
  return `apex-streets:edit:${id}`;
}
