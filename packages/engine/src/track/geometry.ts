import type { ApexConfig, Corner, Straight } from "@apex/shared";
import { buildCorners } from "./corners";
import { classifyAndNumber } from "./classify";
import { segmentCorners } from "./segments";
import { buildStraights } from "./straights";
import type { Track } from "./track";

export interface TrackGeometry {
  corners: Corner[];
  kinks: Corner[];
  straights: Straight[];
  longestStraightM: number;
  turnCount: number;
  leftRightCounts: { L: number; R: number };
}

/** Corners, kinks and straights for a track whose index 0 is the start/finish line. */
export function analyseTrackGeometry(t: Track, cfg: ApexConfig, streetName?: (c: Corner) => string | undefined): TrackGeometry {
  const spans = segmentCorners(t.kappa, t.ds, t.closed, cfg.geometry).sort((a, b) => a.start - b.start);
  const all = buildCorners(spans, t, cfg);
  const straights = buildStraights(spans, all, t, cfg).sort((a, b) => a.s0 - b.s0);
  const { counted, kinks } = classifyAndNumber(all, cfg, streetName);
  return {
    corners: counted,
    kinks,
    straights,
    longestStraightM: straights.reduce((m, s) => Math.max(m, s.lengthM), 0),
    turnCount: counted.length,
    leftRightCounts: {
      L: counted.filter((c) => c.direction === "L").length,
      R: counted.filter((c) => c.direction === "R").length,
    },
  };
}
