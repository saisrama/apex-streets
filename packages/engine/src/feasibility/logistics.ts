import type { AnalyseInput, Check, XY } from "@apex/shared";
import { pointInPolygon, pointPolygonDist, type SegmentIndex } from "../geo/spatial";
import { frame } from "../track/track";
import { fmt, mkCheck } from "./checks";
import type { FeasCtx, RawSample } from "./corridor";
import { inBuilding, type AreaFeature } from "./world";

export interface LogisticsResult {
  checks: Check[];
  arterialShare: number;
  spectatorAreaM2: number;
  spectacleFeatures: number;
  conflicts: number;
  coverageFraction: number | null;
}

const isWater = (tg: Record<string, string>) => tg.natural === "water" || tg.waterway === "riverbank" || tg.natural === "coastline" || tg.natural === "bay";

/** Distance from an area to the track (approximate: nearest track sample). */
function areaDistance(a: AreaFeature, samples: RawSample[], maxD: number): { d: number; s: number } {
  let best = { d: Infinity, s: 0 };
  for (const x of samples) {
    const p = x.xy;
    if (p[0] < a.minX - maxD || p[0] > a.maxX + maxD || p[1] < a.minY - maxD || p[1] > a.maxY + maxD) continue;
    const d = pointPolygonDist(p, a.ring);
    if (d < best.d) best = { d, s: x.s };
  }
  return best;
}

