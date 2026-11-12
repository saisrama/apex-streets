import type { ApexConfig, Check, Corner, LngLat, PaddockSite, PitComplex, PitTemplate, XY } from "@apex/shared";
import { fmt, mkCheck } from "../feasibility/checks";
import type { FeasCtx, RawSample } from "../feasibility/corridor";
import { brakingStart } from "../feasibility/runoff";
import type { SegmentIndex } from "../geo/spatial";
import { frame, forwardDist, indexOf, offsetPolyline } from "../track/track";
import { candidateSpans, CORNER_EXIT_EXTENSION_M, inSpan } from "./candidates";
import { gridCheck } from "./grid";
import { findPaddockSites } from "./paddock";
import { templatePenalty, TEMPLATE_INFO } from "./templates";
import { entryDecelDistance, pitTimeLoss } from "./timeLoss";

interface Window {
  spanS0: number;
  spanS1: number;
  spanLen: number;
  side: "left" | "right";
  l0: number;
  LL: number;
  entryLen: number;
  exitRoom: number;
  nextBrakeS: number;
  nextCorner: Corner | null;
  freeWidthM: number; // NaN when unknown
  gradientPct: number | null;
  template: PitTemplate;
  extUsed: number;
  partialScore: number;
  containsSF: boolean;
}

const quantile = (a: number[], q: number) => {
  if (!a.length) return NaN;
  const s = a.slice().sort((x, y) => x - y);
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))];
};

/**
 * PitPlacer.place (SPEC 8.5): ranked pit complex candidates, or an explanation of why none exists.
 */
export function placePits(ctx: FeasCtx, samples: RawSample[], trackIdx: SegmentIndex<number>): { candidates: PitComplex[]; none: string | null } {
  const { t, cfg, geo, v, world } = ctx;
  const P = cfg.pit;
  const L = t.n * t.ds;
  const wrapS = (s: number) => (t.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s)));
  const spans = candidateSpans(t, geo, cfg);
  if (spans.length === 0) {
    return { candidates: [], none: `No straight of at least ${fmt(P.laneLengthMinM - CORNER_EXIT_EXTENSION_M)} m: there is nowhere to put a ${fmt(P.laneLengthMinM)} m pit lane (${P.teams} garages x ${P.boxSpacingM} m + 2 x ${P.laneMarginM} m).` };
  }

  const samplesIn = (s0: number, len: number) => samples.filter((x) => inSpan(t, x.s, s0, len));
  const vAt = (s: number) => v[indexOf(t, wrapS(s))];
  const maxV = (s0: number, s1: number) => {
    let m = 0;
    for (let s = s0; s <= s1; s += t.ds) m = Math.max(m, vAt(s));
    return m;
  };
  const nextCornerAfter = (s: number) => (geo.corners.length ? geo.corners.reduce((b, c) => (forwardDist(t, s, c.apexS) < forwardDist(t, s, b.apexS) ? c : b), geo.corners[0]) : null);

  const best = new Map<string, Window>();
  const rejected: Window[] = [];
  for (const sp of spans) {
    const ext = Math.max(0, Math.min(CORNER_EXIT_EXTENSION_M, P.laneLengthMinM - sp.lengthM));
    const LL = Math.min(P.laneLengthComfortM, Math.max(P.laneLengthMinM, sp.lengthM));
    const nc = nextCornerAfter(sp.s1 - 1);
    const nextBrakeS = nc ? brakingStart(v, indexOf(t, nc.apexS), t.closed, Math.round(600 / t.ds)) * t.ds : sp.s1;
    for (const side of ["left", "right"] as const) {
      const startU = -ext;
      const endU = Math.max(startU, sp.lengthM - LL);
      for (let u = startU; u <= endU + 1e-6; u += P.windowStepM) {
        const l0 = wrapS(sp.s0 + u);
        const l1 = wrapS(l0 + LL);
        const entryLen = entryDecelDistance(maxV(l0 - 150, l0), P.pitSpeedKph, cfg.car.aBrakeMs2, P.entryDecelSafetyFactor);
        const exitRoom = forwardDist(t, l1, nextBrakeS) > L / 2 && t.closed ? 0 : forwardDist(t, l1, nextBrakeS);
        const inWin = samplesIn(l0, LL);
        let freeWidthM = NaN;
        if (world.hasData && inWin.length) {
          freeWidthM = quantile(inWin.map((x) => (side === "left" ? x.leftFree : x.rightFree) - x.width.m / 2), 0.1);
        }
        let gradientPct: number | null = null;
        if (ctx.z) {
          const zs = inWin.map((x) => ctx.z![x.i]);
          if (zs.length > 1) gradientPct = ((Math.max(...zs) - Math.min(...zs)) / LL) * 100;
        }
        const usedExt = u < 0 ? -u : 0;
        const template: PitTemplate = usedExt > 0 ? "corner-exit-branch" : exitRoom < P.exitMergeMinM ? "outside-merge" : "straight-side";
        const containsSF = inSpan(t, 0, l0, LL) || (t.closed && inSpan(t, L - 1e-6, l0, LL));
        const w: Window = { spanS0: sp.s0, spanS1: sp.s1, spanLen: sp.lengthM, side, l0, LL, entryLen, exitRoom, nextBrakeS, nextCorner: nc, freeWidthM, gradientPct, template, extUsed: usedExt, partialScore: 0, containsSF };
        if (Number.isFinite(freeWidthM) && freeWidthM < P.pitLaneMinWidthM) {
          rejected.push(w);
          continue;
        }
        w.partialScore = laneScore(w, cfg) * 0.4 + entryExitScore(w, cfg) * 0.2 - templatePenalty(template, cfg) + (containsSF ? 3 : 0) + Math.min(5, (exitRoom - P.exitMergeMinM) / 100);
        const key = `${sp.s0}:${side}`;
        const cur = best.get(key);
        if (!cur || w.partialScore > cur.partialScore) best.set(key, w);
      }
    }
  }

  let windows = [...best.values()];
  if (windows.length === 0 && rejected.length > 0) {
    // Monaco model: pit lane physically separated from the track, legacy exception
    const r = rejected.reduce((b, w) => (w.freeWidthM > b.freeWidthM ? w : b), rejected[0]);
    windows = [{ ...r, template: "monaco-separated" }];
  }
  if (windows.length === 0) return { candidates: [], none: "No section of the circuit can host a pit lane." };

  const candidates = windows.map((w) => buildComplex(w, ctx, samples, trackIdx));
  candidates.sort((a, b) => b.score - a.score);
  return { candidates: candidates.slice(0, P.maxCandidates), none: null };
}

