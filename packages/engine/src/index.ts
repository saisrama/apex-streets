import {
  defaultConfig,
  type AnalyseInput,
  type AnalysisResult,
  type ApexConfig,
  type Check,
  type Corner,
  type LngLat,
  type Sample,
  type Severity,
  type XY,
} from "@apex/shared";
import { flagsToRanges, fmt, inRanges, mkCheck, worst } from "./feasibility/checks";
import { buildSamples, type FeasCtx } from "./feasibility/corridor";
import { buildTrackIndex, roadChecks } from "./feasibility/hazards";
import { logisticsChecks } from "./feasibility/logistics";
import { safetyChecks } from "./feasibility/runoff";
import { buildWorld } from "./feasibility/world";
import { centroid, makeProjection } from "./geo/project";
import { cumulative, interpAt, polylineLength, resample } from "./geo/resample";
import { kph } from "./physics/cornerSpeed";
import { speedProfile } from "./physics/speedProfile";
import { placePits } from "./pit/placer";
import { grade, totalScore, verdict } from "./score/aggregate";
import { buildNotes } from "./score/notes";
import { computeSubscores } from "./score/subscores";
import { elevationStats, NO_ELEVATION } from "./track/elevation";
import { analyseTrackGeometry } from "./track/geometry";
import { buildTrackXY, orientation, rotateTrack } from "./track/track";

export { defaultConfig };
export * from "./physics/cornerSpeed";
export { speedProfile } from "./physics/speedProfile";
export { lapTime, cumulativeTime } from "./physics/lapTime";
export { pitLaneTime, entryDecelDistance, exitAccelDistance, pitTimeLoss } from "./pit/timeLoss";
export { gridRequirement } from "./pit/grid";
export { widthFromTags, parseWidth, widthSeverity } from "./feasibility/width";
export { classifySurface } from "./feasibility/surface";
export { TEMPLATE_INFO } from "./pit/templates";
export { makeProjection, haversineM, centroid } from "./geo/project";
export { buildTrack, buildTrackXY } from "./track/track";
export { analyseTrackGeometry } from "./track/geometry";
export { grade, verdict, totalScore } from "./score/aggregate";

export const ENGINE_VERSION = defaultConfig.engineVersion;

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/**
 * Points every `stepM` along the centerline as drawn (closing segment included for loops).
 * The caller samples elevation at these points and passes the values back as `elevation`.
 */
export function elevationSamplePoints(centerline: LngLat[], closed: boolean, stepM = defaultConfig.elevation.sampleStepM): LngLat[] {
  if (centerline.length < 2) return [];
  const proj = makeProjection(centroid(centerline));
  const xy = centerline.map((p) => proj.toXY(p));
  const { pts } = resample(xy, stepM, closed);
  return pts.map((p) => proj.toLngLat(p));
}

/** Uniformly spaced points along a path (playback / coverage scans). */
export function samplePath(path: LngLat[], closed: boolean, stepM: number): { points: LngLat[]; stepM: number } {
  if (path.length < 2) return { points: path.slice(), stepM };
  const proj = makeProjection(centroid(path));
  const { pts, ds } = resample(
    path.map((p) => proj.toXY(p)),
    stepM,
    closed,
  );
  return { points: pts.map((p) => proj.toLngLat(p)), stepM: ds };
}

