import type { ApexConfig, Corner, Straight } from "@apex/shared";
import { flatOutRadius } from "../physics/cornerSpeed";
import { spanEnd, type Span } from "./segments";
import { type Track, wrapIndex } from "./track";

const TRANSITION_MAX_M = 40; // [ASSUMPTION] smoothing transition absorbed into the adjoining straight

/**
 * Straights (SPEC 5.1 step 5): inside each gap between corners, a run with |kappa| < straightKappa
 * sustained for >= straightMinM. The straight then extends to the refined corner edges when the
 * leftover is a short smoothing transition. Straights separated only by a flat-out kink are merged.
 */
export function buildStraights(spans: Span[], corners: Corner[], t: Track, cfg: ApexConfig): Straight[] {
  const g = cfg.geometry;
  const n = t.n;
  const ds = t.ds;
  const minRun = Math.ceil(g.straightMinM / ds);
  const trans = Math.round(TRANSITION_MAX_M / ds);

  type Gap = { g0: number; g1: number; after: number };
  const gaps: Gap[] = [];
  if (spans.length === 0) {
    gaps.push({ g0: 0, g1: t.closed ? n : n, after: -1 });
  } else {
    for (let c = 0; c < spans.length; c++) {
      const end = spanEnd(spans[c]);
      let nextStart: number;
      if (c < spans.length - 1) nextStart = spans[c + 1].start;
      else nextStart = t.closed ? spans[0].start + n : n;
      if (nextStart > end) gaps.push({ g0: end, g1: nextStart, after: c });
    }
    if (!t.closed && spans[0].start > 0) gaps.unshift({ g0: 0, g1: spans[0].start, after: -1 });
  }

  const found: { i0: number; i1: number; after: number }[] = [];
  for (const gap of gaps) {
    let bestStart = -1;
    let bestLen = 0;
    let runStart = -1;
    for (let i = gap.g0; i <= gap.g1; i++) {
      const ok = i < gap.g1 && Math.abs(t.kappaStraight[wrapIndex(t, i)]) < g.straightKappa;
      if (ok && runStart < 0) runStart = i;
      if (!ok && runStart >= 0) {
        const len = i - runStart;
        if (len > bestLen) {
          bestLen = len;
          bestStart = runStart;
        }
        runStart = -1;
      }
    }
    if (bestLen >= minRun) {
      let i0 = bestStart;
      let i1 = bestStart + bestLen;
      if (i0 - gap.g0 <= trans) i0 = gap.g0;
      if (gap.g1 - i1 <= trans) i1 = gap.g1;
      found.push({ i0, i1, after: gap.after });
    }
  }

  // merge across flat-out kinks
  const flatR = flatOutRadius(cfg.car);
  const merged: { i0: number; i1: number }[] = [];
  for (const f of found) {
    const last = merged[merged.length - 1];
    if (last) {
      const fwd = (from: number, to: number) => (t.closed ? (((to - from) % n) + n) % n : to - from);
      const span = fwd(last.i1, f.i0);
      const between = corners.filter((c) => {
        const d = fwd(last.i1, Math.round(c.apexS / ds));
        return d >= 0 && d <= span;
      });
      if (between.length > 0 && between.every((c) => !c.counted && c.minRadiusM >= flatR) && f.i0 - last.i1 <= Math.round(200 / ds)) {
        last.i1 = f.i1;
        continue;
      }
    }
    merged.push({ i0: f.i0, i1: f.i1 });
  }
  // closed loop: the first and last may merge across the seam
  if (t.closed && merged.length > 1) {
    const first = merged[0];
    const last = merged[merged.length - 1];
    if (last.i1 >= first.i0 + n) {
      first.i0 = last.i0 - n;
      merged.pop();
    }
  }

  return merged.map(({ i0, i1 }) => ({
    s0: wrapIndex(t, i0) * ds,
    s1: (t.closed ? ((i1 % n) + n) % n : Math.min(i1, n - 1)) * ds,
    lengthM: (i1 - i0) * ds,
  }));
}
