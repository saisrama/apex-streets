import type { ApexConfig } from "@apex/shared";

/** A span of sample indices [start, start+len) taken modulo n for closed loops. */
export interface Span {
  start: number;
  len: number;
}

export const spanEnd = (sp: Span) => sp.start + sp.len;
export const idx = (i: number, n: number, closed: boolean) => (closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)));

/**
 * Hysteresis segmentation (SPEC 5.1 step 5).
 *   enter when |kappa| > enterKappa for >= runM (same sign)
 *   leave when |kappa| < exitKappa for >= runM
 *   a sustained sign flip above enterKappa splits the corner (S-bends / chicanes)
 * Boundaries are then refined to where |kappa| crosses a fraction of the corner peak, which makes
 * corner/straight lengths insensitive to the smoothing width.
 */
export function segmentCorners(kappa: number[], ds: number, closed: boolean, g: ApexConfig["geometry"]): Span[] {
  const n = kappa.length;
  if (n < 3) return [];
  const run = Math.max(1, Math.ceil(g.hysteresisRunM / ds - 1e-9));
  // rotate closed loops so we start at the straightest sample (avoids splitting a corner at the seam)
  let r0 = 0;
  if (closed) {
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      const a = Math.abs(kappa[i]);
      if (a < best) {
        best = a;
        r0 = i;
      }
    }
  }
  const a = (j: number) => kappa[(j + r0) % n];

  const raw: Span[] = [];
  let inCorner = false;
  let runEnter = 0;
  let enterSign = 0;
  let start = 0;
  let sign = 0;
  let runExit = 0;
  let runFlip = 0;
  for (let j = 0; j < n; j++) {
    const k = a(j);
    const ak = Math.abs(k);
    const sk = Math.sign(k);
    if (!inCorner) {
      if (ak > g.cornerEnterKappa && (runEnter === 0 || sk === enterSign)) {
        if (runEnter === 0) enterSign = sk;
        runEnter++;
      } else if (ak > g.cornerEnterKappa) {
        runEnter = 1;
        enterSign = sk;
      } else runEnter = 0;
      if (runEnter >= run) {
        inCorner = true;
        start = j - runEnter + 1;
        sign = enterSign;
        runExit = 0;
        runFlip = 0;
      }
    } else {
      runExit = ak < g.cornerExitKappa ? runExit + 1 : 0;
      runFlip = sk !== sign && ak > g.cornerEnterKappa ? runFlip + 1 : 0;
      if (runExit >= run) {
        const end = j - runExit + 1;
        raw.push({ start, len: end - start });
        inCorner = false;
        runEnter = 0;
      } else if (runFlip >= run) {
        // split at the last sign change before the flip run
        let cut = j - runFlip + 1;
        while (cut > start + 1 && Math.sign(a(cut - 1)) !== sign) cut--;
        raw.push({ start, len: cut - start });
        start = cut;
        sign = -sign;
        runFlip = 0;
        runExit = 0;
      }
    }
  }
  if (inCorner) {
    if (closed && raw.length > 0 && raw[0].start === 0 && Math.sign(a(0)) === sign) {
      // corner wraps the seam: merge with the first one
      const first = raw.shift()!;
      raw.push({ start, len: n - start + first.len });
    } else raw.push({ start, len: n - start });
  }

  const spans = raw.filter((s) => s.len > 0);
  const refined = spans.length === 1 && spans[0].len >= n ? spans : refine(spans, a, n, closed, g);
  // map back to original indices
  return refined.map((s) => ({ start: closed ? (((s.start + r0) % n) + n) % n : s.start, len: Math.min(n, s.len) }));
}

/** Refine in the rotated, linear index frame (indices may run past [0, n) for closed loops). */
function refine(spans: Span[], a: (j: number) => number, n: number, closed: boolean, g: ApexConfig["geometry"]): Span[] {
  const val = (j: number) => a(closed ? ((j % n) + n) % n : Math.max(0, Math.min(n - 1, j)));
  const at = (j: number) => Math.abs(val(j));
  const out: Span[] = [];
  for (let c = 0; c < spans.length; c++) {
    const sp = spans[c];
    let peak = 0;
    for (let i = sp.start; i < spanEnd(sp); i++) peak = Math.max(peak, at(i));
    const thr = Math.max(g.cornerExitKappa, g.cornerBoundaryPeakFraction * peak);
    const prevEnd = c > 0 ? spanEnd(out[c - 1]) : closed ? spanEnd(spans[spans.length - 1]) - n : 0;
    const nextStart = c < spans.length - 1 ? spans[c + 1].start : closed ? spans[0].start + n : n;
    let s0 = sp.start;
    let s1 = spanEnd(sp);
    while (s0 < s1 - 1 && at(s0) < thr) s0++;
    while (s1 - 1 > s0 && at(s1 - 1) < thr) s1--;
    while (s0 - 1 >= prevEnd && (closed || s0 - 1 >= 0) && at(s0 - 1) >= thr && Math.sign(val(s0 - 1)) === Math.sign(val(s0))) s0--;
    while (s1 < nextStart && (closed || s1 < n) && at(s1) >= thr && Math.sign(val(s1)) === Math.sign(val(s1 - 1))) s1++;
    out.push({ start: s0, len: Math.max(1, s1 - s0) });
  }
  return out;
}
