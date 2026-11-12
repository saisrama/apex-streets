"use client";
import { useEffect, useRef } from "react";
import type { LngLat } from "@apex/shared";
import { GOOGLE_MAP_ID, loadGoogle } from "@/lib/googleMaps";
import { markerHtml, type MapViewProps } from "./types";

const gl = (p: LngLat): google.maps.LatLngLiteral => ({ lat: p[1], lng: p[0] });

/**
 * Google Maps view. SPEC 2.4: the Drawing Library is removed, so click-to-draw uses map click
 * listeners, google.maps.Polyline and AdvancedMarkerElement.
 */
export default function GoogleMapView(props: MapViewProps) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<google.maps.Map | null>(null);
  const layers = useRef<{ lines: Map<string, google.maps.Polyline>; polys: Map<string, google.maps.Polygon>; markers: Map<string, { m: google.maps.marker.AdvancedMarkerElement; html: string }> }>({
    lines: new Map(),
    polys: new Map(),
    markers: new Map(),
  });
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => {
    let disposed = false;
    loadGoogle()
      .then((g) => {
        if (disposed || !el.current) return;
        const map = new g.Map(el.current, {
          center: gl(cb.current.initialCenter),
          zoom: cb.current.initialZoom,
          mapId: GOOGLE_MAP_ID,
          disableDoubleClickZoom: true,
          clickableIcons: false,
          streetViewControl: false,
          mapTypeControl: true,
          fullscreenControl: false,
          gestureHandling: "greedy",
        });
        map.addListener("click", (e: google.maps.MapMouseEvent) => e.latLng && cb.current.onMapClick([e.latLng.lng(), e.latLng.lat()]));
        map.addListener("rightclick", () => cb.current.onMapRightClick());
        mapRef.current = map;
        cb.current.onReady?.({ kind: "google", map });
        sync();
      })
      .catch((e) => cb.current.onError?.(String(e?.message ?? e)));
    return () => {
      disposed = true;
      const lay = layers.current;
      lay.lines.forEach((l) => l.setMap(null));
      lay.polys.forEach((p) => p.setMap(null));
      lay.markers.forEach(({ m }) => (m.map = null));
      layers.current = { lines: new Map(), polys: new Map(), markers: new Map() };
      mapRef.current = null;
    };
  }, []);

  function sync() {
    const map = mapRef.current;
    if (!map) return;
    const { lines, polygons, markers } = cb.current;
    const lay = layers.current;

    const seenL = new Set<string>();
    for (const ln of lines) {
      seenL.add(ln.id);
      const opts: google.maps.PolylineOptions = {
        path: ln.path.map(gl),
        strokeColor: ln.color,
        strokeWeight: ln.weight,
        strokeOpacity: ln.dashed ? 0 : (ln.opacity ?? 1),
        zIndex: ln.zIndex ?? 1,
        clickable: !!ln.interactive,
        icons: ln.dashed ? [{ icon: { path: "M 0,-1 0,1", strokeOpacity: ln.opacity ?? 1, strokeColor: ln.color, scale: ln.weight }, offset: "0", repeat: `${ln.weight * 4}px` }] : undefined,
      };
      let pl = lay.lines.get(ln.id);
      if (!pl) {
        pl = new google.maps.Polyline({ ...opts, map });
        const id = ln.id;
        pl.addListener("dblclick", (e: google.maps.PolyMouseEvent) => e.latLng && cb.current.onLineDblClick(id, [e.latLng.lng(), e.latLng.lat()]));
        lay.lines.set(ln.id, pl);
      } else pl.setOptions(opts);
    }
    for (const [id, pl] of lay.lines) if (!seenL.has(id)) { pl.setMap(null); lay.lines.delete(id); }

    const seenP = new Set<string>();
    for (const pg of polygons) {
      seenP.add(pg.id);
      const opts: google.maps.PolygonOptions = { paths: pg.ring.map(gl), strokeColor: pg.color, strokeWeight: 1, fillColor: pg.color, fillOpacity: pg.fillOpacity, clickable: false };
      let p = lay.polys.get(pg.id);
      if (!p) {
        p = new google.maps.Polygon({ ...opts, map });
        lay.polys.set(pg.id, p);
      } else p.setOptions(opts);
    }
    for (const [id, p] of lay.polys) if (!seenP.has(id)) { p.setMap(null); lay.polys.delete(id); }

    const seenM = new Set<string>();
    for (const m of markers) {
      seenM.add(m.id);
      const html = markerHtml(m);
      const cur = lay.markers.get(m.id);
      if (!cur) {
        const content = document.createElement("div");
        content.innerHTML = html;
        const mk = new google.maps.marker.AdvancedMarkerElement({ map, position: gl(m.pos), content, gmpDraggable: !!m.draggable, title: m.title ?? m.label ?? "", zIndex: m.kind.startsWith("waypoint") || m.kind === "flag" ? 1000 : m.kind === "cursor" ? 2000 : 1 });
        const id = m.id;
        mk.addListener("click", () => cb.current.onMarkerClick(id));
        mk.addListener("dragend", () => {
          const p = mk.position as google.maps.LatLngLiteral | google.maps.LatLng | null;
          if (!p) return;
          const lat = typeof (p as google.maps.LatLng).lat === "function" ? (p as google.maps.LatLng).lat() : (p as google.maps.LatLngLiteral).lat;
          const lng = typeof (p as google.maps.LatLng).lng === "function" ? (p as google.maps.LatLng).lng() : (p as google.maps.LatLngLiteral).lng;
          cb.current.onMarkerDrag(id, [lng, lat]);
        });
        lay.markers.set(m.id, { m: mk, html });
      } else {
        cur.m.position = gl(m.pos);
        cur.m.gmpDraggable = !!m.draggable;
        if (cur.html !== html) {
          (cur.m.content as HTMLElement).innerHTML = html;
          cur.html = html;
        }
      }
    }
    for (const [id, { m }] of lay.markers) if (!seenM.has(id)) { m.map = null; lay.markers.delete(id); }
  }

  useEffect(() => {
    sync();
  });

  useEffect(() => {
    const map = mapRef.current;
    const f = props.flyTo;
    if (!map || !f) return;
    if (f.bounds) {
      const b = new google.maps.LatLngBounds(gl(f.bounds[0]), gl(f.bounds[1]));
      map.fitBounds(b, 40);
    } else {
      map.panTo(gl(f.pos));
      map.setZoom(f.zoom ?? Math.max(map.getZoom() ?? 15, 16));
    }
  }, [props.flyTo]);

  return <div ref={el} className="absolute inset-0" role="application" aria-label="Circuit map" />;
}
