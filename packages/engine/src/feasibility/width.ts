import type { ApexConfig, Confidence } from "@apex/shared";

export interface WidthEstimate {
  m: number;
  confidence: Confidence;
  source: string;
}

/** Parse an OSM width value: "12", "12 m", "12m", "12.5", "40'" (feet), "3,5". */
export function parseWidth(v: string | undefined): number | null {
  if (!v) return null;
  const s = v.trim().toLowerCase().replace(",", ".");
  const feet = s.match(/^([\d.]+)\s*(?:'|ft|feet)$/);
  if (feet) return parseFloat(feet[1]) * 0.3048;
  const m = s.match(/^([\d.]+)\s*(?:m|metres|meters)?$/);
  if (!m) return null;
  const x = parseFloat(m[1]);
  return Number.isFinite(x) && x > 0 && x < 200 ? x : null;
}

/**
 * Asphalt width (SPEC 7.1): `width` tag; else lanes x 3.5 m; else a default per highway class with
 * confidence "low". Never present an estimate as measured.
 */
export function widthFromTags(tags: Record<string, string> | undefined, cfg: ApexConfig): WidthEstimate {
  const w = cfg.width;
  if (!tags) return { m: w.fallbackDefaultM, confidence: "low", source: "no OSM road matched; generic default" };
  const tagged = parseWidth(tags["width:carriageway"]) ?? parseWidth(tags.width) ?? parseWidth(tags["est_width"]);
  if (tagged !== null) {
    const est = !tags.width && !tags["width:carriageway"] && !!tags.est_width;
    return { m: tagged, confidence: est ? "medium" : "high", source: est ? "OSM est_width tag" : "OSM width tag" };
  }
  const lanes = parseInt(tags.lanes ?? "", 10);
  if (Number.isFinite(lanes) && lanes > 0) {
    return { m: lanes * w.laneWidthM, confidence: "medium", source: `OSM lanes=${lanes} x ${w.laneWidthM} m` };
  }
  const hw = tags.highway ?? "";
  const def = w.defaultsByHighway[hw];
  if (def !== undefined) return { m: def, confidence: "low", source: `estimate for highway=${hw} (no width/lanes tag)` };
  return { m: w.fallbackDefaultM, confidence: "low", source: `estimate (unknown highway class ${hw || "?"})` };
}

export function widthSeverity(m: number, cfg: ApexConfig): "green" | "amber" | "red" {
  if (m >= cfg.width.greenMinM) return "green";
  if (m >= cfg.width.amberMinM) return "amber";
  return "red";
}
