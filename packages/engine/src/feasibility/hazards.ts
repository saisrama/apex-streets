import type { Check, Confidence, Severity, XY } from "@apex/shared";
import { SegmentIndex, segmentIntersect } from "../geo/spatial";
import type { Track } from "../track/track";
import { flagsToRanges, fmt, mkCheck } from "./checks";
import type { FeasCtx, RawSample } from "./corridor";
import { widthSeverity } from "./width";

export function buildTrackIndex(t: Track): SegmentIndex<number> {
  const idx = new SegmentIndex<number>();
  const n = t.n;
  const last = t.closed ? n : n - 1;
  for (let i = 0; i < last; i++) idx.addPolyline([t.raw[i], t.raw[(i + 1) % n]], i);
  return idx.build();
}

const CONF_RANK: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
const lowestConf = (cs: Confidence[]): Confidence => cs.reduce<Confidence>((a, c) => (CONF_RANK[c] < CONF_RANK[a] ? c : a), "high");

/** Road and corridor checks (SPEC 7.1). */
export function roadChecks(ctx: FeasCtx, samples: RawSample[], trackIdx: SegmentIndex<number>): Check[] {
  const { t, cfg, world, geo } = ctx;
  const L = t.n * t.ds;
  const step = cfg.width.rayStepM;
  const S = samples.map((x) => x.s);
  const checks: Check[] = [];
  const ranges = (pred: (x: RawSample, k: number) => boolean) => flagsToRanges(samples.map(pred), S, step, L);

  if (!world.hasData) {
    checks.push(
      mkCheck("road.data", "road", "amber", [[0, L]], "No OpenStreetMap data loaded for this area, so road checks are skipped.", "low", "OSM"),
    );
  } else {
    // ---- asphalt width
    const bySev: Record<Severity, RawSample[]> = { green: [], amber: [], red: [] };
    samples.forEach((x) => bySev[widthSeverity(x.width.m, cfg)].push(x));
    for (const sev of ["red", "amber", "green"] as Severity[]) {
      const group = bySev[sev];
      if (group.length === 0) continue;
      const minW = Math.min(...group.map((x) => x.width.m));
      const conf = lowestConf(group.map((x) => x.width.confidence));
      const msg =
        sev === "green"
          ? `Asphalt at least ${cfg.width.greenMinM} m wide on ${fmt((group.length * step) / 1000, 1)} km.`
          : sev === "amber"
            ? `Asphalt ${fmt(minW, 1)}-${fmt(cfg.width.greenMinM, 0)} m wide: needs a street-circuit dispensation (Monaco-class).`
            : `Asphalt as narrow as ${fmt(minW, 1)} m (under ${cfg.width.amberMinM} m).`;
      checks.push(
        mkCheck("road.width", "road", sev, ranges((x) => widthSeverity(x.width.m, cfg) === sev), msg + (conf === "low" ? " Estimated from road class (no width tag)." : ""), conf, "OSM width/lanes/highway", {
          userOverride: group.some((x) => x.width.override),
        }),
      );
    }
    // hard fail: measured width under 8 m. SPEC-DEVIATION: only an explicit width tag (or user override)
    // hard-fails; class defaults and lanes x 3.5 m are estimates (calibration/NOTES.md: Monaco).
    const narrow = samples.filter((x) => x.width.m < cfg.circuit.hardFailWidthM && x.width.confidence === "high");
    if (narrow.length) {
      checks.push(
        mkCheck("road.width.min", "road", "red", ranges((x) => narrow.includes(x)), `Tagged width under ${cfg.circuit.hardFailWidthM} m: an F1 car cannot race here.`, "high", "OSM width tag", {
          hardFail: true,
        }),
      );
    }

    // ---- usable corridor
    const widen = (x: RawSample) => x.width.m < cfg.width.greenMinM && x.corridor >= cfg.width.corridorWideningM;
    if (samples.some(widen)) {
      checks.push(
        mkCheck(
          "road.corridor",
          "road",
          "amber",
          ranges(widen),
          `Asphalt is under ${cfg.width.greenMinM} m but the building-to-building corridor is ${cfg.width.corridorWideningM} m or more: needs widening or a carriageway merge (Las Vegas modified about 3 miles of public road).`,
          "medium",
          "OSM geometry (ray cast)",
        ),
      );
    }
    const tight = (x: RawSample) => x.corridor < x.width.m && x.corridor < cfg.width.greenMinM;
    if (samples.some(tight)) {
      checks.push(mkCheck("road.corridor.tight", "road", "red", ranges(tight), "Buildings or walls sit inside the estimated carriageway: no room to widen.", "low", "OSM geometry (ray cast)"));
    }

    // ---- width change rate (> 2 m per 50 m)
    const k50 = Math.max(1, Math.round(50 / step));
    const change = samples.map((x, k) => {
      const y = samples[t.closed ? (k + k50) % samples.length : Math.min(samples.length - 1, k + k50)];
      return Math.abs(y.width.m - x.width.m) > cfg.width.maxChangePer50M;
    });
    if (change.some(Boolean)) {
      checks.push(
        mkCheck("road.width.change", "road", "amber", flagsToRanges(change, S, step, L), `Track width changes by more than ${cfg.width.maxChangePer50M} m within 50 m: width changes should be gradual.`, "low", "derived"),
      );
    }

    // ---- surface
    for (const sev of ["red", "amber"] as Severity[]) {
      const g = samples.filter((x) => x.surface.severity === sev);
      if (!g.length) continue;
      const labels = [...new Set(g.map((x) => x.surface.label))].slice(0, 3).join("; ");
      checks.push(mkCheck("road.surface", "road", sev, ranges((x) => x.surface.severity === sev), `Surface: ${labels}.`, lowestConf(g.map((x) => x.surface.confidence)), "OSM surface/smoothness", { userOverride: g.some((x) => x.surface.override) }));
    }

    // ---- tunnels, bridges, roundabouts, secondary roads
    const tagFlag = (pred: (tags: Record<string, string>) => boolean) => (x: RawSample) => !!x.road && pred(x.road.tags);
    const tunnel = tagFlag((tg) => !!tg.tunnel && tg.tunnel !== "no");
    const bridge = tagFlag((tg) => !!tg.bridge && tg.bridge !== "no");
    const round = tagFlag((tg) => tg.junction === "roundabout" || tg.junction === "circular");
    const minor = tagFlag((tg) => cfg.feasibility.secondaryRoadClasses.includes(tg.highway));
    if (samples.some(tunnel)) checks.push(mkCheck("road.tunnel", "road", "amber", ranges(tunnel), "Tunnel: visibility, communications and no run-off. Needs a safety case (Monaco has one).", "high", "OSM tunnel tag"));
    if (samples.some(bridge)) checks.push(mkCheck("road.bridge", "road", "amber", ranges(bridge), "Bridge: check load rating and expansion joints.", "high", "OSM bridge tag"));
    if (samples.some(round)) checks.push(mkCheck("road.roundabout", "road", "amber", ranges(round), "Roundabout: check the radius and whether the central island must be removed.", "high", "OSM junction tag"));
    if (samples.some(minor)) checks.push(mkCheck("road.class", "road", "amber", ranges(minor), "Service or pedestrian road on the route: likely too narrow and not built for traffic loads.", "medium", "OSM highway class"));

    // ---- rail proximity and crossings
    const nearRail = (x: RawSample) => !!world.rails.nearest(x.xy, cfg.feasibility.railProximityM);
    if (samples.some(nearRail)) {
      checks.push(mkCheck("road.rail", "road", "red", ranges(nearRail), "Tram or rail tracks within 3 m of the racing line: rails must be covered or removed.", "high", "OSM railway"));
    }
    const crossings: { s: number; hard: boolean; kind: string }[] = [];
    const n = t.n;
    for (let i = 0; i < (t.closed ? n : n - 1); i++) {
      const a = t.raw[i];
      const b = t.raw[(i + 1) % n];
      const c = world.rails.search(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
      for (const r of c) {
        if (!segmentIntersect(a, b, r.a, r.b)) continue;
        const tg = r.data.tags;
        const grade = !(tg.bridge && tg.bridge !== "no") && !(tg.tunnel && tg.tunnel !== "no") && !tg.layer?.startsWith("-") && !(tg.layer && Number(tg.layer) > 0);
        if (!grade) continue;
        crossings.push({ s: i * t.ds, hard: tg.railway === "rail" || tg.railway === "light_rail" || tg.railway === "narrow_gauge", kind: tg.railway });
      }
    }
    const lc = world.points.filter((p) => p.tags.railway === "level_crossing" && !!trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM));
    for (const p of lc) {
      const hit = trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM)!;
      crossings.push({ s: hit.data * t.ds, hard: true, kind: "level_crossing" });
    }
    if (crossings.length) {
      const hard = crossings.filter((c) => c.hard);
      if (hard.length) checks.push(mkCheck("road.levelCrossing", "road", "red", dedupeRanges(hard.map((c) => c.s)), "Railway level crossing on the circuit: not feasible.", "high", "OSM railway", { hardFail: true }));
      const soft = crossings.filter((c) => !c.hard);
      if (soft.length) checks.push(mkCheck("road.tramCrossing", "road", "red", dedupeRanges(soft.map((c) => c.s)), "Tram line crosses the circuit at grade: rails must be covered.", "high", "OSM railway"));
    }

    // ---- traffic calming (red per instance), signals and crossings (removable street furniture)
    const calming = world.points.filter((p) => !!p.tags.traffic_calming && !!trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM));
    if (calming.length) {
      const sList = calming.map((p) => trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM)!.data * t.ds);
      checks.push(mkCheck("road.trafficCalming", "road", "red", dedupeRanges(sList), `${calming.length} traffic-calming feature(s) (humps, tables, chicanes) on the route must be removed.`, "high", "OSM traffic_calming"));
    }
    const furniture = world.points.filter((p) => (p.tags.highway === "traffic_signals" || p.tags.highway === "crossing") && !!trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM));
    if (furniture.length) {
      const sList = furniture.map((p) => trackIdx.nearest(p.xy, cfg.feasibility.pointHazardRadiusM)!.data * t.ds);
      checks.push(mkCheck("road.streetFurniture", "road", "green", dedupeRanges(sList), `${furniture.length} traffic signal / pedestrian crossing point(s): temporary removal or covering needed (routine for street races).`, "high", "OSM highway nodes"));
    }
  }

  // ---- gradient
  if (ctx.gradientPct) {
    const gp = samples.map((x) => Math.abs(ctx.gradientPct![x.i]));
    const red = gp.map((g) => g > cfg.feasibility.gradientRedPct);
    const amber = gp.map((g) => g > cfg.feasibility.gradientAmberPct && g <= cfg.feasibility.gradientRedPct);
    if (red.some(Boolean)) checks.push(mkCheck("road.gradient", "road", "red", flagsToRanges(red, S, step, L), `Gradient over ${cfg.feasibility.gradientRedPct}% (max ${fmt(Math.max(...gp), 1)}%).`, "medium", "elevation"));
    if (amber.some(Boolean)) checks.push(mkCheck("road.gradient", "road", "amber", flagsToRanges(amber, S, step, L), `Gradient over ${cfg.feasibility.gradientAmberPct}%: braking zones on slopes need care.`, "medium", "elevation"));
  }

  // ---- self crossing
  const selfX = selfCrossings(t);
  for (const x of selfX) {
    const sa = samples.reduce((b, y) => (Math.abs(y.s - x.s0) < Math.abs(b.s - x.s0) ? y : b), samples[0]);
    const sb = samples.reduce((b, y) => (Math.abs(y.s - x.s1) < Math.abs(b.s - x.s1) ? y : b), samples[0]);
    // grade-separated if either side is tagged bridge, tunnel or a non-zero layer
    const grade = ![sa, sb].some((y) => y?.road && ((y.road.tags.bridge && y.road.tags.bridge !== "no") || (y.road.tags.tunnel && y.road.tags.tunnel !== "no") || (!!y.road.tags.layer && y.road.tags.layer !== "0")));
    checks.push(
      grade
        ? mkCheck("road.selfCrossing", "road", "red", [[x.s0 - 10, x.s0 + 10], [x.s1 - 10, x.s1 + 10]], "The circuit crosses itself at grade: not feasible.", "high", "derived", { hardFail: true })
        : mkCheck("road.selfCrossing", "road", "amber", [[x.s0 - 10, x.s0 + 10], [x.s1 - 10, x.s1 + 10]], "The circuit crosses itself on a bridge/tunnel (figure-of-eight, as at Suzuka).", "medium", "derived"),
    );
  }

  // ---- tight bends and hairpin width
  for (const c of [...geo.corners, ...geo.kinks]) {
    if (c.minRadiusM < cfg.car.minTurnRadiusM) {
      checks.push(mkCheck("road.tightBend", "road", "red", [[c.entryS, c.exitS]], `${c.name}: radius ${fmt(c.minRadiusM, 1)} m is under ${cfg.car.minTurnRadiusM} m; an F1 car cannot physically turn.`, "medium", "derived"));
    }
  }
  // out-and-back spur: the path 30 m before and after the apex nearly coincides. A real hairpin
  // (even Monaco's Grand Hotel) stays at least its diameter apart.
  const k30 = Math.round(30 / t.ds);
  for (const c of geo.corners) {
    if (c.headingChangeDeg < 150) continue;
    const ai = Math.round(c.apexS / t.ds);
    const a = t.raw[(((ai - k30) % t.n) + t.n) % t.n];
    const b = t.raw[(ai + k30) % t.n];
    const gap = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (gap < 6) {
      checks.push(mkCheck("road.uTurn", "road", "red", [[c.entryS, c.exitS]], `${c.name}: the route goes out and back on the same road (a waypoint on a dead end or the wrong carriageway). Move that waypoint.`, "medium", "derived"));
    }
  }
  if (world.hasData) {
    for (const c of geo.corners.filter((x) => x.class === "hairpin")) {
      const near = samples.reduce((b, y) => (Math.abs(y.s - c.apexS) < Math.abs(b.s - c.apexS) ? y : b), samples[0]);
      const r = Math.max(c.minRadiusM, 1);
      const needed = cfg.car.widthM + cfg.car.hairpinClearanceM + (cfg.car.lengthM * cfg.car.lengthM) / (2 * r);
      const ok = near.width.m >= needed;
      checks.push(
        mkCheck("road.hairpinWidth", "road", ok ? "green" : "red", [[c.entryS, c.exitS]], ok ? `${c.name}: ${fmt(near.width.m, 1)} m is enough to rotate the car (needs ${fmt(needed, 1)} m).` : `${c.name}: ${fmt(near.width.m, 1)} m at the apex is less than the ${fmt(needed, 1)} m an F1 car needs to rotate.`, near.width.confidence, "geometry + OSM width"),
      );
    }
  }
  return checks;
}

