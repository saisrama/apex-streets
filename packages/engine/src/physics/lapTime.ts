/** Lap time = sum of ds / v over segments, using the mean speed of each segment's ends. */
export function lapTime(v: number[], ds: number, closed: boolean): number {
  const n = v.length;
  let t = 0;
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = v[i];
    const b = v[(i + 1) % n];
    const vm = Math.max(0.1, (a + b) / 2);
    t += ds / vm;
  }
  return t;
}

/** Time for each sample index from s=0 (cumulative), useful for sectors and playback. */
export function cumulativeTime(v: number[], ds: number): number[] {
  const out = [0];
  for (let i = 1; i < v.length; i++) out.push(out[i - 1] + ds / Math.max(0.1, (v[i - 1] + v[i]) / 2));
  return out;
}
