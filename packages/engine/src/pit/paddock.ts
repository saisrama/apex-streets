import type { ApexConfig, PaddockSite, XY } from "@apex/shared";
import { convexHull, pointPolygonDist, polygonArea, polygonCentroid, segmentIntersect, type SegmentIndex } from "../geo/spatial";
import type { AreaFeature, World } from "../feasibility/world";
import type { Track } from "../track/track";

const PUBLIC = new Set(["parking", "park", "pitch", "brownfield", "construction", "stadium"]);

function candidateKind(a: AreaFeature, cfg: ApexConfig): string | null {
  const t = a.tags;
  if (t.amenity === "parking") return "parking";
  if (t.landuse && ["brownfield", "industrial", "retail", "commercial", "construction"].includes(t.landuse)) return t.landuse;
  if (t.leisure && ["park", "pitch", "stadium"].includes(t.leisure)) return t.leisure;
  if (t.aeroway) return "aeroway";
  if (t.building && a.areaM2 >= cfg.paddock.largeBuildingM2) return "large building";
  return null;
}

function ringDistance(a: XY[], b: XY[]): number {
  let d = Infinity;
  for (const p of a) d = Math.min(d, pointPolygonDist(p, b));
  for (const p of b) d = Math.min(d, pointPolygonDist(p, a));
  return d;
}

/**
 * Paddock site search (SPEC 8.6). `laneSide` are points on the garage side of the pit lane.
 * Touching candidates are unioned into one site; sites are scored by area, distance, flatness,
 * whether the track separates them from the pit lane, and likely availability.
 */
export function findPaddockSites(opts: {
  world: World;
  t: Track;
  cfg: ApexConfig;
  laneSide: XY[];
  trackIdx: SegmentIndex<number>;
  laneSlopePct: number | null;
}): PaddockSite[] {
  const { world, t, cfg, laneSide, trackIdx } = opts;
  const P = cfg.paddock;
  if (laneSide.length === 0) return [];
  const xs = laneSide.map((p) => p[0]);
  const ys = laneSide.map((p) => p[1]);
  const box = { minX: Math.min(...xs) - P.searchRadiusM, minY: Math.min(...ys) - P.searchRadiusM, maxX: Math.max(...xs) + P.searchRadiusM, maxY: Math.max(...ys) + P.searchRadiusM };
  const cands = world.areas
    .filter((a) => a.maxX >= box.minX && a.minX <= box.maxX && a.maxY >= box.minY && a.minY <= box.maxY)
    .map((a) => ({ a, kind: candidateKind(a, cfg) }))
    .filter((c): c is { a: AreaFeature; kind: string } => c.kind !== null && c.a.areaM2 > 500);
  if (cands.length === 0) return [];

  // union-find on touching candidates
  const parent = cands.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < cands.length; i++) {
    for (let j = i + 1; j < cands.length; j++) {
      const A = cands[i].a;
      const B = cands[j].a;
      const g = P.unionGapM;
      if (A.maxX + g < B.minX || B.maxX + g < A.minX || A.maxY + g < B.minY || B.maxY + g < A.minY) continue;
      if (ringDistance(A.ring, B.ring) <= g) parent[find(i)] = find(j);
    }
  }
  const groups = new Map<number, typeof cands>();
  cands.forEach((c, i) => {
    const r = find(i);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(c);
  });

  const laneMid = laneSide[Math.floor(laneSide.length / 2)];
  const sites: PaddockSite[] = [];
  for (const members of groups.values()) {
    const hull = convexHull(members.flatMap((m) => m.a.ring));
    if (hull.length < 3) continue;
    const areaM2 = Math.min(members.reduce((s, m) => s + m.a.areaM2, 0), polygonArea(hull));
    let distanceM = Infinity;
    for (const p of laneSide) distanceM = Math.min(distanceM, pointPolygonDist(p, hull));
    if (distanceM > P.searchRadiusM) continue;
    const c = polygonCentroid(hull);
    // count centerline crossings on the way from the pit lane to the site
    const a = laneMid;
    const hits = trackIdx.search(Math.min(a[0], c[0]), Math.min(a[1], c[1]), Math.max(a[0], c[0]), Math.max(a[1], c[1])).filter((s) => segmentIntersect(a, c, s.a, s.b)).length;
    const acrossTrack = hits % 2 === 1;
    const kinds = [...new Set(members.map((m) => m.kind))];
    const availability: PaddockSite["availability"] = kinds.every((k) => PUBLIC.has(k) || k === "aeroway") ? "public-likely" : kinds.some((k) => PUBLIC.has(k)) ? "unknown" : "private-likely";
    const areaScore = Math.min(100, (areaM2 / P.compoundMinM2) * 100);
    const distScore = distanceM <= P.maxDistFromPitM ? 100 : Math.max(0, 100 * (1 - (distanceM - P.maxDistFromPitM) / (P.searchRadiusM - P.maxDistFromPitM)));
    const slope = opts.laneSlopePct;
    const slopeScore = slope === null ? 70 : slope <= P.maxSlopePct ? 100 : Math.max(0, 100 - (slope - P.maxSlopePct) * 25);
    let score = 0.45 * areaScore + 0.35 * distScore + 0.2 * slopeScore;
    if (acrossTrack) score -= 20;
    if (availability === "private-likely") score -= 10;
    sites.push({
      centroid: t.proj.toLngLat(c),
      ring: hull.map((p) => t.proj.toLngLat(p)),
      areaM2,
      distanceM,
      slopePct: slope,
      acrossTrack,
      availability,
      kinds,
      score: Math.max(0, Math.min(100, score)),
      confidence: "low",
    });
  }
  return sites.sort((x, y) => y.score - x.score);
}
