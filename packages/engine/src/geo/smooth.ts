/** Gaussian kernel truncated at 3 sigma. */
function kernel(sigmaSamples: number): number[] {
  if (sigmaSamples <= 0) return [1];
  const half = Math.max(1, Math.ceil(3 * sigmaSamples));
  const w: number[] = [];
  for (let i = -half; i <= half; i++) w.push(Math.exp(-(i * i) / (2 * sigmaSamples * sigmaSamples)));
  return w;
}

/** Gaussian smoothing of a scalar series. Wraps for closed loops, renormalises at open ends. */
export function gaussianSmooth(values: number[], sigmaSamples: number, closed: boolean): number[] {
  const n = values.length;
  const w = kernel(sigmaSamples);
  const half = (w.length - 1) / 2;
  if (w.length === 1 || n < 3) return values.slice();
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    let wsum = 0;
    for (let k = -half; k <= half; k++) {
      let j = i + k;
      if (closed) j = ((j % n) + n) % n;
      else if (j < 0 || j >= n) continue;
      acc += values[j] * w[k + half];
      wsum += w[k + half];
    }
    out[i] = acc / wsum;
  }
  return out;
}

/** Smooth 2D positions. Open paths keep their endpoints fixed; closed loops wrap at the seam. */
export function smoothXY(pts: [number, number][], sigmaSamples: number, closed: boolean): [number, number][] {
  const xs = gaussianSmooth(
    pts.map((p) => p[0]),
    sigmaSamples,
    closed,
  );
  const ys = gaussianSmooth(
    pts.map((p) => p[1]),
    sigmaSamples,
    closed,
  );
  const out = xs.map((x, i) => [x, ys[i]] as [number, number]);
  if (!closed && out.length > 1) {
    out[0] = [pts[0][0], pts[0][1]];
    out[out.length - 1] = [pts[pts.length - 1][0], pts[pts.length - 1][1]];
  }
  return out;
}

/** Centred moving average over a window (in samples), wrapping for loops. */
export function movingAverage(values: number[], windowSamples: number, closed: boolean): number[] {
  const half = Math.max(0, Math.floor(windowSamples / 2));
  if (half === 0) return values.slice();
  const n = values.length;
  return values.map((_, i) => {
    let acc = 0;
    let c = 0;
    for (let k = -half; k <= half; k++) {
      let j = i + k;
      if (closed) j = ((j % n) + n) % n;
      else if (j < 0 || j >= n) continue;
      acc += values[j];
      c++;
    }
    return acc / c;
  });
}
