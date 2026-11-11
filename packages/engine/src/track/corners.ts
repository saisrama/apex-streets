import type { ApexConfig, Corner } from "@apex/shared";
import { cornerSpeed, kph } from "../physics/cornerSpeed";
import { spanEnd, type Span } from "./segments";
import { type Track, wrapIndex } from "./track";

function quantile(values: number[], q: number): number {
  if (values.length === 0) return 0;
  const a = values.slice().sort((x, y) => x - y);
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

/** Corner attributes (SPEC 5.1 step 6). Spans must be sorted by start in the track's index frame. */
export function buildCorners(spans: Span[], t: Track, cfg: ApexConfig): Corner[] {
  const g = cfg.geometry;
  const n = t.n;
  const W = Math.round(g.headingWindowM / t.ds);
  return spans.map((sp, c) => {
    const s0 = sp.start;
    const s1 = spanEnd(sp);
    let extStart: number;
    let extEnd: number;
    if (sp.len >= n) {
      extStart = s0;
      extEnd = s0 + n;
    } else {
      const prev = spans.length > 1 ? spans[(c - 1 + spans.length) % spans.length] : null;
      const next = spans.length > 1 ? spans[(c + 1) % spans.length] : null;
      let prevEnd = prev ? spanEnd(prev) : -Infinity;
      let nextStart = next ? next.start : Infinity;
      if (t.closed) {
        if (prev && prevEnd > s0) prevEnd -= n;
        if (next && nextStart < s1) nextStart += n;
        if (!prev) prevEnd = s1 - n;
        if (!next) nextStart = s0 + n;
      }
      extStart = Math.max(s0 - W, Math.ceil((prevEnd + s0) / 2));
      extEnd = Math.min(s1 + W, Math.floor((s1 + nextStart) / 2));
      if (!t.closed) {
        extStart = Math.max(0, extStart);
        extEnd = Math.min(n, extEnd);
      }
    }
    let heading = 0;
    for (let i = extStart; i < extEnd; i++) heading += t.kappa[wrapIndex(t, i)] * t.ds;
    const abs: number[] = [];
    let apex = s0;
    let peak = -1;
    for (let i = s0; i < s1; i++) {
      const k = Math.abs(t.kappa[wrapIndex(t, i)]);
      abs.push(k);
      if (k > peak) {
        peak = k;
        apex = i;
      }
    }
    const kq = quantile(abs, 1 - g.minRadiusPercentile);
    const minRadiusM = kq > 0 ? 1 / kq : Infinity;
    const apexIdx = wrapIndex(t, apex);
    const headingChangeDeg = Math.abs((heading * 180) / Math.PI);
    const apexSpeedKph = kph(cornerSpeed(minRadiusM, cfg.car));
    const counted = headingChangeDeg >= g.countedTurnMinDeg || minRadiusM < g.countedTurnMaxRadiusM;
    return {
      index: c,
      number: null,
      name: "",
      direction: heading >= 0 ? "L" : "R",
      headingChangeDeg,
      minRadiusM,
      apexS: apexIdx * t.ds,
      entryS: wrapIndex(t, s0) * t.ds,
      exitS: wrapIndex(t, s1) * t.ds,
      lengthM: sp.len * t.ds,
      apexSpeedKph,
      class: "medium",
      counted,
      apexLngLat: t.proj.toLngLat(t.raw[apexIdx]),
    } satisfies Corner;
  });
}
