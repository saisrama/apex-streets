import type { Check, Confidence, Severity } from "@apex/shared";

export const SEV_RANK: Record<Severity, number> = { green: 0, amber: 1, red: 2 };
export const worst = (a: Severity, b: Severity): Severity => (SEV_RANK[a] >= SEV_RANK[b] ? a : b);

export function mkCheck(
  id: string,
  category: Check["category"],
  severity: Severity,
  sCoverage: [number, number][],
  message: string,
  confidence: Confidence,
  source: string,
  extra: Partial<Check> = {},
): Check {
  return { id, category, severity, sCoverage, message, confidence, source, ...extra };
}

/**
 * Collapse per-sample flags into [s0, s1] ranges. sampleS[i] is the arc length of sample i and
 * each sample covers +/- step/2.
 */
export function flagsToRanges(flags: boolean[], sampleS: number[], step: number, lengthM: number): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const f = i < flags.length && flags[i];
    if (f && start < 0) start = i;
    if (!f && start >= 0) {
      out.push([Math.max(0, sampleS[start] - step / 2), Math.min(lengthM, sampleS[i - 1] + step / 2)]);
      start = -1;
    }
  }
  return out;
}

export function rangesLength(r: [number, number][]): number {
  return r.reduce((a, [s0, s1]) => a + Math.max(0, s1 - s0), 0);
}

export function inRanges(s: number, r: [number, number][]): boolean {
  return r.some(([a, b]) => (a <= b ? s >= a && s <= b : s >= a || s <= b));
}

export const fmt = (x: number, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");
