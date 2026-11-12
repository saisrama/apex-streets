/**
 * Calibration run (SPEC 13.3): builds each reference circuit from OSM, runs the full pipeline and
 * prints computed vs official numbers. Overpass responses are cached in calibration/.cache so the
 * run is reproducible offline once the data is fetched.
 *
 *   pnpm calibrate            (all circuits)
 *   pnpm calibrate monaco     (one circuit)
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { analyse } from "@apex/engine";
import { clipToCorridor, corridorQuery, distM, paddockQuery, parseOverpass, RoadGraph, roadsQuery, type OverpassResponse } from "@apex/osm";
import type { AnalysisResult, LngLat, OsmFeatures, OsmWay } from "@apex/shared";

const here = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(here, ".cache");
const OVERPASS = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
fs.mkdirSync(CACHE, { recursive: true });

interface Ref {
  id: string;
  name: string;
  lengthM: number;
  turns: number;
  longestStraightM: number | null;
  poleLapS: number;
  pitLaneLengthM: number | null;
  pitSpeedKph: number;
  garages: number;
  geometry: { type: "waypoints"; waypoints: LngLat[]; direction: "cw" | "ccw"; links?: LngLat[][] } | { type: "raceway"; bbox: [number, number, number, number]; direction: "cw" | "ccw" };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Overpass with on-disk cache and exponential backoff (the public server asks for it). */
