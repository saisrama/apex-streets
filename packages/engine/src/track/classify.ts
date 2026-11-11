import type { ApexConfig, Corner } from "@apex/shared";

/**
 * Classification (SPEC 5.1 step 8) and turn numbering (step 9).
 * Corners must be sorted by apexS, with s=0 at the start/finish line.
 */
export function classifyAndNumber(corners: Corner[], cfg: ApexConfig, streetName?: (c: Corner) => string | undefined): { counted: Corner[]; kinks: Corner[] } {
  const g = cfg.geometry;
  for (const c of corners) {
    if (c.headingChangeDeg >= g.hairpinMinDeg) c.class = "hairpin";
    else if (c.apexSpeedKph < g.slowCornerMaxKph) c.class = "slow";
    else if (c.apexSpeedKph <= g.fastCornerMinKph) c.class = "medium";
    else c.class = "fast";
  }
  const counted = corners.filter((c) => c.counted).sort((a, b) => a.apexS - b.apexS);
  const kinks = corners.filter((c) => !c.counted).sort((a, b) => a.apexS - b.apexS);

  // chicanes: two opposite-direction counted turns with gap < 60 m and each < 100 deg
  let complex = 0;
  for (let i = 0; i + 1 < counted.length; i++) {
    const a = counted[i];
    const b = counted[i + 1];
    const gap = b.entryS - a.exitS;
    if (
      a.complexId === undefined &&
      a.direction !== b.direction &&
      gap >= -1 &&
      gap < g.chicaneMaxGapM &&
      a.headingChangeDeg < g.chicaneMaxDeg &&
      b.headingChangeDeg < g.chicaneMaxDeg
    ) {
      complex++;
      a.class = "chicane";
      b.class = "chicane";
      a.complexId = complex;
      b.complexId = complex;
    }
  }

  counted.forEach((c, i) => {
    c.number = i + 1;
    const street = streetName?.(c);
    c.streetName = street;
    c.name = `T${c.number}${street ? ` - ${street}` : ""} ${c.class}`;
  });
  kinks.forEach((k) => {
    const street = streetName?.(k);
    k.streetName = street;
    k.name = `kink${street ? ` - ${street}` : ""}`;
  });
  return { counted, kinks };
}
