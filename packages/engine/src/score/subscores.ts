import type { ApexConfig, Check, Corner, CornerClass, ElevationStats, PitComplex, SpeedProfile, Straight, SubScores } from "@apex/shared";
import { rangesLength } from "../feasibility/checks";
import type { RawSample } from "../feasibility/corridor";
import type { CornerRisk } from "../feasibility/runoff";
import type { LogisticsResult } from "../feasibility/logistics";
import { forwardDist, type Track } from "../track/track";

export interface ScoreInputs {
  t: Track;
  cfg: ApexConfig;
  corners: Corner[];
  straights: Straight[];
  speed: SpeedProfile;
  elevation: ElevationStats;
  samples: RawSample[];
  checks: Check[];
  risks: CornerRisk[];
  pit: PitComplex | null;
  logistics: LogisticsResult;
  hasOsm: boolean;
}

const clamp = (x: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, x));

/** Plateau with linear fall-off: full marks in [a, b], zero at za / zb. */
export function plateau(x: number, za: number, a: number, b: number, zb: number): number {
  if (x >= a && x <= b) return 100;
  if (x < a) return clamp(((x - za) / (a - za)) * 100);
  return clamp(((zb - x) / (zb - b)) * 100);
}

/** Overtaking zones: straights >= 500 m followed by a slow/medium corner within 150 m of braking. */
export function overtakingZones(inp: ScoreInputs): { s0: number; s1: number; cornerNumber: number | null }[] {
  const { t, cfg, corners, straights } = inp;
  const out: { s0: number; s1: number; cornerNumber: number | null }[] = [];
  for (const st of straights) {
    if (st.lengthM < cfg.score.overtakeStraightMinM || corners.length === 0) continue;
    const next = corners.reduce((b, c) => (forwardDist(t, st.s1 - 1, c.entryS) < forwardDist(t, st.s1 - 1, b.entryS) ? c : b), corners[0]);
    const gap = forwardDist(t, st.s1 - 1, next.entryS);
    const heavy: CornerClass[] = ["slow", "medium", "hairpin", "chicane"];
    if (gap <= cfg.score.overtakeBrakeWindowM && heavy.includes(next.class)) out.push({ s0: st.s0, s1: next.apexS, cornerNumber: next.number });
  }
  return out;
}

export function computeSubscores(inp: ScoreInputs): { sub: SubScores; zones: ReturnType<typeof overtakingZones> } {
  const { cfg, corners, speed, elevation, samples, checks, risks, pit, logistics, t } = inp;
  const S = cfg.score;
  const lengthKm = (t.n * t.ds) / 1000;

  // ---- racing quality
  const zones = overtakingZones(inp);
  const zoneScore = [0, 50, 80][zones.length] ?? 100;
  const classes: CornerClass[] = ["hairpin", "slow", "medium", "fast", "chicane"];
  const counts = classes.map((cl) => {
    if (cl !== "chicane") return corners.filter((c) => c.class === cl).length;
    return new Set(corners.filter((c) => c.complexId !== undefined).map((c) => c.complexId)).size;
  });
  const total = counts.reduce((a, b) => a + b, 0);
  const entropy = total ? -counts.filter((c) => c > 0).reduce((h, c) => h + (c / total) * Math.log(c / total), 0) / Math.log(classes.length) : 0;
  let flowGood = 0;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    if (i === corners.length - 1 && !t.closed) break;
    const gap = forwardDist(t, a.exitS, b.entryS);
    if (gap >= 100 || a.class === "medium" || a.class === "fast" || b.class === "medium" || b.class === "fast") flowGood++;
  }
  const pairs = t.closed ? corners.length : Math.max(0, corners.length - 1);
  const flow = pairs ? (flowGood / pairs) * 100 : 50;
  const lapScore = plateau(speed.lapTimeS, S.lapTimeZeroMinS, S.lapTimeFullMinS, S.lapTimeFullMaxS, S.lapTimeZeroMaxS);
  const loss = pit?.timeLoss.totalS;
  const strategy = loss === undefined ? 0 : loss <= cfg.pit.strategyFullMarksLossS ? 100 : clamp(100 * (1 - (loss - cfg.pit.strategyFullMarksLossS) / (cfg.pit.strategyZeroMarksLossS - cfg.pit.strategyFullMarksLossS)));
  const racing = (zoneScore + entropy * 100 + flow + lapScore + strategy) / 5;

  // ---- driver challenge
  const n = corners.length;
  const countScore = n >= S.cornerCountFullMin && n <= S.cornerCountFullMax ? 100 : clamp(100 - 10 * (n < S.cornerCountFullMin ? S.cornerCountFullMin - n : n - S.cornerCountFullMax));
  const elevScore = elevation.available ? clamp(((elevation.maxM - elevation.minM) / S.elevationRangeFullM) * 100) : 50;
  const wallShare = inp.hasOsm && samples.length ? samples.filter((x) => Math.min(x.leftFree, x.rightFree) - x.width.m / 2 <= S.wallCloseM).length / samples.length : null;
  const wallScore = wallShare === null ? 50 : clamp(wallShare * 200);
  const fastCount = corners.filter((c) => c.class === "fast").length + new Set(corners.filter((c) => c.complexId !== undefined).map((c) => c.complexId)).size;
  const challenge = (countScore + elevScore + wallScore + clamp(fastCount * 20)) / 4;

  // ---- spectacle
  const spectacle = inp.hasOsm ? clamp((logistics.spectacleFeatures / Math.max(lengthKm, 0.5) / S.spectacleFullPerKm) * 100) : 40;

  // ---- safety
  const riskScore = risks.length ? (risks.reduce((a, r) => a + (1 - Math.min(1, r.risk)), 0) / risks.length) * 100 : 70;
  const crestPen = elevation.crests.filter((c) => c.blind).length * 10;
  const tunnelPen = checks.some((c) => c.id === "road.tunnel") ? 5 : 0;
  const gridWidthPen = pit && Number.isFinite(pit.grid.minWidthM) && pit.grid.minWidthM < cfg.grid.gridWidthM ? 10 : 0;
  const setback = checks.filter((c) => c.id === "safety.barrierSetback");
  const setbackPen = Math.min(20, (rangesLength(setback.flatMap((c) => c.sCoverage)) / Math.max(1, t.n * t.ds)) * 40);
  const safety = clamp(riskScore - crestPen - tunnelPen - gridWidthPen - setbackPen);

  // ---- feasibility: 100 minus weighted severity per km-equivalent
  let pen = 0;
  for (const c of checks) {
    if (c.category !== "road" && c.category !== "circuit") continue;
    if (c.severity === "green") continue;
    const km = Math.max(1, rangesLength(c.sCoverage) / 1000);
    pen += (c.severity === "red" ? S.feasibilityRedPenalty : S.feasibilityAmberPenalty) * km * (c.confidence === "low" ? 0.5 : 1);
  }
  const feasibility = clamp(100 - pen);

  // ---- pit and start
  const pitStart = pit ? pit.score : 0;

  // ---- spectators and logistics
  const areaScore = inp.hasOsm ? clamp((logistics.spectatorAreaM2 / Math.max(lengthKm, 0.5) / S.spectatorAreaFullM2PerKm) * 100) : 50;
  const disruption = clamp(100 - logistics.arterialShare * 100);
  const conflicts = clamp(100 - logistics.conflicts * 15);
  const spectators = (areaScore + disruption + conflicts) / 3;

  return { sub: { racing, challenge, spectacle, safety, feasibility, pitStart, spectators }, zones };
}
