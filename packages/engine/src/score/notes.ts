import type { ApexConfig, Check, Corner, Note, PitComplex, SpeedProfile, Straight } from "@apex/shared";
import { fmt, rangesLength } from "../feasibility/checks";
import type { RawSample } from "../feasibility/corridor";
import type { CornerRisk } from "../feasibility/runoff";

const SEV_IMPACT = { red: 60, amber: 30, green: 0 };

function fmtTime(s: number): string {
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return m > 0 ? `${m}:${r.toFixed(1).padStart(4, "0")}` : `${r.toFixed(1)} s`;
}

/** Plain-language notes (SPEC 9.4), ordered by impact, written like a race engineer. */
export function buildNotes(opts: {
  cfg: ApexConfig;
  lengthM: number;
  corners: Corner[];
  straights: Straight[];
  speed: SpeedProfile;
  samples: RawSample[];
  checks: Check[];
  risks: CornerRisk[];
  pit: PitComplex | null;
  pitNone: string | null;
  zones: { s0: number; s1: number; cornerNumber: number | null }[];
  hardFails: string[];
}): Note[] {
  const { cfg, corners, samples, checks, risks, pit, speed } = opts;
  const notes: Note[] = [];
  const add = (text: string, impact: number, s: [number, number], severity: Note["severity"]) => notes.push({ text, impact, s, severity });

  for (const c of checks.filter((x) => x.hardFail && x.severity === "red")) add(c.message, 100, c.sCoverage[0] ?? [0, 0], "red");
  if (opts.pitNone) add(opts.pitNone, 95, [0, 0], "red");

  // narrow slow corners: side-by-side racing
  for (const c of corners) {
    if (!["hairpin", "slow", "chicane"].includes(c.class)) continue;
    const near = samples.reduce((b, y) => (Math.abs(y.s - c.apexS) < Math.abs(b.s - c.apexS) ? y : b), samples[0]);
    if (!near) continue;
    if (near.width.m < cfg.width.greenMinM) {
      add(
        `${c.name.replace(/ (hairpin|slow|chicane)$/, "")} is a ${fmt(c.minRadiusM)} m-radius ${c.class} with only ${fmt(near.width.m, 1)} m of asphalt${near.width.confidence === "low" ? " (estimated)" : ""}. Cars cannot run side by side.`,
        45 + (cfg.width.greenMinM - near.width.m) * 3,
        [c.entryS, c.exitS],
        near.width.m < cfg.width.amberMinM ? "red" : "amber",
      );
    }
  }

  // highest-risk run-off
  const worstRisk = risks.filter((r) => r.risk > cfg.feasibility.riskAmberMax).sort((a, b) => b.risk - a.risk)[0];
  if (worstRisk) {
    add(`${worstRisk.corner.name}: cars arrive at ${fmt(worstRisk.vInKph)} km/h with ${fmt(worstRisk.dFree)} m of free run-off. Needs SAFER/TecPro barriers and a long escape road.`, 55 + worstRisk.risk * 10, [worstRisk.brakeS, worstRisk.corner.apexS], "red");
  }

  // pit lane
  if (pit) {
    const P = cfg.pit;
    if (pit.lane.lengthM < P.laneLengthComfortM) {
      add(`Pit lane is ${fmt(pit.lane.lengthM)} m, below the ${P.laneLengthComfortM} m comfort length. A stop will cost about ${fmt(pit.timeLoss.totalS)} s.`, 35, [pit.lane.s0, pit.lane.s1], "amber");
    } else {
      add(`Pit lane is ${fmt(pit.lane.lengthM)} m (${pit.template}, ${pit.side} side) at ${pit.speedLimitKph} km/h. A stop will cost about ${fmt(pit.timeLoss.totalS)} s.`, 20, [pit.lane.s0, pit.lane.s1], "green");
    }
    if (pit.paddock?.acrossTrack) add("Best paddock site is across the circuit. A tunnel is needed, as in Las Vegas.", 40, [pit.lane.s0, pit.lane.s1], "amber");
    if (!pit.paddock) add("No open land for a paddock nearby: temporary structures on closed streets, as in Monaco. Expensive and slow to build.", 42, [pit.lane.s0, pit.lane.s1], "amber");
    if (pit.grid.availableM < pit.grid.requiredM) {
      add(`Only ${fmt(pit.grid.availableM)} m from the back of the grid to the T1 braking point (${fmt(pit.grid.requiredM)} m wanted). Expect a first-corner pile-up risk.`, pit.grid.availableM < cfg.grid.amberMinM ? 58 : 38, [pit.grid.straightS0, pit.grid.straightS1], pit.grid.availableM < cfg.grid.amberMinM ? "red" : "amber");
    }
  }

  // overtaking
  if (opts.zones.length) {
    const z = opts.zones.reduce((b, x) => (x.s1 - x.s0 > b.s1 - b.s0 ? x : b), opts.zones[0]);
    const st = opts.straights.find((s) => Math.abs(s.s0 - z.s0) < 1);
    add(`The ${fmt(st?.lengthM ?? 0)} m straight into T${z.cornerNumber} is the best overtaking spot (${opts.zones.length} zone${opts.zones.length > 1 ? "s" : ""} in total).`, 25, [z.s0, z.s1], "green");
  } else if (corners.length) {
    add("No straight of 500 m or more ends in a slow corner: overtaking will be very hard.", 40, [0, 0], "amber");
  }

  // lap
  add(`Estimated pole lap ${fmtTime(speed.lapTimeS)} at an average of ${fmt(speed.meanSpeedKph)} km/h, top speed ${fmt(speed.topSpeedKph)} km/h.`, 15, [0, opts.lengthM], "green");

  // biggest remaining reds by coverage
  const reds = checks.filter((c) => c.severity === "red" && !c.hardFail && c.id !== "safety.runoff").sort((a, b) => rangesLength(b.sCoverage) - rangesLength(a.sCoverage));
  for (const c of reds.slice(0, 2)) add(c.message, SEV_IMPACT.red - 10 + Math.min(20, rangesLength(c.sCoverage) / 100), c.sCoverage[0] ?? [0, 0], "red");

  const seen = new Set<string>();
  return notes
    .sort((a, b) => b.impact - a.impact)
    .filter((n) => (seen.has(n.text) ? false : (seen.add(n.text), true)))
    .slice(0, 8);
}