/** Engine entry point: plain data in, plain data out (SPEC Section 0 rule 2). */
export function analyse(input: AnalyseInput, cfg: ApexConfig = defaultConfig): AnalysisResult {
  const timings: Record<string, number> = {};
  let t0 = now();
  const lap = (k: string) => {
    const t1 = now();
    timings[k] = Math.round((t1 - t0) * 10) / 10;
    t0 = t1;
  };
  if (input.centerline.length < 2) throw new Error("Need at least two points");
  const closed = input.closed;
  const proj = makeProjection(centroid(input.centerline));
  let xy: XY[] = input.centerline.map((p) => proj.toXY(p));
  const rawLength = polylineLength(xy, closed);
  if (rawLength < 20) throw new Error("Path is too short to analyse");

  // direction: reverse the drawn path when the requested orientation differs
  let reversed = false;
  if (closed && (input.direction === "cw" || input.direction === "ccw") && orientation(xy) !== input.direction) {
    xy = xy.slice().reverse();
    reversed = true;
  }

  let track = buildTrackXY(xy, closed, cfg, proj);
  lap("resample");

  // default start/finish: middle of the longest straight
  let sf = input.startFinishS;
  if (sf === undefined || !Number.isFinite(sf) || !closed) {
    if (closed) {
      const g0 = analyseTrackGeometry(track, cfg);
      const longest = g0.straights.reduce<(typeof g0.straights)[number] | null>((b, s) => (!b || s.lengthM > b.lengthM ? s : b), null);
      sf = longest ? (longest.s0 + longest.lengthM / 2) % (track.n * track.ds) : 0;
    } else sf = 0;
  }
  const L = track.n * track.ds;
  sf = ((sf % L) + L) % L;
  const shift = Math.round(sf / track.ds) % track.n;
  track = rotateTrack(track, shift);
  sf = shift * track.ds;

  // OSM world
  const world = buildWorld(mergeFeatures(input), proj);
  lap("world");

  // geometry with street names
  const named = (c: Corner) => {
    const i = Math.round(c.apexS / track.ds) % track.n;
    return world.roads.nearest(track.raw[i], cfg.geometry.nameSearchRadiusM, (r) => !!r.name)?.data.name;
  };
  const geo = analyseTrackGeometry(track, cfg, named);
  lap("geometry");

  const speed = speedProfile(track.kappa, track.ds, closed, cfg.car);
  lap("speed");

  // elevation: values were sampled along the drawn path (before reversal/rotation)
  let z: number[] | null = null;
  let gradientPct: number[] | null = null;
  let elevation = NO_ELEVATION;
  if (input.elevation && input.elevation.values.length >= 2) {
    const ev = input.elevation;
    const drawnLen = ev.stepM * (closed ? ev.values.length : ev.values.length - 1);
    const zRaw = track.raw.map((_, i) => {
      const sOriented = (((shift + i) * track.ds) % L) * (drawnLen / L);
      const sDrawn = reversed ? (closed ? (drawnLen - sOriented) % drawnLen : drawnLen - sOriented) : sOriented;
      return interpAt(ev.values, ev.stepM, sDrawn, closed);
    });
    const e = elevationStats(zRaw, track.ds, closed, cfg);
    z = e.z;
    gradientPct = e.gradientPct;
    elevation = e.stats;
  }
  lap("elevation");

  // feasibility
  const ctx: FeasCtx = { t: track, cfg, geo, v: speed.vMs, z, gradientPct, crests: elevation.crests, world, overrides: input.overrides ?? {} };
  const rawSamples = buildSamples(ctx);
  const trackIdx = buildTrackIndex(track);
  const checks: Check[] = [];
  checks.push(...circuitChecks(track.n * track.ds, geo.longestStraightM, closed, cfg));
  checks.push(...roadChecks(ctx, rawSamples, trackIdx));
  const safety = safetyChecks(ctx, rawSamples);
  checks.push(...safety.checks);
  const logistics = logisticsChecks(ctx, rawSamples, trackIdx, input);
  checks.push(...logistics.checks);
  lap("feasibility");

  // pit, grid, paddock
  let pitCandidates: AnalysisResult["pitCandidates"] = [];
  let pitNone: string | null = null;
  if (closed) {
    const p = placePits(ctx, rawSamples, trackIdx);
    pitCandidates = p.candidates;
    pitNone = p.none;
    if (pitNone) checks.push(mkCheck("pit.none", "pit", "red", [[0, 0]], pitNone, "medium", "geometry", { hardFail: true }));
  }
  const pitIdx = Math.min(Math.max(0, input.pitCandidateIndex ?? 0), Math.max(0, pitCandidates.length - 1));
  const pit = pitCandidates[pitIdx] ?? null;
  const allChecks = pit ? [...checks, ...pit.checks] : checks;
  lap("pit");

  // score
  const { sub, zones } = computeSubscores({ t: track, cfg, corners: geo.corners, straights: geo.straights, speed, elevation, samples: rawSamples, checks: allChecks, risks: safety.risks, pit, logistics, hasOsm: world.hasData });
  const total = totalScore(sub, cfg);
  const v = verdict(allChecks, sub.pitStart, cfg);
  const notes = buildNotes({ cfg, lengthM: track.n * track.ds, corners: geo.corners, straights: geo.straights, speed, samples: rawSamples, checks: allChecks, risks: safety.risks, pit, pitNone, zones, hardFails: v.hardFails });
  lap("score");

  // per-sample severity for the map overlay (worst road/safety/circuit check covering each sample)
  const colouring = checks.filter((c) => c.category === "road" || c.category === "safety" || c.category === "circuit");
  const samples: Sample[] = rawSamples.map((x) => {
    let sev: Severity = "green";
    for (const c of colouring) if (c.severity !== "green" && c.sCoverage[0]?.[1] !== c.sCoverage[0]?.[0] && inRanges(x.s, c.sCoverage)) sev = worst(sev, c.severity);
    return {
      s: x.s,
      lngLat: proj.toLngLat(x.xy),
      widthM: x.width.m,
      widthConfidence: x.width.confidence,
      widthSource: x.width.source,
      corridorM: x.corridor,
      leftFreeM: x.leftFree,
      rightFreeM: x.rightFree,
      roadName: x.road?.name,
      highway: x.road?.highway,
      severity: sev,
    };
  });

  const s = track.raw.map((_, i) => i * track.ds);
  return {
    engineVersion: cfg.engineVersion,
    closed,
    path: track.raw.map((p) => proj.toLngLat(p)),
    startFinishS: sf,
    geometry: {
      lengthM: track.lengthM,
      corners: geo.corners,
      straights: geo.straights,
      kinks: geo.kinks,
      turnCount: geo.turnCount,
      leftRightCounts: geo.leftRightCounts,
      longestStraightM: geo.longestStraightM,
      meanSpeedEstimate: speed.meanSpeedKph,
      elevation,
      sampleDs: track.ds,
      s,
      kappa: track.kappa,
    },
    speed,
    elevationProfile: z ? { s, z } : null,
    samples,
    checks: allChecks,
    pitCandidates,
    pitNone,
    score: { subscores: sub, total, grade: grade(total, cfg), verdict: v.verdict, hardFails: v.hardFails, notes, overtakingZones: zones },
    timingsMs: timings,
  };
}

