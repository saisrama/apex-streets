import type { ApexConfig, Crest, Overrides, XY } from "@apex/shared";
import { inRanges } from "./checks";
import { classifySurface, type SurfaceClass } from "./surface";
import { widthFromTags, type WidthEstimate } from "./width";
import type { RoadRef, World } from "./world";
import { frame, type Track } from "../track/track";
import type { TrackGeometry } from "../track/geometry";

export interface FeasCtx {
  t: Track;
  cfg: ApexConfig;
  geo: TrackGeometry;
  /** speed (m/s) per track index */
  v: number[];
  z: number[] | null;
  gradientPct: number[] | null;
  crests: Crest[];
  world: World;
  overrides: Overrides;
}

export interface RawSample {
  i: number;
  s: number;
  xy: XY;
  road?: RoadRef;
  width: WidthEstimate & { override?: boolean };
  surface: SurfaceClass & { override?: boolean };
  leftFree: number;
  rightFree: number;
  corridor: number;
}

const ALIGN_COS = Math.cos((35 * Math.PI) / 180);

/** Nearest OSM road to sample i, preferring roads aligned with the direction of travel. */
export function matchRoad(ctx: FeasCtx, i: number): RoadRef | undefined {
  const { t, world, cfg } = ctx;
  const p = t.raw[i];
  const { tan } = frame(t, i);
  const r = cfg.width.matchRoadMaxM;
  const aligned = world.roads.search(p[0] - r, p[1] - r, p[0] + r, p[1] + r);
  let best: { d: number; road: RoadRef } | null = null;
  let bestAny: { d: number; road: RoadRef } | null = null;
  for (const c of aligned) {
    const dx = c.b[0] - c.a[0];
    const dy = c.b[1] - c.a[1];
    const L = Math.hypot(dx, dy) || 1;
    const cos = Math.abs((dx * tan[0] + dy * tan[1]) / L);
    const px = p[0] - c.a[0];
    const py = p[1] - c.a[1];
    const tt = Math.max(0, Math.min(1, (px * dx + py * dy) / (L * L)));
    const d = Math.hypot(p[0] - (c.a[0] + tt * dx), p[1] - (c.a[1] + tt * dy));
    if (d > r) continue;
    if (!bestAny || d < bestAny.d) bestAny = { d, road: c.data };
    if (cos >= ALIGN_COS && (!best || d < best.d)) best = { d, road: c.data };
  }
  return (best ?? bestAny)?.road;
}

/** Ray-cast the usable corridor every `rayStepM` (SPEC 7.1 usable corridor width). */
export function buildSamples(ctx: FeasCtx): RawSample[] {
  const { t, cfg, world, overrides } = ctx;
  const step = Math.max(1, Math.round(cfg.width.rayStepM / t.ds));
  const L = t.n * t.ds;
  const out: RawSample[] = [];
  for (let i = 0; i < t.n; i += step) {
    const s = i * t.ds;
    const xy = t.raw[i];
    const road = world.hasData ? matchRoad(ctx, i) : undefined;
    let width: RawSample["width"] = widthFromTags(road?.tags, cfg);
    const wo = overrides.widthBySection?.find((o) => inRanges(s, [[o.s0, o.s1]]));
    if (wo) width = { m: wo.m, confidence: "high", source: "user override", override: true };
    const so = overrides.surfaceBySection?.find((o) => inRanges(s, [[o.s0, o.s1]]));
    const surface: RawSample["surface"] = { ...classifySurface(road?.tags, so?.surface), override: !!so };
    const { left } = frame(t, i);
    const maxR = cfg.width.rayMaxM;
    const lh = world.obstacles.raycast(xy, left, maxR);
    const rh = world.obstacles.raycast(xy, [-left[0], -left[1]], maxR);
    const leftFree = lh ? lh.dist : maxR;
    const rightFree = rh ? rh.dist : maxR;
    out.push({ i, s: Math.min(s, L), xy, road, width, surface, leftFree, rightFree, corridor: leftFree + rightFree });
  }
  return out;
}
