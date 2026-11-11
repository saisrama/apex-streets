import { defaultConfig, type LngLat } from "@apex/shared";
import type { CoverageProvider } from "./roadProvider";

/**
 * Street View coverage scan (SPEC 11.1). Stores only a boolean per sample: pano IDs are unstable
 * across sessions and must never be persisted. Session-wide lookup cap guards cost (SPEC 15).
 */
export class StreetViewCoverage implements CoverageProvider {
  static lookups = 0;
  private memo = new Map<string, boolean>();

  constructor(private svc: google.maps.StreetViewService) {}

  get remaining() {
    return Math.max(0, defaultConfig.drive.sessionLookupCap - StreetViewCoverage.lookups);
  }

  private async has(p: LngLat): Promise<boolean | null> {
    const k = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
    if (this.memo.has(k)) return this.memo.get(k)!;
    if (StreetViewCoverage.lookups >= defaultConfig.drive.sessionLookupCap) return null;
    StreetViewCoverage.lookups++;
    try {
      await this.svc.getPanorama({
        location: { lat: p[1], lng: p[0] },
        radius: defaultConfig.drive.coverageRadiusM,
        sources: [google.maps.StreetViewSource.OUTDOOR],
        preference: google.maps.StreetViewPreference.NEAREST,
      });
      this.memo.set(k, true);
      return true;
    } catch {
      this.memo.set(k, false);
      return false;
    }
  }

  /** points are already spaced `stepM` apart; null entries mean "not checked (cap reached)". */
  async scan(points: LngLat[], _stepM: number, onProgress?: (done: number) => void): Promise<boolean[]> {
    const out = new Array<boolean>(points.length).fill(false);
    let next = 0;
    let done = 0;
    const worker = async () => {
      while (next < points.length) {
        const i = next++;
        const r = await this.has(points[i]);
        out[i] = r ?? false;
        done++;
        onProgress?.(done);
      }
    };
    await Promise.all(Array.from({ length: defaultConfig.drive.coverageConcurrency }, worker));
    return out;
  }
}