function laneScore(w: Window, cfg: ApexConfig): number {
  const P = cfg.pit;
  const lenScore = w.LL >= P.laneLengthComfortM ? 100 : w.LL >= P.laneLengthMinM ? 70 + (30 * (w.LL - P.laneLengthMinM)) / (P.laneLengthComfortM - P.laneLengthMinM) : (w.LL / P.laneLengthMinM) * 60;
  const corr = !Number.isFinite(w.freeWidthM) ? 60 : w.freeWidthM >= P.lateralCorridorNeededM ? 100 : w.freeWidthM >= P.pitLaneMinWidthM ? 60 : 10;
  const g = w.gradientPct ?? 0;
  const gradPen = g > P.gradientRedPct ? 50 : g > P.gradientAmberPct ? 20 : 0;
  return Math.max(0, 0.5 * lenScore + 0.5 * corr - gradPen);
}

function entryExitScore(w: Window, cfg: ApexConfig): number {
  const P = cfg.pit;
  const entry = w.extUsed > 0 ? 75 : 100;
  let exit: number;
  if (w.exitRoom >= P.exitMergeMinM) exit = 100;
  else if (w.template === "outside-merge") exit = w.exitRoom > 0 ? 60 : 20;
  else exit = Math.max(20, (w.exitRoom / P.exitMergeMinM) * 100);
  return (entry + exit) / 2;
}