/** Logistics and city-impact checks (SPEC 7.3) plus inputs for the spectacle/spectator scores. */
export function logisticsChecks(ctx: FeasCtx, samples: RawSample[], trackIdx: SegmentIndex<number>, input: AnalyseInput): LogisticsResult {
  const { t, cfg, world } = ctx;
  const f = cfg.feasibility;
  const checks: Check[] = [];
  const L = t.n * t.ds;
  let conflicts = 0;

  // emergency services directly on the route
  const poiKinds = ["hospital", "school", "fuel"];
  const found: { name: string; kind: string; s: number }[] = [];
  for (const a of world.areas) {
    if (!poiKinds.includes(a.tags.amenity)) continue;
    const r = areaDistance(a, samples, f.poiOnRouteM);
    if (r.d <= f.poiOnRouteM) found.push({ name: a.tags.name ?? a.tags.amenity, kind: a.tags.amenity, s: r.s });
  }
  for (const p of world.points) {
    if (!poiKinds.includes(p.tags.amenity)) continue;
    const h = trackIdx.nearest(p.xy, f.poiOnRouteM);
    if (h) found.push({ name: p.tags.name ?? p.tags.amenity, kind: p.tags.amenity, s: h.data * t.ds });
  }
  for (const x of found) {
    conflicts += x.kind === "fuel" ? 0.5 : 1;
    checks.push(mkCheck("logistics.emergency", "logistics", "amber", [[x.s - 30, x.s + 30]], `${x.kind === "fuel" ? "Fuel station" : x.kind === "hospital" ? "Hospital" : "School"} on the route (${x.name}): access must be kept open during the event.`, "high", "OSM amenity"));
  }

  // arterial disruption
  const withRoad = samples.filter((x) => x.road);
  const arterial = withRoad.filter((x) => f.arterialClasses.includes(x.road!.highway)).length;
  const arterialShare = withRoad.length ? arterial / withRoad.length : 0;
  if (world.hasData) {
    checks.push(
      mkCheck("logistics.arterial", "logistics", arterialShare > f.arterialShareAmber ? "amber" : "green", [[0, L]], `${fmt(arterialShare * 100)}% of the lap is on primary/trunk/motorway roads${arterialShare > f.arterialShareAmber ? ": heavy city disruption during build-up and race week" : ""}.`, "medium", "OSM highway class"),
    );
  }

  // public transit stops
  const stops = world.points.filter((p) => (p.tags.highway === "bus_stop" || p.tags.public_transport === "platform" || p.tags.public_transport === "stop_position") && !!trackIdx.nearest(p.xy, f.busStopM));
  for (const p of stops) {
    const h = trackIdx.nearest(p.xy, f.busStopM)!;
    checks.push(mkCheck("logistics.transit", "logistics", "amber", [[h.data * t.ds - 15, h.data * t.ds + 15]], `Public transport stop on the route${p.tags.name ? ` (${p.tags.name})` : ""}: services must be diverted.`, "high", "OSM public transport"));
  }
  conflicts += stops.length * 0.2;

  // spectator free area: 10 m grid within 60 m of the track, minus buildings and water
  let spectatorAreaM2 = 0;
  if (world.hasData) {
    const waters = world.areas.filter((a) => isWater(a.tags));
    const cells = new Set<string>();
    const R = f.spectatorRadiusM;
    for (const x of samples) {
      const { left } = frame(t, x.i);
      for (let off = x.width.m / 2 + 5; off <= R; off += 10) {
        for (const sgn of [1, -1]) {
          const p: XY = [x.xy[0] + left[0] * off * sgn, x.xy[1] + left[1] * off * sgn];
          const key = `${Math.round(p[0] / 10)},${Math.round(p[1] / 10)}`;
          if (cells.has(key)) continue;
          if (inBuilding(world, p)) continue;
          if (waters.some((w) => p[0] >= w.minX && p[0] <= w.maxX && p[1] >= w.minY && p[1] <= w.maxY && pointInPolygon(p, w.ring))) continue;
          if (trackIdx.nearest(p, 5)) continue;
          cells.add(key);
        }
      }
    }
    spectatorAreaM2 = cells.size * 100;
  }

  // spectacle: attractions, historic, waterfront (100 m), parks (60 m)
  let spectacleFeatures = 0;
  const seen = new Set<string>();
  for (const a of world.areas) {
    const tg = a.tags;
    const kind = tg.tourism === "attraction" || tg.tourism === "museum" ? "attraction" : tg.historic ? "historic" : isWater(tg) ? "water" : tg.leisure === "park" ? "park" : null;
    if (!kind) continue;
    const r = kind === "park" ? 60 : 100;
    if (areaDistance(a, samples, r).d <= r) {
      const key = `${kind}:${tg.name ?? a.wayId}`;
      if (!seen.has(key)) {
        seen.add(key);
        spectacleFeatures += kind === "water" ? 2 : 1;
      }
    }
  }
  for (const l of world.lines) {
    if (!(l.tags.natural === "coastline" || l.tags.waterway === "river")) continue;
    if (l.pts.some((p) => !!trackIdx.nearest(p, 100))) {
      const key = `water:${l.tags.name ?? l.wayId}`;
      if (!seen.has(key)) {
        seen.add(key);
        spectacleFeatures += 2;
      }
    }
  }
  for (const p of world.points) {
    if (!(p.tags.tourism === "attraction" || p.tags.historic || p.tags.tourism === "viewpoint")) continue;
    if (trackIdx.nearest(p.xy, 100)) {
      const key = `pt:${p.tags.name ?? p.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        spectacleFeatures += 1;
      }
    }
  }

  // street view coverage (drive mode only)
  let coverageFraction: number | null = null;
  if (input.coverage && input.coverage.flags.length) {
    const fl = input.coverage.flags;
    coverageFraction = fl.filter(Boolean).length / fl.length;
    const sev = coverageFraction < f.streetViewRed ? "red" : coverageFraction < f.streetViewAmber ? "amber" : "green";
    checks.push(mkCheck("coverage.streetView", "coverage", sev, [[0, L]], `Street View imagery covers ${fmt(coverageFraction * 100)}% of the lap (affects drive mode only, not feasibility).`, "high", "Google Street View"));
  }

  return { checks, arterialShare, spectatorAreaM2, spectacleFeatures, conflicts, coverageFraction };
}