async function overpass(key: string, query: string, tries = 6): Promise<OverpassResponse> {
  const file = path.join(CACHE, `${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  let wait = 5000;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(OVERPASS, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "ApexStreets/0.1 (calibration)", accept: "application/json" },
        body: "data=" + encodeURIComponent(query),
        signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) {
        const json = (await res.json()) as OverpassResponse;
        fs.writeFileSync(file, JSON.stringify(json));
        return json;
      }
      console.warn(`  overpass ${res.status}, retry in ${wait / 1000}s`);
    } catch (e) {
      console.warn(`  overpass error ${String(e)}, retry in ${wait / 1000}s`);
    }
    await sleep(wait);
    wait *= 2;
  }
  throw new Error("Overpass unavailable");
}

function bboxOf(points: LngLat[], padDeg: number) {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { w: Math.min(...xs) - padDeg, e: Math.max(...xs) + padDeg, s: Math.min(...ys) - padDeg, n: Math.max(...ys) + padDeg };
}

/** Chain raceway ways into one loop: walk from the longest way, always taking the straightest unused continuation. */
function racewayLoop(ways: OsmWay[]): LngLat[] {
  const key = (p: LngLat) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
  const track = ways.filter((w) => w.tags.highway === "raceway" && !["pit_lane", "pitlane"].includes(w.tags.raceway ?? "") && !/pit/i.test(`${w.tags.name ?? ""} ${w.tags["name:en"] ?? ""}`) && w.tags.area !== "yes");
  const byNode = new Map<string, { w: OsmWay; atStart: boolean }[]>();
  for (const w of track) {
    for (const [p, atStart] of [[w.geometry[0], true], [w.geometry[w.geometry.length - 1], false]] as [LngLat, boolean][]) {
      const k = key(p);
      if (!byNode.has(k)) byNode.set(k, []);
      byNode.get(k)!.push({ w, atStart });
    }
  }
  const len = (w: OsmWay) => w.geometry.reduce((a, p, i) => (i ? a + distM(w.geometry[i - 1], p) : 0), 0);
  const start = track.slice().sort((a, b) => len(b) - len(a))[0];
  if (!start) return [];
  const used = new Set<number>([start.id]);
  const out: LngLat[] = [...start.geometry];
  const head = (a: LngLat, b: LngLat) => Math.atan2(b[1] - a[1], (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180));
  for (let guard = 0; guard < 2000; guard++) {
    const end = out[out.length - 1];
    if (out.length > 3 && key(end) === key(out[0])) break;
    const h0 = head(out[out.length - 2], end);
    const cands = (byNode.get(key(end)) ?? []).filter((c) => !used.has(c.w.id));
    if (!cands.length) break;
    let best = cands[0];
    let bestTurn = Infinity;
    for (const c of cands) {
      const g = c.atStart ? c.w.geometry : c.w.geometry.slice().reverse();
      let d = Math.abs(head(g[0], g[1]) - h0);
      if (d > Math.PI) d = 2 * Math.PI - d;
      if (d < bestTurn) {
        bestTurn = d;
        best = c;
      }
    }
    used.add(best.w.id);
    const g = best.atStart ? best.w.geometry : best.w.geometry.slice().reverse();
    out.push(...g.slice(1));
  }
  if (out.length > 1 && key(out[0]) === key(out[out.length - 1])) out.pop();
  return out;
}

async function buildCircuit(ref: Ref): Promise<{ centerline: LngLat[]; features?: OsmFeatures; paddock?: OsmFeatures; note: string }> {
  let centerline: LngLat[];
  let note = "";
  // the ways used to build the geometry always go to the engine (names, widths, layers),
  // even when the corridor query is unavailable
  let baseWays: OsmWay[] = [];
  if (ref.geometry.type === "waypoints") {
    const b = bboxOf(ref.geometry.waypoints, 0.006);
    const roads = parseOverpass(await overpass(`${ref.id}-roads`, roadsQuery(b)));
    // dedicated circuit roads (pit straights, paddock roads) often exist only as highway=raceway
    try {
      const rq = `[out:json][timeout:90];way["highway"="raceway"](${b.s},${b.w},${b.n},${b.e});out geom;`;
      const rw = parseOverpass(await overpass(`${ref.id}-raceway`, rq, 3)).ways;
      roads.ways.push(...rw.filter((w) => !["pit_lane", "pitlane"].includes(w.tags.raceway ?? "") && !/pit/i.test(`${w.tags.name ?? ""} ${w.tags["name:en"] ?? ""}`)));
    } catch {
      note += "no raceway ways; ";
    }
    // documented patches for OSM topology gaps (see real_circuits.yaml `links`)
    (ref.geometry.links ?? []).forEach((l, i) => roads.ways.push({ id: -1 - i, tags: { highway: "unclassified", note: "calibration link" }, geometry: l }));
    if (ref.geometry.links?.length) note += `${ref.geometry.links.length} OSM gap link(s); `;
    const g = new RoadGraph();
    g.addWays(roads.ways);
    const r = g.route(ref.geometry.waypoints, { closeLoop: true });
    if (!r.ok) note += "some legs failed to route; ";
    centerline = r.polyline;
    baseWays = roads.ways;
  } else {
    const [w, s, e, n] = ref.geometry.bbox;
    const q = `[out:json][timeout:90];way["highway"="raceway"](${s},${w},${n},${e});out geom;`;
    const data = parseOverpass(await overpass(`${ref.id}-raceway`, q));
    centerline = racewayLoop(data.ways);
    baseWays = data.ways;
    note += `raceway loop from ${data.ways.length} ways; `;
  }
  let features: OsmFeatures = clipToCorridor({ ways: baseWays, nodes: [] }, centerline, 120);
  let paddock: OsmFeatures | undefined;
  try {
    const corr = clipToCorridor(parseOverpass(await overpass(`${ref.id}-corridor`, corridorQuery(centerline, 120), 4)), centerline, 120);
    features = { ways: [...features.ways, ...corr.ways], nodes: corr.nodes };
    if (corr.ways.length === 0) note += "corridor query returned no features; ";
  } catch {
    note += "no corridor features (Overpass unavailable), road tags only; ";
  }
  try {
    paddock = clipToCorridor(parseOverpass(await overpass(`${ref.id}-paddock`, paddockQuery(centerline, 400), 4)), centerline, 400);
  } catch {
    note += "no paddock features (Overpass unavailable); ";
  }
  return { centerline, features, paddock, note };
}

interface Row {
  id: string;
  name: string;
  ok: boolean;
  note: string;
  lengthM?: number;
  officialLengthM: number;
  lengthErrPct?: number;
  turns?: number;
  officialTurns: number;
  lapS?: number;
  poleLapS: number;
  lapErrPct?: number;
  longestStraightM?: number;
  pitLaneM?: number | null;
  pitLossS?: number | null;
  paddock?: string | null;
  total?: number;
  grade?: string;
  verdict?: string;
  hardFails?: string[];
  subscores?: AnalysisResult["score"]["subscores"];
  hasFeatures?: boolean;
  pass?: { length: boolean; turns: boolean; lap: boolean; score: boolean; feasible: boolean };
}

async function main() {
  const refs = (YAML.parse(fs.readFileSync(path.join(here, "real_circuits.yaml"), "utf8")) as { circuits: Ref[] }).circuits;
  const only = process.argv[2];
  const rows: Row[] = [];
  for (const ref of refs.filter((r) => !only || r.id === only)) {
    console.log(`\n== ${ref.name}`);
    const row: Row = { id: ref.id, name: ref.name, ok: false, note: "", officialLengthM: ref.lengthM, officialTurns: ref.turns, poleLapS: ref.poleLapS };
    try {
      const c = await buildCircuit(ref);
      row.note = c.note;
      if (c.centerline.length < 10) throw new Error("could not build a loop from OSM");
      const r = analyse({ centerline: c.centerline, closed: true, direction: ref.geometry.direction, features: c.features, paddockFeatures: c.paddock });
      const pit = r.pitCandidates[0];
      Object.assign(row, {
        ok: true,
        lengthM: Math.round(r.geometry.lengthM),
        lengthErrPct: ((r.geometry.lengthM - ref.lengthM) / ref.lengthM) * 100,
        turns: r.geometry.turnCount,
        lapS: Math.round(r.speed.lapTimeS * 100) / 100,
        lapErrPct: ((r.speed.lapTimeS - ref.poleLapS) / ref.poleLapS) * 100,
        longestStraightM: Math.round(r.geometry.longestStraightM),
        pitLaneM: pit ? Math.round(pit.lane.lengthM) : null,
        pitLossS: pit ? Math.round(pit.timeLoss.totalS * 10) / 10 : null,
        paddock: pit?.paddock ? `${pit.paddock.kinds.join("+")} ${Math.round(pit.paddock.areaM2)} m2 @ ${Math.round(pit.paddock.distanceM)} m` : null,
        total: Math.round(r.score.total * 10) / 10,
        grade: r.score.grade,
        verdict: r.score.verdict,
        hardFails: r.score.hardFails,
        subscores: Object.fromEntries(Object.entries(r.score.subscores).map(([k, v]) => [k, Math.round(v * 10) / 10])) as unknown as Row["subscores"],
        hasFeatures: !!c.features,
      } satisfies Partial<Row>);
      row.pass = {
        length: Math.abs(row.lengthErrPct!) <= 2,
        turns: Math.abs(row.turns! - ref.turns) <= 3,
        lap: Math.abs(row.lapErrPct!) <= 8,
        score: (row.total ?? 0) >= 65,
        feasible: row.verdict !== "Not feasible",
      };
    } catch (e) {
      row.note += String((e as Error).message ?? e);
    }
    rows.push(row);
    console.log(JSON.stringify(row, null, 1));
  }

  // merge with previous results so single-circuit runs keep the others
  const resultsFile = path.join(here, "results.json");
  const prev: Row[] = fs.existsSync(resultsFile) ? JSON.parse(fs.readFileSync(resultsFile, "utf8")) : [];
  const merged = refs.map((r) => rows.find((x) => x.id === r.id) ?? prev.find((x) => x.id === r.id) ?? { id: r.id, name: r.name, ok: false, note: "not run", officialLengthM: r.lengthM, officialTurns: r.turns, poleLapS: r.poleLapS });
  fs.writeFileSync(resultsFile, JSON.stringify(merged, null, 2));
  // compare dropdown data for the web app
  const web = merged.map((r) => ({ name: r.name, total: r.ok ? (r.total ?? null) : null, grade: r.grade ?? null, verdict: r.verdict ?? null, subscores: r.ok ? (r.subscores ?? null) : null }));
  fs.writeFileSync(path.join(here, "../apps/web/lib/realCircuits.json"), JSON.stringify(web, null, 2));

  console.log("\nid          len(m)  off    err%   T  offT  lap(s) pole   err%  score grade verdict");
  for (const r of merged) {
    if (!r.ok) {
      console.log(`${r.id.padEnd(11)} -- ${r.note}`);
      continue;
    }
    console.log(
      `${r.id.padEnd(11)} ${String(r.lengthM).padStart(6)} ${String(r.officialLengthM).padStart(6)} ${r.lengthErrPct!.toFixed(1).padStart(6)} ${String(r.turns).padStart(3)} ${String(r.officialTurns).padStart(4)} ${r.lapS!.toFixed(1).padStart(6)} ${r.poleLapS.toFixed(1).padStart(6)} ${r.lapErrPct!.toFixed(1).padStart(6)} ${String(r.total).padStart(6)} ${String(r.grade).padStart(4)}  ${r.verdict}`,
    );
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
