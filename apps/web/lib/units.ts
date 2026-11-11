export type Units = "km" | "mi";

export function fmtDist(m: number, units: Units, digits = 2): string {
  if (!Number.isFinite(m)) return "n/a";
  if (units === "mi") {
    const mi = m / 1609.344;
    return mi < 0.2 ? `${Math.round(m * 3.28084)} ft` : `${mi.toFixed(digits)} mi`;
  }
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(digits)} km`;
}

export function fmtLen(m: number, units: Units): string {
  if (!Number.isFinite(m)) return "n/a";
  return units === "mi" ? `${Math.round(m * 3.28084)} ft` : `${Math.round(m)} m`;
}

export function fmtSpeed(kph: number, units: Units): string {
  if (!Number.isFinite(kph)) return "n/a";
  return units === "mi" ? `${Math.round(kph / 1.609344)} mph` : `${Math.round(kph)} km/h`;
}

export function fmtLap(s: number): string {
  if (!Number.isFinite(s) || s <= 0) return "n/a";
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r.toFixed(3).padStart(6, "0")}`;
}
