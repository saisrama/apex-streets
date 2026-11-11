import type { Check, Corner, Severity, XY } from "@apex/shared";
import { segmentIntersect } from "../geo/spatial";
import { kph } from "../physics/cornerSpeed";
import { frame, wrapIndex } from "../track/track";
import { flagsToRanges, fmt, mkCheck, worst } from "./checks";
import type { FeasCtx, RawSample } from "./corridor";

export interface CornerRisk {
  corner: Corner;
  risk: number;
  dFree: number;
  vInKph: number;
  brakeS: number;
  severity: Severity;
}

/** Braking point before index `entry`: walk back while speed keeps rising. */
export function brakingStart(v: number[], entry: number, closed: boolean, maxSteps: number): number {
  const n = v.length;
  let k = entry;
  for (let step = 0; step < maxSteps; step++) {
    const prev = closed ? (k - 1 + n) % n : k - 1;
    if (prev < 0) break;
    if (v[prev] > v[k] + 1e-6) k = prev;
    else break;
  }
  return k;
}

/** Run-off and safety proxies (SPEC 7.2). */
export function safetyChecks(ctx: FeasCtx, samples: RawSample[]): { checks: Check[]; risks: CornerRisk[] } {
  const { t, cfg, world, v, geo } = ctx;
  const f = cfg.feasibility;
  const checks: Check[] = [];
  const risks: CornerRisk[] = [];
  const L = t.n * t.ds;
  const aB = cfg.car.aBrakeMs2;

  for (const c of geo.corners) {
    const ei = wrapIndex(t, Math.round(c.entryS / t.ds));
    const ai = wrapIndex(t, Math.round(c.apexS / t.ds));
    const bi = brakingStart(v, ai, t.closed, Math.round(600 / t.ds));
    const vIn = v[bi];
    const dBz = (t.closed ? (((ei - bi) % t.n) + t.n) % t.n : Math.max(0, ei - bi)) * t.ds;
    const { tan } = frame(t, ei - Math.round(10 / t.ds));
    let dRay = f.runoffRayMaxM;
    let angleDeg = 0;
    if (world.hasData) {
      const hit = world.obstacles.raycast(t.raw[ei], tan, f.runoffRayMaxM);
      if (hit) {
        dRay = hit.dist;
        const seg = world.obstacles.search(
          t.raw[ei][0] + tan[0] * hit.dist - 0.5,
          t.raw[ei][1] + tan[1] * hit.dist - 0.5,
          t.raw[ei][0] + tan[0] * hit.dist + 0.5,
          t.raw[ei][1] + tan[1] * hit.dist + 0.5,
        )[0];
        if (seg) {
          const dx = seg.b[0] - seg.a[0];
          const dy = seg.b[1] - seg.a[1];
          const cos = Math.abs((dx * tan[0] + dy * tan[1]) / (Math.hypot(dx, dy) || 1));
          angleDeg = (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
        }
      }
    }
    const dFree = dBz + dRay;
    const stopDist = (vIn * vIn) / (2 * aB);
    const risk = Math.max(0, Math.min(2, stopDist / Math.max(dFree, 1)));
    let sev: Severity = risk < f.riskGreenMax ? "green" : risk <= f.riskAmberMax ? "amber" : "red";
    const headOn = world.hasData && dRay < f.runoffRayMaxM && dRay < stopDist && angleDeg > f.impactAngleAmberDeg;
    if (headOn) sev = worst(sev, "amber");
    risks.push({ corner: c, risk, dFree, vInKph: kph(vIn), brakeS: bi * t.ds, severity: sev });
    if (!world.hasData) continue;
    checks.push(
      mkCheck(
        "safety.runoff",
        "safety",
        sev,
        [[bi * t.ds, c.apexS]],
        `${c.name}: approach ${fmt(kph(vIn))} km/h, ${fmt(dFree)} m of free run-off from the braking point (risk ${fmt(risk, 2)})${headOn ? `, barrier hit at ${fmt(angleDeg)} deg` : ""}.`,
        "low",
        "OSM geometry + speed profile",
      ),
    );

    // visibility: 2D line of sight from the braking point to the apex
    const a: XY = t.raw[bi];
    const b: XY = t.raw[ai];
    const blockers = world.obstacles.search(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    if (blockers.some((o) => o.data.kind === "building" && segmentIntersect(a, b, o.a, o.b))) {
      checks.push(mkCheck("safety.visibility", "safety", "amber", [[bi * t.ds, c.apexS]], `${c.name}: buildings block the line of sight from the braking point to the apex (blind corner).`, "low", "OSM buildings"));
    }
  }

  // barrier setback: corridor should allow asphalt + 2 x 1.5 m
  if (world.hasData) {
    const need = (x: RawSample) => x.corridor < x.width.m + 2 * f.barrierSetbackEachSideM;
    if (samples.some(need)) {
      checks.push(
        mkCheck("safety.barrierSetback", "safety", "amber", flagsToRanges(samples.map(need), samples.map((x) => x.s), cfg.width.rayStepM, L), `No room for barriers and debris fencing (asphalt + 2 x ${f.barrierSetbackEachSideM} m).`, "low", "OSM geometry (ray cast)"),
      );
    }
  }

  // blind crests
  for (const cr of ctx.crests.filter((x) => x.blind)) {
    const sev: Severity = cr.radiusM < cfg.elevation.blindCrestMaxRadiusM / 2 ? "red" : "amber";
    checks.push(mkCheck("safety.blindCrest", "safety", sev, [[cr.s - 40, cr.s + 40]], `Blind crest (vertical radius about ${fmt(cr.radiusM)} m).`, "low", "elevation"));
  }
  return { checks, risks };
}