function dedupeRanges(sList: number[], half = 10): [number, number][] {
  const sorted = [...new Set(sList.map((s) => Math.round(s)))].sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (const s of sorted) {
    const last = out[out.length - 1];
    if (last && s - half <= last[1]) last[1] = s + half;
    else out.push([Math.max(0, s - half), s + half]);
  }
  return out;
}

/** Non-adjacent self-intersections of the centerline. Returns pairs of arc lengths. */
export function selfCrossings(t: Track): { s0: number; s1: number; at: XY }[] {
  const n = t.n;
  const idx = buildTrackIndex(t);
  const out: { s0: number; s1: number; at: XY }[] = [];
  const minSep = Math.ceil(30 / t.ds);
  for (let i = 0; i < (t.closed ? n : n - 1); i++) {
    const a = t.raw[i];
    const b = t.raw[(i + 1) % n];
    const c = idx.search(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
    for (const seg of c) {
      const j = seg.data;
      if (j <= i) continue;
      const sep = t.closed ? Math.min(j - i, n - (j - i)) : j - i;
      if (sep < minSep) continue;
      const hit = segmentIntersect(a, b, seg.a, seg.b);
      if (hit) out.push({ s0: i * t.ds, s1: j * t.ds, at: [a[0] + (b[0] - a[0]) * hit.t, a[1] + (b[1] - a[1]) * hit.t] });
    }
  }
  return out;
}
