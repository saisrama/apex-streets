import RBush from "rbush";
import type { LngLat, OsmWay } from "@apex/shared";

const R = 6371008.8;
const DEG = Math.PI / 180;

export function distM(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * DEG;
  const dLon = (b[0] - a[0]) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * DEG) * Math.cos(b[1] * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

interface Edge {
  id: number;
  a: number; // node index
  b: number;
  len: number;
  wayId: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Snap {
  edge: number;
  t: number; // 0..1 along a->b
  point: LngLat;
  distM: number;
}

export interface Leg {
  ok: boolean;
  path: LngLat[];
  wayIds: number[];
  lengthM: number;
}

export interface RouteResult {
  polyline: LngLat[];
  /** OSM way id for each segment start (aligned with polyline) */
  wayIds: number[];
  legs: Leg[];
  ok: boolean;
  closed: boolean;
  snapped: LngLat[];
}

/**
 * Undirected road graph (SPEC 4.2). Ignores `oneway` and turn restrictions on purpose: a race
 * circuit does not obey them.
 */
export class RoadGraph {
  private nodeIndex = new Map<string, number>();
  coords: LngLat[] = [];
  private adj: { to: number; edge: number }[][] = [];
  edges: Edge[] = [];
  private tree = new RBush<Edge>();
  private wayTags = new Map<number, Record<string, string>>();
  private loadedWays = new Set<number>();

  get size() {
    return { nodes: this.coords.length, edges: this.edges.length };
  }

  tagsOf(wayId: number) {
    return this.wayTags.get(wayId);
  }

  private node(p: LngLat, id?: number): number {
    const key = id !== undefined ? `n${id}` : `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
    let i = this.nodeIndex.get(key);
    if (i === undefined) {
      i = this.coords.length;
      this.coords.push(p);
      this.adj.push([]);
      this.nodeIndex.set(key, i);
      // also index by coordinate so ways without node ids still connect
      if (id !== undefined) this.nodeIndex.set(`${p[0].toFixed(7)},${p[1].toFixed(7)}`, i);
    }
    return i;
  }

  addWays(ways: (OsmWay & { nodeIds?: number[] })[]): number {
    const added: Edge[] = [];
    for (const w of ways) {
      if (this.loadedWays.has(w.id)) continue;
      if (!w.tags.highway) continue;
      if (w.tags.area === "yes") continue;
      this.loadedWays.add(w.id);
      this.wayTags.set(w.id, w.tags);
      let prev = -1;
      w.geometry.forEach((p, k) => {
        const coordKey = `${p[0].toFixed(7)},${p[1].toFixed(7)}`;
        const existing = this.nodeIndex.get(coordKey);
        const idx = existing ?? this.node(p, w.nodeIds?.[k]);
        if (prev >= 0 && prev !== idx) {
          const a = this.coords[prev];
          const b = this.coords[idx];
          const e: Edge = { id: this.edges.length, a: prev, b: idx, len: distM(a, b), wayId: w.id, minX: Math.min(a[0], b[0]), minY: Math.min(a[1], b[1]), maxX: Math.max(a[0], b[0]), maxY: Math.max(a[1], b[1]) };
          this.edges.push(e);
          this.adj[prev].push({ to: idx, edge: e.id });
          this.adj[idx].push({ to: prev, edge: e.id });
          added.push(e);
        }
        prev = idx;
      });
    }
    if (added.length) this.tree.load(added);
    return added.length;
  }

  /** Snap a point to the nearest edge (projected), searching up to maxM metres. */
  snap(p: LngLat, maxM = 500): Snap | null {
    const kx = Math.cos(p[1] * DEG);
    for (const r of [30, 100, 250, maxM]) {
      const dLat = r / (R * DEG);
      const dLon = dLat / Math.max(0.1, kx);
      const cands = this.tree.search({ minX: p[0] - dLon, minY: p[1] - dLat, maxX: p[0] + dLon, maxY: p[1] + dLat });
      let best: Snap | null = null;
      for (const e of cands) {
        const a = this.coords[e.a];
        const b = this.coords[e.b];
        // project in a local equirectangular frame
        const ax = (a[0] - p[0]) * kx;
        const ay = a[1] - p[1];
        const bx = (b[0] - p[0]) * kx;
        const by = b[1] - p[1];
        const dx = bx - ax;
        const dy = by - ay;
        const L2 = dx * dx + dy * dy;
        const t = L2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
        const q: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const d = distM(p, q);
        if (!best || d < best.distM) best = { edge: e.id, t, point: q, distM: d };
      }
      if (best && best.distM <= r) return best;
    }
    return null;
  }

  /** A* shortest path between two snapped points (cost = length). */
  shortest(from: Snap, to: Snap): Leg {
    const eF = this.edges[from.edge];
    const eT = this.edges[to.edge];
    // same edge: walk along it directly
    if (from.edge === to.edge) {
      const direct = Math.abs(to.t - from.t) * eF.len;
      return { ok: true, path: [from.point, to.point], wayIds: [eF.wayId], lengthM: direct };
    }
    const START = -1;
    const goal = to.point;
    const g = new Map<number, number>();
    const came = new Map<number, { prev: number; edge: number }>();
    const heap = new MinHeap();
    // virtual start connects to both ends of its edge
    const startCosts: [number, number][] = [
      [eF.a, from.t * eF.len],
      [eF.b, (1 - from.t) * eF.len],
    ];
    for (const [nd, c] of startCosts) {
      if (c < (g.get(nd) ?? Infinity)) {
        g.set(nd, c);
        came.set(nd, { prev: START, edge: eF.id });
        heap.push(nd, c + distM(this.coords[nd], goal));
      }
    }
    const endCost = new Map<number, number>([
      [eT.a, to.t * eT.len],
      [eT.b, (1 - to.t) * eT.len],
    ]);
    let bestEnd = -1;
    let bestTotal = Infinity;
    const closed = new Set<number>();
    while (heap.size) {
      const [u, f] = heap.pop()!;
      if (f >= bestTotal) break;
      if (closed.has(u)) continue;
      closed.add(u);
      const gu = g.get(u)!;
      const ec = endCost.get(u);
      if (ec !== undefined && gu + ec < bestTotal) {
        bestTotal = gu + ec;
        bestEnd = u;
      }
      for (const { to: v, edge } of this.adj[u]) {
        const nv = gu + this.edges[edge].len;
        if (nv < (g.get(v) ?? Infinity)) {
          g.set(v, nv);
          came.set(v, { prev: u, edge });
          heap.push(v, nv + distM(this.coords[v], goal));
        }
      }
    }
    if (bestEnd < 0) return { ok: false, path: [from.point, to.point], wayIds: [-1], lengthM: distM(from.point, to.point) };
    const nodes: number[] = [];
    const ways: number[] = [];
    let cur = bestEnd;
    while (cur !== START) {
      nodes.push(cur);
      const c = came.get(cur)!;
      ways.push(this.edges[c.edge].wayId);
      cur = c.prev;
    }
    nodes.reverse();
    ways.reverse();
    const path: LngLat[] = [from.point, ...nodes.map((n) => this.coords[n]), to.point];
    const wayIds = [...ways, eT.wayId];
    return { ok: true, path, wayIds, lengthM: bestTotal };
  }

  /** Route through waypoints; closeLoop routes last -> first (SPEC 4.2 steps 2-4). */
  route(waypoints: LngLat[], opts: { closeLoop: boolean; maxSnapM?: number }): RouteResult {
    const snaps = waypoints.map((w) => this.snap(w, opts.maxSnapM ?? 500));
    const legs: Leg[] = [];
    const pairs: [number, number][] = [];
    for (let i = 1; i < waypoints.length; i++) pairs.push([i - 1, i]);
    if (opts.closeLoop && waypoints.length >= 3) pairs.push([waypoints.length - 1, 0]);
    for (const [i, j] of pairs) {
      const a = snaps[i];
      const b = snaps[j];
      if (!a || !b) legs.push({ ok: false, path: [a?.point ?? waypoints[i], b?.point ?? waypoints[j]], wayIds: [-1], lengthM: distM(waypoints[i], waypoints[j]) });
      else legs.push(this.shortest(a, b));
    }
    const polyline: LngLat[] = [];
    const wayIds: number[] = [];
    for (const leg of legs) {
      leg.path.forEach((p, k) => {
        const last = polyline[polyline.length - 1];
        if (last && Math.abs(last[0] - p[0]) < 1e-9 && Math.abs(last[1] - p[1]) < 1e-9) return;
        polyline.push(p);
        wayIds.push(leg.wayIds[Math.min(k, leg.wayIds.length - 1)] ?? -1);
      });
    }
    const closed = opts.closeLoop && waypoints.length >= 3;
    if (closed && polyline.length > 1) {
      const a = polyline[0];
      const b = polyline[polyline.length - 1];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) {
        polyline.pop();
        wayIds.pop();
      }
    }
    return { polyline, wayIds, legs, ok: legs.every((l) => l.ok), closed, snapped: snaps.map((s, i) => s?.point ?? waypoints[i]) };
  }
}

class MinHeap {
  private a: [number, number][] = [];
  get size() {
    return this.a.length;
  }
  push(v: number, p: number) {
    const a = this.a;
    a.push([v, p]);
    let i = a.length - 1;
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (a[j][1] <= a[i][1]) break;
      [a[i], a[j]] = [a[j], a[i]];
      i = j;
    }
  }
  pop(): [number, number] | undefined {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l][1] < a[m][1]) m = l;
        if (r < a.length && a[r][1] < a[m][1]) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}
