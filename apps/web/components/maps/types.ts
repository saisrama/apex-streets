import type { LngLat } from "@apex/shared";

export interface MapLine {
  id: string;
  path: LngLat[];
  color: string;
  weight: number;
  opacity?: number;
  dashed?: boolean;
  zIndex?: number;
  /** clickable route line (double-click inserts a waypoint) */
  interactive?: boolean;
}

export interface MapPolygon {
  id: string;
  ring: LngLat[];
  color: string;
  fillOpacity: number;
}

export type MarkerKind = "waypoint" | "waypoint-first" | "turn" | "box" | "sc" | "flag" | "cursor" | "label" | "paddock" | "note";

export interface MapMarker {
  id: string;
  pos: LngLat;
  kind: MarkerKind;
  label?: string;
  title?: string;
  draggable?: boolean;
}

export interface MapViewProps {
  initialCenter: LngLat;
  initialZoom: number;
  lines: MapLine[];
  polygons: MapPolygon[];
  markers: MapMarker[];
  flyTo: { pos: LngLat; zoom?: number; bounds?: [LngLat, LngLat]; key: number } | null;
  onMapClick: (p: LngLat) => void;
  onMapRightClick: () => void;
  onMarkerClick: (id: string) => void;
  onMarkerDrag: (id: string, p: LngLat) => void;
  onLineDblClick: (lineId: string, p: LngLat) => void;
  onReady?: (info: { kind: "google" | "leaflet"; map: unknown }) => void;
  onError?: (msg: string) => void;
}

export const MARKER_STYLE: Record<MarkerKind, { bg: string; fg: string; size: number; shape: "circle" | "pill" | "square" }> = {
  waypoint: { bg: "#ffffff", fg: "#111827", size: 14, shape: "circle" },
  "waypoint-first": { bg: "#e10600", fg: "#ffffff", size: 18, shape: "circle" },
  turn: { bg: "#111827", fg: "#ffffff", size: 20, shape: "pill" },
  box: { bg: "#2563eb", fg: "#ffffff", size: 14, shape: "square" },
  sc: { bg: "#f59e0b", fg: "#111827", size: 16, shape: "pill" },
  flag: { bg: "#ffffff", fg: "#111827", size: 22, shape: "pill" },
  cursor: { bg: "#e10600", fg: "#ffffff", size: 14, shape: "circle" },
  label: { bg: "rgba(17,24,39,0.85)", fg: "#ffffff", size: 16, shape: "pill" },
  paddock: { bg: "#7c3aed", fg: "#ffffff", size: 18, shape: "pill" },
  note: { bg: "#e10600", fg: "#ffffff", size: 16, shape: "pill" },
};

/** Marker element (shared by Google AdvancedMarkerElement content and Leaflet divIcon). */
export function markerHtml(m: MapMarker): string {
  const s = MARKER_STYLE[m.kind];
  const label = m.kind === "flag" ? "🏁" : (m.label ?? "");
  const pad = s.shape === "pill" && label ? "0 6px" : "0";
  const radius = s.shape === "circle" ? "50%" : s.shape === "square" ? "3px" : "999px";
  const minW = `${s.size}px`;
  const border = m.kind.startsWith("waypoint") ? "2px solid #111827" : "1px solid rgba(255,255,255,0.7)";
  return `<div title="${escapeHtml(m.title ?? label)}" style="transform:translate(-50%,-50%);min-width:${minW};height:${s.size}px;line-height:${s.size}px;padding:${pad};border-radius:${radius};background:${s.bg};color:${s.fg};font:600 11px/1 system-ui,sans-serif;display:flex;align-items:center;justify-content:center;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.4);border:${border};cursor:${m.draggable ? "grab" : "pointer"}">${escapeHtml(label)}</div>`;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
