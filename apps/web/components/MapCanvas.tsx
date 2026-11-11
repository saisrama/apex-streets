"use client";
import dynamic from "next/dynamic";
import { useMemo } from "react";
import type { AnalysisResult, LngLat, Severity } from "@apex/shared";
import type { RouteResult } from "@/lib/providers/roadProvider";
import type { MapLine, MapMarker, MapPolygon, MapViewProps } from "./maps/types";

const LeafletMapView = dynamic(() => import("./maps/LeafletMapView"), { ssr: false });
const GoogleMapView = dynamic(() => import("./maps/GoogleMapView"), { ssr: false });

export const SEV_COLOR: Record<Severity, string> = { green: "#16a34a", amber: "#f59e0b", red: "#dc2626" };

export interface Layers {
  feasibility: boolean;
  turns: boolean;
  straights: boolean;
  pit: boolean;
  corridor: boolean;
}

interface Props {
  kind: "google" | "leaflet";
  initialCenter: LngLat;
  initialZoom: number;
  waypoints: LngLat[];
  closed: boolean;
  route: RouteResult | null;
  result: AnalysisResult | null;
  layers: Layers;
  pitIndex: number;
  cursorS: number | null;
  flyTo: MapViewProps["flyTo"];
  onMapClick: (p: LngLat) => void;
  onRemoveLast: () => void;
  onWaypointClick: (i: number) => void;
  onWaypointDrag: (i: number, p: LngLat) => void;
  onInsert: (p: LngLat) => void;
  onStartFinishDrag: (p: LngLat) => void;
  onTurnClick: (n: number) => void;
  onReady?: MapViewProps["onReady"];
  onError?: MapViewProps["onError"];
}

export function pathIndexAt(result: AnalysisResult, s: number): number {
  const n = result.path.length;
  const i = Math.round(s / result.geometry.sampleDs);
  return ((i % n) + n) % n;
}

function slicePath(result: AnalysisResult, s0: number, s1: number): LngLat[] {
  const n = result.path.length;
  const ds = result.geometry.sampleDs;
  const L = n * ds;
  let a = s0;
  let b = s1;
  if (b < a) b += L;
  const out: LngLat[] = [];
  for (let s = a; s <= b + 1e-6; s += ds) out.push(result.path[pathIndexAt(result, s)]);
  if (out.length === 1) out.push(result.path[pathIndexAt(result, b)]);
  a = 0;
  return out;
}