function mergeFeatures(input: AnalyseInput) {
  if (!input.features && !input.paddockFeatures) return undefined;
  return {
    ways: [...(input.features?.ways ?? []), ...(input.paddockFeatures?.ways ?? [])],
    nodes: [...(input.features?.nodes ?? []), ...(input.paddockFeatures?.nodes ?? [])],
  };
}

function circuitChecks(lengthM: number, longestStraightM: number, closed: boolean, cfg: ApexConfig): Check[] {
  const c = cfg.circuit;
  const out: Check[] = [];
  if (!closed) {
    out.push(mkCheck("circuit.closed", "circuit", "amber", [[0, lengthM]], "The loop is not closed yet: close it to run the pit, grid and score checks.", "high", "derived"));
    return out;
  }
  const km = fmt(lengthM / 1000, 2);
  if (lengthM < c.lengthHardMinM || lengthM > c.lengthHardMaxM) {
    out.push(mkCheck("circuit.length", "circuit", "red", [[0, lengthM]], `Lap length ${km} km is outside ${c.lengthHardMinM / 1000}-${c.lengthHardMaxM / 1000} km.`, "high", "[PRESS] Grade 1 guidance", { hardFail: true }));
  } else if (lengthM < c.lengthMinM || lengthM > c.lengthMaxM) {
    out.push(mkCheck("circuit.length", "circuit", "amber", [[0, lengthM]], `Lap length ${km} km is outside the ${c.lengthMinM / 1000}-${c.lengthMaxM / 1000} km Grade 1 guidance (street exception needed).`, "high", "[PRESS] Grade 1 guidance"));
  } else {
    out.push(mkCheck("circuit.length", "circuit", "green", [[0, lengthM]], `Lap length ${km} km is within Grade 1 guidance.`, "high", "[PRESS] Grade 1 guidance"));
  }
  if (longestStraightM > c.longestStraightMaxM) {
    out.push(mkCheck("circuit.longestStraight", "circuit", "red", [[0, 0]], `Longest straight ${fmt(longestStraightM)} m exceeds ${c.longestStraightMaxM} m.`, "medium", "[PRESS]"));
  }
  return out;
}

export { flagsToRanges, kph, cumulative };
export type { AnalysisResult };
