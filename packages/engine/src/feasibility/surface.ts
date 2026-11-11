import type { Confidence, Severity } from "@apex/shared";

const GOOD = new Set(["asphalt", "concrete", "concrete:plates", "concrete:lanes", "paved", "chipseal"]);
const BAD_PAVED = new Set(["paving_stones", "cobblestone", "sett", "unhewn_cobblestone", "cobblestone:flattened", "bricks", "brick"]);
const SMOOTH_OK = new Set(["excellent", "good"]);

export interface SurfaceClass {
  severity: Severity;
  confidence: Confidence;
  label: string;
}

/** Surface classification (SPEC 7.1). */
export function classifySurface(tags: Record<string, string> | undefined, override?: string): SurfaceClass {
  const surface = override ?? tags?.surface;
  const confidence: Confidence = override ? "high" : surface ? "high" : "low";
  let severity: Severity;
  let label: string;
  if (!surface) {
    severity = "amber";
    label = "surface unknown (no OSM surface tag)";
  } else if (GOOD.has(surface)) {
    severity = "green";
    label = surface;
  } else if (BAD_PAVED.has(surface)) {
    severity = "red";
    label = `${surface}: needs resurfacing`;
  } else {
    severity = "red";
    label = `${surface}: not a racing surface`;
  }
  const smooth = tags?.smoothness;
  if (!override && smooth && !SMOOTH_OK.has(smooth) && severity === "green") {
    severity = "amber";
    label = `${surface}, smoothness=${smooth}`;
  }
  return { severity, confidence, label };
}
