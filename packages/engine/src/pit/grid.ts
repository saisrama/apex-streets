import type { ApexConfig, Check, Corner, GridCheck } from "@apex/shared";
import { fmt, mkCheck } from "../feasibility/checks";
import type { RawSample } from "../feasibility/corridor";
import { forwardDist, type Track } from "../track/track";

/** Grid length = slots x spacing: 22 x 8 = 176 m. Required straight = grid + 250 m to T1 = 426 m. */
export function gridRequirement(cfg: ApexConfig): { gridLengthM: number; requiredM: number } {
  const gridLengthM = cfg.grid.gridSlots * cfg.grid.gridSlotSpacingM;
  return { gridLengthM, requiredM: gridLengthM + cfg.grid.startToT1PreferredM };
}

/**
 * Start-grid check (SPEC 8.4) for a straight [s0, s1] ending at the braking point `brakeS` of the
 * next corner. The start line is placed inside [lane0, lane1] when possible.
 */
export function gridCheck(opts: {
  t: Track;
  cfg: ApexConfig;
  s0: number;
  s1: number;
  brakeS: number;
  lane0: number;
  lane1: number;
  corners: Corner[];
  samples: RawSample[];
}): GridCheck {
  const { t, cfg, s0, s1, brakeS, corners, samples } = opts;
  const { gridLengthM, requiredM } = gridRequirement(cfg);
  const availableM = Math.max(0, forwardDist(t, s0, brakeS));
  // place the start line as far forward as the grid allows, but inside the pit-lane span
  const u0 = forwardDist(t, s0, opts.lane0);
  const u1 = forwardDist(t, s0, opts.lane1);
  const u = Math.max(Math.min(u0, u1), Math.min(Math.max(u0, u1), gridLengthM));
  const L = t.n * t.ds;
  const startLineS = t.closed ? (((s0 + u) % L) + L) % L : s0 + u;

  // width from the back of the grid to the first corner
  const inSpan = (s: number) => forwardDist(t, s0, s) <= forwardDist(t, s0, s1);
  const spanSamples = samples.filter((x) => inSpan(x.s));
  const minWidthM = spanSamples.length ? Math.min(...spanSamples.map((x) => x.width.m)) : NaN;
  const widthConf = spanSamples.some((x) => x.width.confidence === "low") ? "low" : "medium";

  // first counted corner after the straight
  const t1c = corners.length ? corners.reduce((best, c) => (forwardDist(t, s1 - 1, c.apexS) < forwardDist(t, s1 - 1, best.apexS) ? c : best), corners[0]) : null;
  const t1 = t1c
    ? (() => {
        const ok = t1c.headingChangeDeg >= cfg.grid.t1MinDeg && t1c.minRadiusM < cfg.grid.t1MaxRadiusM;
        const note = ok
          ? `T1 turns ${fmt(t1c.headingChangeDeg)} deg at ${fmt(t1c.minRadiusM)} m radius.`
          : t1c.headingChangeDeg < cfg.grid.t1MinDeg
            ? `First corner is a flat kink (${fmt(t1c.headingChangeDeg)} deg): the field arrives at the next corner still bunched.`
            : `First corner radius ${fmt(t1c.minRadiusM)} m is over ${cfg.grid.t1MaxRadiusM} m.`;
        return { number: t1c.number, headingChangeDeg: t1c.headingChangeDeg, minRadiusM: t1c.minRadiusM, ok, note };
      })()
    : null;
  const poleSide: "left" | "right" = t1c?.direction === "L" ? "left" : "right";

  const checks: Check[] = [];
  const lenSev = availableM >= requiredM ? "green" : availableM >= cfg.grid.amberMinM ? "amber" : "red";
  checks.push(
    mkCheck(
      "grid.length",
      "grid",
      lenSev,
      [[s0, brakeS]],
      `Grid needs ${fmt(gridLengthM)} m + ${cfg.grid.startToT1PreferredM} m to the first corner = ${fmt(requiredM)} m; ${fmt(availableM)} m available${lenSev === "amber" ? " (compact grid, first-corner pile-up risk)" : lenSev === "red" ? " (too short)" : ""}.`,
      "medium",
      "geometry",
    ),
  );
  if (Number.isFinite(minWidthM)) {
    const wSev = minWidthM >= cfg.grid.gridWidthM ? "green" : minWidthM >= cfg.grid.gridWidthRedM ? "amber" : "red";
    checks.push(mkCheck("grid.width", "grid", wSev, [[s0, s1]], `Asphalt at the grid is at least ${fmt(minWidthM, 1)} m (rule: ${cfg.grid.gridWidthM} m through the first corner).`, widthConf, "OSM width"));
  }
  if (t1) checks.push(mkCheck("grid.t1", "grid", t1.ok ? "green" : "amber", [[s1, s1 + 50]], t1.note, "low", "geometry [PRESS, lower confidence]"));

  const lenScore = Math.min(100, (availableM / requiredM) * 100);
  const widthScore = Number.isFinite(minWidthM) ? Math.min(100, (minWidthM / cfg.grid.gridWidthM) * 100) : 60;
  const score = 0.6 * lenScore + 0.25 * widthScore + 0.15 * (t1?.ok ? 100 : 50);
  return { straightS0: s0, straightS1: s1, startLineS, gridLengthM, requiredM, availableM, minWidthM, t1, poleSide, checks, score };
}
