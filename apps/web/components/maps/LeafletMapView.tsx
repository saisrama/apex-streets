"use client";
import { useEffect, useRef } from "react";
import type * as Leaflet from "leaflet";
import "leaflet/dist/leaflet.css";
import type { LngLat } from "@apex/shared";
import { markerHtml, type MapViewProps } from "./types";

const ll = (p: LngLat): [number, number] => [p[1], p[0]];

/**
 * SPEC-DEVIATION: fallback map when no Google browser key is configured. OSM tiles + Leaflet so
 * drawing, routing (OSM data) and analysis still work. No Google content is ever shown here.
 */
export default function LeafletMapView(props: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const layers = useRef<{ lines: Map<string, Leaflet.Polyline>; polys: Map<string, Leaflet.Polygon>; markers: Map<string, Leaflet.Marker> }>({ lines: new Map(), polys: new Map(), markers: new Map() });
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    let disposed = false;
    (async () => {
      const L = (await import("leaflet")).default;
      if (disposed || !el.current) return;
      LRef.current = L;
      const map = L.map(el.current, { doubleClickZoom: false, zoomControl: true, attributionControl: true }).setView(ll(cb.current.initialCenter), cb.current.initialZoom);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).addTo(map);
      map.on("click", (e: Leaflet.LeafletMouseEvent) => cb.current.onMapClick([e.latlng.lng, e.latlng.lat]));
      map.on("contextmenu", () => cb.current.onMapRightClick());
      mapRef.current = map;
      cb.current.onReady?.({ kind: "leaflet", map });
      sync();
    })();
    return () => {
      disposed = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layers.current = { lines: new Map(), polys: new Map(), markers: new Map() };
    };
  }, []);

  function sync() {
    const L = LRef.current;
    const map = mapRef.current;
    if (!L || !map) return;
    const { lines, polygons, markers } = cb.current;
    const lay = layers.current;

    const seenL = new Set<string>();
    for (const ln of lines) {
      seenL.add(ln.id);
      const opts: Leaflet.PolylineOptions = { color: ln.color, weight: ln.weight, opacity: ln.opacity ?? 1, dashArray: ln.dashed ? "6 6" : undefined, interactive: !!ln.interactive };
      let pl = lay.lines.get(ln.id);
      if (!pl) {
        pl = L.polyline(ln.path.map(ll), opts).addTo(map);
        const id = ln.id;
        pl.on("dblclick", (e: Leaflet.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          cb.current.onLineDblClick(id, [e.latlng.lng, e.latlng.lat]);
        });
        pl.on("click", (e: Leaflet.LeafletMouseEvent) => L.DomEvent.stopPropagation(e));
        lay.lines.set(ln.id, pl);
      } else {
        pl.setLatLngs(ln.path.map(ll));
        pl.setStyle(opts);
      }
    }
    for (const [id, pl] of lay.lines) if (!seenL.has(id)) { pl.remove(); lay.lines.delete(id); }

    const seenP = new Set<string>();
    for (const pg of polygons) {
      seenP.add(pg.id);
      let p = lay.polys.get(pg.id);
      const opts = { color: pg.color, weight: 1, fillOpacity: pg.fillOpacity, interactive: false };
      if (!p) {
        p = L.polygon(pg.ring.map(ll), opts).addTo(map);
        lay.polys.set(pg.id, p);
      } else {
        p.setLatLngs(pg.ring.map(ll));
        p.setStyle(opts);
      }
    }
    for (const [id, p] of lay.polys) if (!seenP.has(id)) { p.remove(); lay.polys.delete(id); }

    const seenM = new Set<string>();
    for (const m of markers) {
      seenM.add(m.id);
      const html = markerHtml(m);
      let mk = lay.markers.get(m.id);
      const icon = L.divIcon({ html, className: "apex-marker", iconSize: [0, 0] });
      if (!mk) {
        mk = L.marker(ll(m.pos), { icon, draggable: !!m.draggable, keyboard: true, zIndexOffset: m.kind.startsWith("waypoint") || m.kind === "flag" ? 1000 : m.kind === "cursor" ? 2000 : 0 }).addTo(map);
        const id = m.id;
        mk.on("click", (e: Leaflet.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e);
          cb.current.onMarkerClick(id);
        });
        mk.on("dragend", () => {
          const p = mk!.getLatLng();
          cb.current.onMarkerDrag(id, [p.lng, p.lat]);
        });
        (mk as unknown as { _apexHtml: string })._apexHtml = html;
        lay.markers.set(m.id, mk);
      } else {
        mk.setLatLng(ll(m.pos));
        const prev = (mk as unknown as { _apexHtml: string })._apexHtml;
        if (prev !== html) {
          mk.setIcon(icon);
          (mk as unknown as { _apexHtml: string })._apexHtml = html;
        }
        if (m.draggable) mk.dragging?.enable();
        else mk.dragging?.disable();
      }
    }
    for (const [id, mk] of lay.markers) if (!seenM.has(id)) { mk.remove(); lay.markers.delete(id); }
  }

  useEffect(() => {
    sync();
  });

  useEffect(() => {
    const map = mapRef.current;
    const f = props.flyTo;
    if (!map || !f) return;
    if (f.bounds) map.flyToBounds([ll(f.bounds[0]), ll(f.bounds[1])], { padding: [40, 40], duration: 0.8 });
    else map.flyTo(ll(f.pos), f.zoom ?? Math.max(map.getZoom(), 16), { duration: 0.8 });
  }, [props.flyTo]);

  return <div ref={el} className="absolute inset-0" role="application" aria-label="Circuit map" />;
}
