import type { ApexConfig } from "@apex/shared";
import type { TrackGeometry } from "../track/geometry";
import { type Track, wrapIndex } from "../track/track";

export interface CandidateSpan {
  s0: number;
  s1: number;
  lengthM: number;
  kind: "straight" | "gentle";
}

/** Max distance a pit lane may extend back into the previous corner exit (corner-exit-branch). */
export const CORNER_EXIT_EXTENSION_M = 100; // [ASSUMPTION]

/**
 * Candidate host sections (SPEC 8.5 step 1): straights, plus gently curved sections
 * (|kappa| < gentleKappa) long enough for a pit lane.
 */
export function candidateSpans(t: Track, geo: TrackGeometry, cfg: ApexConfig): CandidateSpan[] {
  const minLen = cfg.pit.laneLengthMinM - CORNER_EXIT_EXTENSION_M;
  const out: CandidateSpan[] = geo.straights.filter((s) => s.lengthM >= minLen).map((s) => ({ s0: s.s0, s1: s.s1, lengthM: s.lengthM, kind: "straight" as const }));
  // gentle sections not already covered by a straight
  const covered = (i: number) => geo.straights.some((s) => inSpan(t, i * t.ds, s.s0, s.lengthM));
  let start = -1;
  const n = t.n;
  for (let i = 0; i <= n; i++) {
    const ok = i < n && Math.abs(t.kappaStraight[wrapIndex(t, i)]) < cfg.pit.gentleKappa && !covered(i);
    if (ok && start < 0) start = i;
    if (!ok && start >= 0) {
      const len = (i - start) * t.ds;
      if (len >= cfg.pit.laneLengthMinM) out.push({ s0: start * t.ds, s1: i * t.ds, lengthM: len, kind: "gentle" });
      start = -1;
    }
  }
  return out;
}

export function inSpan(t: Track, s: number, s0: number, len: number): boolean {
  const L = t.n * t.ds;
  const d = t.closed ? (((s - s0) % L) + L) % L : s - s0;
  return d >= 0 && d <= len;
}