export default function MapCanvas(p: Props) {
  const { result, route, layers } = p;

  const { lines, markers, polygons } = useMemo(() => {
    const lines: MapLine[] = [];
    const markers: MapMarker[] = [];
    const polygons: MapPolygon[] = [];

    // ---- route / feasibility colouring
    if (result && layers.feasibility && result.samples.length > 1) {
      // group consecutive samples with the same severity into coloured runs
      const S = result.samples;
      const n = result.path.length;
      let runStart = 0;
      for (let k = 1; k <= S.length; k++) {
        if (k < S.length && S[k].severity === S[runStart].severity) continue;
        const s0 = S[runStart].s;
        const s1 = k < S.length ? S[k].s : result.closed ? n * result.geometry.sampleDs : S[S.length - 1].s;
        lines.push({ id: `feas-${runStart}`, path: slicePath(result, s0, s1), color: SEV_COLOR[S[runStart].severity], weight: 6, zIndex: 5, interactive: true });
        runStart = k;
      }
    } else if (route && route.polyline.length > 1) {
      route.legs.forEach((leg, i) => lines.push({ id: `leg-${i}`, path: leg.path, color: leg.ok ? "#e10600" : "#6b7280", weight: 5, dashed: !leg.ok, zIndex: 5, interactive: true }));
    }

    if (result) {
      if (layers.straights) {
        result.geometry.straights.forEach((st, i) => lines.push({ id: `st-${i}`, path: slicePath(result, st.s0, st.s1), color: "#ffffff", weight: 14, opacity: 0.35, zIndex: 2 }));
        result.score.overtakingZones.forEach((z, i) => lines.push({ id: `ot-${i}`, path: slicePath(result, z.s0, z.s1), color: "#a855f7", weight: 18, opacity: 0.3, zIndex: 1 }));
      }
      if (layers.corridor) {
        // corridor-width heat strip: red < 16 m, amber 16-28 m, green >= 28 m (room for a pit complex)
        const S = result.samples;
        for (let i = 0; i < S.length; i++) {
          const a = S[i];
          const b = S[(i + 1) % S.length];
          if (i === S.length - 1 && !result.closed) break;
          const color = a.corridorM >= 28 ? "#22c55e" : a.corridorM >= 16 ? "#facc15" : "#ef4444";
          lines.push({ id: `cor-${i}`, path: [a.lngLat, b.lngLat], color, weight: 16, opacity: 0.35, zIndex: 0 });
        }
      }
      if (layers.turns) {
        for (const c of result.geometry.corners) markers.push({ id: `turn-${c.number}`, pos: c.apexLngLat, kind: "turn", label: `T${c.number}`, title: c.name });
      }
      if (result.closed) {
        markers.push({ id: "sf", pos: result.path[0], kind: "flag", draggable: true, title: "Start/finish line (drag along the track)" });
      }

      // ---- pit complex layer
      const pit = result.pitCandidates[p.pitIndex];
      if (layers.pit && pit) {
        lines.push({ id: "pit-lane", path: pit.lane.polyline, color: "#2563eb", weight: 5, zIndex: 6 });
        lines.push({ id: "pit-entry", path: pit.entry.roadPolyline, color: "#2563eb", weight: 3, dashed: true, zIndex: 6 });
        lines.push({ id: "pit-exit", path: pit.exit.roadPolyline, color: "#2563eb", weight: 3, dashed: true, zIndex: 6 });
        polygons.push({ id: "garages", ring: pit.garageFootprint.ring, color: "#2563eb", fillOpacity: 0.35 });
        if (pit.paddock) polygons.push({ id: "paddock", ring: pit.paddock.ring, color: "#7c3aed", fillOpacity: 0.25 });
        if (pit.paddock) markers.push({ id: "paddock-label", pos: pit.paddock.centroid, kind: "paddock", label: "Paddock", title: `${Math.round(pit.paddock.areaM2).toLocaleString()} m2, ${pit.paddock.availability}` });
        const at = (s: number) => result.path[pathIndexAt(result, s)];
        markers.push({ id: "sc1", pos: at(pit.entry.sc1), kind: "sc", label: "SC1", title: "Safety Car line 1 (pit entry starts)" });
        markers.push({ id: "sc2", pos: at(pit.exit.sc2), kind: "sc", label: "SC2", title: "Safety Car line 2 (pit exit ends)" });
        markers.push({ id: "pl-in", pos: pit.lane.polyline[0], kind: "label", label: `${pit.speedLimitKph}`, title: "Pit speed limit starts" });
        markers.push({ id: "pl-out", pos: pit.lane.polyline[pit.lane.polyline.length - 1], kind: "label", label: "END", title: "Pit speed limit ends" });
        pit.boxes.forEach((b) => markers.push({ id: `box-${b.team}`, pos: b.centre, kind: "box", label: String(b.team), title: `Team ${b.team} box` }));
        // grid span
        const g = pit.grid;
        lines.push({ id: "grid", path: slicePath(result, g.startLineS - g.gridLengthM, g.startLineS), color: "#f8fafc", weight: 10, opacity: 0.85, dashed: true, zIndex: 7 });
      }

      // ---- cursor from the profile chart
      if (p.cursorS !== null) markers.push({ id: "cursor", pos: result.path[pathIndexAt(result, p.cursorS)], kind: "cursor", title: "Cursor" });
    }

    // ---- waypoints
    p.waypoints.forEach((w, i) => markers.push({ id: `wp-${i}`, pos: w, kind: i === 0 ? "waypoint-first" : "waypoint", draggable: true, label: i === 0 ? "1" : "", title: i === 0 ? (p.closed ? "First waypoint" : "First waypoint (click to close the loop)") : `Waypoint ${i + 1} (drag to reroute)` }));
    return { lines, markers, polygons };
  }, [result, route, layers, p.pitIndex, p.cursorS, p.waypoints, p.closed]);

  const viewProps: MapViewProps = {
    initialCenter: p.initialCenter,
    initialZoom: p.initialZoom,
    lines,
    polygons,
    markers,
    flyTo: p.flyTo,
    onMapClick: p.onMapClick,
    onMapRightClick: p.onRemoveLast,
    onMarkerClick: (id) => {
      if (id.startsWith("wp-")) p.onWaypointClick(Number(id.slice(3)));
      else if (id.startsWith("turn-")) p.onTurnClick(Number(id.slice(5)));
    },
    onMarkerDrag: (id, pos) => {
      if (id.startsWith("wp-")) p.onWaypointDrag(Number(id.slice(3)), pos);
      else if (id === "sf") p.onStartFinishDrag(pos);
    },
    onLineDblClick: (_id, pos) => p.onInsert(pos),
    onReady: p.onReady,
    onError: p.onError,
  };

  return p.kind === "google" ? <GoogleMapView {...viewProps} /> : <LeafletMapView {...viewProps} />;
}