function buildComplex(w: Window, ctx: FeasCtx, samples: RawSample[], trackIdx: SegmentIndex<number>): PitComplex {
  const { t, cfg, world, geo, v } = ctx;
  const P = cfg.pit;
  const L = t.n * t.ds;
  const wrapS = (s: number) => (t.closed ? ((s % L) + L) % L : Math.max(0, Math.min(L, s)));
  const sgn = w.side === "left" ? 1 : -1;
  const inWin = samples.filter((x) => inSpan(t, x.s, w.l0, w.LL));
  const halfW = (inWin.length ? Math.max(...inWin.map((x) => x.width.m)) : 12) / 2;
  const l1 = wrapS(w.l0 + w.LL);
  const separated = w.template === "monaco-separated";
  const speedLimitKph: 80 | 60 = separated || P.boxSpacingM < 15 || (Number.isFinite(w.freeWidthM) && w.freeWidthM < P.pitLaneMinWidthM) ? 60 : 80;

  const laneCentreOff = sgn * (halfW + P.pitWallM + P.pitLaneMinWidthM / 2);
  const workingLaneWidthM = P.pitLaneMinWidthM - P.fastLaneMaxWidthM;
  const boxOff = sgn * (halfW + P.pitWallM + P.fastLaneMaxWidthM + workingLaneWidthM / 2);
  const garageFrontOff = sgn * (halfW + P.pitWallM + P.pitLaneMinWidthM);
  const garageBackOff = garageFrontOff + sgn * P.garageDepthM;
  const serviceOff = garageBackOff + sgn * P.serviceRoadM;

  // entry / exit roads
  const sc1 = wrapS(w.l0 - w.entryLen);
  const mergeEnd = w.template === "outside-merge" && w.nextCorner ? Math.max(w.exitRoom, forwardDist(t, l1, w.nextCorner.exitS) + 50) : P.exitMergeMinM;
  const sc2 = wrapS(l1 + mergeEnd);
  const entryRoad = offsetPolyline(t, unwrapNear(sc1, w.l0, L), w.l0, sgn * halfW, laneCentreOff);
  const exitRoad = offsetPolyline(t, l1, unwrapAfter(sc2, l1, L), laneCentreOff, sgn * halfW);
  const lanePoly = offsetPolyline(t, w.l0, unwrapAfter(l1, w.l0, L), laneCentreOff);

  // boxes and garage footprint
  const boxes: PitComplex["boxes"] = [];
  const firstBox = w.l0 + P.laneMarginM;
  for (let k = 0; k < P.teams; k++) {
    const s = wrapS(firstBox + (k + 0.5) * P.boxSpacingM);
    const i = indexOf(t, s);
    const { left } = frame(t, i);
    const p = t.raw[i];
    boxes.push({ team: k + 1, s, centre: t.proj.toLngLat([p[0] + left[0] * boxOff, p[1] + left[1] * boxOff]) });
  }
  const gStart = firstBox;
  const gEnd = firstBox + P.garageFrontageM;
  const front = offsetPolyline(t, gStart, gEnd, garageFrontOff);
  const back = offsetPolyline(t, gStart, gEnd, garageBackOff);
  const garageFootprint = { ring: closeRing([...front, ...back.reverse()]) };
  const svc = offsetPolyline(t, gStart, gEnd, serviceOff);
  const pitBuildingFootprint = { ring: closeRing([...offsetPolyline(t, gStart, gEnd, garageFrontOff), ...svc.reverse()]) };

  // grid
  const straightS0 = w.spanS0;
  const nc = w.nextCorner;
  const brakeS = nc ? w.nextBrakeS : w.spanS1;
  const grid = gridCheck({ t, cfg, s0: straightS0, s1: w.spanS1, brakeS, lane0: w.l0, lane1: l1, corners: geo.corners, samples });

  // paddock
  const laneSideXY: XY[] = [];
  for (let s = 0; s <= w.LL; s += 20) {
    const i = indexOf(t, wrapS(w.l0 + s));
    const { left } = frame(t, i);
    const p = t.raw[i];
    laneSideXY.push([p[0] + left[0] * serviceOff, p[1] + left[1] * serviceOff]);
  }
  const sites = world.hasData ? findPaddockSites({ world, t, cfg, laneSide: laneSideXY, trackIdx, laneSlopePct: w.gradientPct }) : [];
  const paddock: PaddockSite | null = sites[0] ?? null;

  // time loss
  let vSum = 0;
  let cnt = 0;
  const total = w.entryLen + w.LL + mergeEnd;
  for (let s = 0; s <= total; s += t.ds * 2) {
    vSum += v[indexOf(t, wrapS(sc1 + s))];
    cnt++;
  }
  const timeLoss = pitTimeLoss({ totalLengthM: total, vLocalMs: vSum / Math.max(1, cnt), limitKph: speedLimitKph, stationaryS: P.stationarySeconds, aBrake: cfg.car.aBrakeMs2, aExit: P.exitAccelMs2 });

  // checks (SPEC 8.7)
  const checks: Check[] = [];
  const span: [number, number][] = [[sc1, sc2]];
  checks.push(
    mkCheck("pit.lane.length", "pit", w.LL >= P.laneLengthComfortM ? "green" : w.LL >= P.laneLengthMinM ? "amber" : "red", [[w.l0, l1]], `Pit lane ${fmt(w.LL)} m (minimum ${fmt(P.laneLengthMinM)} m for ${P.teams} garages, comfort ${P.laneLengthComfortM} m).`, "medium", "geometry"),
  );
  if (!Number.isFinite(w.freeWidthM)) {
    checks.push(mkCheck("pit.lane.corridor", "pit", "amber", [[w.l0, l1]], "No OSM building data here: the pit-lane corridor is unverified.", "low", "OSM"));
  } else {
    const sev = separated ? "red" : w.freeWidthM >= P.lateralCorridorNeededM ? "green" : "amber";
    const msg =
      w.freeWidthM >= P.lateralCorridorNeededM
        ? `${fmt(w.freeWidthM)} m of free space beside the ${w.side === "left" ? "left" : "right"} edge: room for the lane, wall, garages and service road (${fmt(P.lateralCorridorNeededM)} m).`
        : w.freeWidthM >= P.pitLaneMinWidthM
          ? `Only ${fmt(w.freeWidthM)} m free beside the track: the pit lane fits but garages must sit elsewhere (tunnel/bridge to the paddock).`
          : `Only ${fmt(w.freeWidthM)} m free beside the track: a separated Monaco-style pit lane would be needed.`;
    checks.push(mkCheck("pit.lane.corridor", "pit", sev, [[w.l0, l1]], msg, "low", "OSM geometry (ray cast)"));
  }
  checks.push(mkCheck("pit.entry.decel", "pit", w.extUsed > 0 ? "amber" : "green", [[sc1, w.l0]], `Pit entry needs ${fmt(w.entryLen)} m to slow to ${speedLimitKph} km/h (braking distance x ${P.entryDecelSafetyFactor}).`, "medium", "speed profile"));
  const exitSev = w.exitRoom >= P.exitMergeMinM ? "green" : w.template === "outside-merge" && w.exitRoom > 0 ? "amber" : "red";
  checks.push(
    mkCheck(
      "pit.exit.merge",
      "pit",
      exitSev,
      [[l1, sc2]],
      exitSev === "green"
        ? `Exit merges ${fmt(w.exitRoom)} m before the next braking zone (minimum ${P.exitMergeMinM} m).`
        : `Only ${fmt(w.exitRoom)} m from pit exit to the next braking zone: exit must wrap around the outside of ${nc?.name ?? "the next corner"} (Jeddah template)${exitSev === "red" ? " and merges inside a braking zone" : ""}.`,
      "medium",
      "geometry",
    ),
  );
  checks.push(mkCheck("pit.racingline", "pit", "green", span, `Entry and exit roads stay on the ${w.side} side and do not cross the track.`, "medium", "geometry"));
  checks.push(mkCheck("pit.fastlane.width", "pit", "green", [[w.l0, l1]], `Fast lane ${P.fastLaneMaxWidthM} m (max ${P.fastLaneMaxWidthM} m), working lane ${fmt(workingLaneWidthM, 1)} m.`, "high", "[REG] Art. 34.4"));
  checks.push(mkCheck("pit.speedlimit", "pit", speedLimitKph === 80 ? "green" : "amber", [[w.l0, l1]], `Pit speed limit ${speedLimitKph} km/h${speedLimitKph === 60 ? ` (narrow lane; 80 km/h would save ${fmt(timeLoss.savingIfRaisedS, 1)} s per stop)` : ""}.`, "medium", "[REG] Art. 34.7"));
  checks.push(mkCheck("pit.box.spacing", "pit", P.boxSpacingM >= 15 ? "green" : P.boxSpacingM >= P.boxSpacingMinM ? "amber" : "red", [[w.l0, l1]], `${P.teams} boxes at ${P.boxSpacingM} m = ${fmt(P.garageFrontageM)} m of garage frontage.`, "medium", "[PRESS]"));
  if (paddock) {
    checks.push(
      mkCheck("pit.paddock.site", "pit", paddock.areaM2 >= cfg.paddock.compoundMinM2 ? "green" : "amber", span, `Best paddock site: ${paddock.kinds.join(" + ")}, ${fmt(paddock.areaM2 / 1000, 1)}k m2, ${fmt(paddock.distanceM)} m from the pit lane (${paddock.availability}).`, "low", "OSM landuse"),
    );
    checks.push(mkCheck("pit.paddock.access", "pit", paddock.acrossTrack ? "amber" : "green", span, paddock.acrossTrack ? "Best paddock site is across the circuit: needs a tunnel or bridge, as in Las Vegas." : "Paddock site is on the garage side of the track.", "low", "geometry"));
    if (paddock.slopePct !== null)
      checks.push(mkCheck("pit.paddock.slope", "pit", paddock.slopePct > cfg.paddock.maxSlopePct ? "amber" : "green", span, `Ground slope about ${fmt(paddock.slopePct, 1)}% (max ${cfg.paddock.maxSlopePct}%; Las Vegas built a raised plinth).`, "low", "elevation (lane proxy)"));
  } else {
    checks.push(mkCheck("pit.paddock.site", "pit", "amber", span, "No open site for a paddock found nearby: temporary build on closed streets (Monaco model), with a large logistics cost.", "low", "OSM landuse"));
  }
  const medical = [...world.areas.map((a) => ({ tags: a.tags, xy: a.ring[0] })), ...world.points.map((p) => ({ tags: p.tags, xy: p.xy }))].some(
    (f) => (f.tags.amenity === "hospital" || f.tags.amenity === "clinic" || f.tags.healthcare === "hospital") && laneSideXY.some((q) => Math.hypot(q[0] - f.xy[0], q[1] - f.xy[1]) < cfg.paddock.medicalMaxDistM),
  );
  checks.push(mkCheck("pit.medical", "pit", medical ? "green" : "amber", span, medical ? "A hospital or clinic is close to the pit lane." : "No hospital nearby in the data: plan a temporary medical centre at the paddock.", "low", "OSM amenity"));
  checks.push(...grid.checks);

  // score (SPEC 9.2: 40% lane, 20% entry/exit, 20% grid, 20% paddock, minus template penalty)
  const paddockScore = paddock ? paddock.score : 35;
  const score = Math.max(0, Math.min(100, 0.4 * laneScore(w, cfg) + 0.2 * entryExitScore(w, cfg) + 0.2 * grid.score + 0.2 * paddockScore - templatePenalty(w.template, cfg)));

  return {
    side: w.side,
    straight: { s0: w.spanS0, s1: w.spanS1 },
    template: w.template,
    entry: { sc1, entryLine: w.l0, roadPolyline: entryRoad },
    lane: { s0: w.l0, s1: l1, lengthM: w.LL, fastLaneWidthM: P.fastLaneMaxWidthM, workingLaneWidthM, wallOffsetM: halfW + P.pitWallM, polyline: lanePoly, freeWidthM: w.freeWidthM },
    boxes,
    exit: { exitLine: l1, sc2, roadPolyline: exitRoad, mergeLengthM: mergeEnd },
    speedLimitLines: { entryS: w.l0, exitS: l1 },
    garageFootprint,
    pitBuildingFootprint,
    speedLimitKph,
    paddock,
    grid,
    timeLoss,
    checks,
    score,
  };
}

const closeRing = (r: LngLat[]): LngLat[] => (r.length ? [...r, r[0]] : r);
/** Return s1 expressed >= s0 for offset polylines across the seam. */
const unwrapAfter = (s1: number, s0: number, L: number) => (s1 < s0 ? s1 + L : s1);
const unwrapNear = (s0: number, s1: number, L: number) => (s0 > s1 ? s0 - L : s0);

export { TEMPLATE_INFO };
