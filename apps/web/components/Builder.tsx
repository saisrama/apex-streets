"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { defaultConfig, type AnalysisResult, type LngLat, type OsmFeatures, type Overrides, type StoredCircuit } from "@apex/shared";
import { distM } from "@apex/osm";
import { engine } from "@/lib/engineClient";
import { hasGoogle } from "@/lib/googleMaps";
import { OsmGraphProvider } from "@/lib/providers/osmGraphProvider";
import { OsmFeatureProvider } from "@/lib/providers/osmFeatureProvider";
import { ServerElevationProvider } from "@/lib/providers/elevationProvider";
import type { RouteResult } from "@/lib/providers/roadProvider";
import { editTokenKey, emptyDraft, encodeShareId, fromStored, loadLocal, saveLocal, toStored, type CircuitDraft } from "@/lib/circuitState";
import { fmtDist, fmtLap, type Units } from "@/lib/units";
import MapCanvas, { pathIndexAt, type Layers } from "./MapCanvas";
import AnalysisPanel from "./AnalysisPanel";
import FeasibilityPanel from "./FeasibilityPanel";
import PitPanel from "./PitPanel";
import ScoreRadar from "./ScoreRadar";
import { Btn } from "./ui";
import type { MapViewProps } from "./maps/types";

const ProfileChart = dynamic(() => import("./ProfileChart"), { ssr: false });
const DriveMode = dynamic(() => import("./DriveMode"), { ssr: false });

type Tab = "Analysis" | "Feasibility" | "Pit & Grid" | "Score";
const TABS: Tab[] = ["Analysis", "Feasibility", "Pit & Grid", "Score"];
const DEFAULT_CENTER: LngLat = [7.4246, 43.7384]; // Monaco

/** Example: a loop through the Monaco streets (hand-drawn waypoints, routed on OSM). */
const EXAMPLE: LngLat[] = [
  [7.42136, 43.7354], [7.42166, 43.73682], [7.42401, 43.73735], [7.42643, 43.73788], [7.42771, 43.73898], [7.4273, 43.7396],
  [7.428, 43.7403], [7.43036, 43.74089], [7.42988, 43.73912], [7.4287, 43.7381], [7.42582, 43.73727], [7.42303, 43.73686],
  [7.4218, 43.736], [7.42223, 43.73501], [7.42241, 43.734], [7.4233, 43.73282], [7.42262, 43.73255], [7.4219, 43.7333],
];

const routeSig = (r: RouteResult | null) => (r ? `${r.polyline.length}:${r.closed}:${r.polyline[0]?.join()}:${r.polyline[Math.floor(r.polyline.length / 2)]?.join()}` : "");

export default function Builder({ initial, sharedId }: { initial?: StoredCircuit; sharedId?: string }) {
  const [draft, setDraftRaw] = useState<CircuitDraft>(() => (initial ? fromStored(initial) : emptyDraft()));
  const past = useRef<CircuitDraft[]>([]);
  const future = useRef<CircuitDraft[]>([]);
  const [, force] = useState(0);
  const [hydrated, setHydrated] = useState(false);

  const [route, setRoute] = useState<RouteResult | null>(null);
  const [routing, setRouting] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [features, setFeatures] = useState<{ sig: string; data: OsmFeatures } | null>(null);
  const [paddock, setPaddock] = useState<{ sig: string; data: OsmFeatures } | null>(null);
  const [featureError, setFeatureError] = useState<string | null>(null);
  const [elevation, setElevation] = useState<{ sig: string; stepM: number; values: number[]; source: string } | null>(null);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [tab, setTab] = useState<Tab>("Analysis");
  const [units, setUnits] = useState<Units>("km");
  const [layers, setLayers] = useState<Layers>({ feasibility: true, turns: true, straights: true, pit: true, corridor: false });
  const [cursorS, setCursorS] = useState<number | null>(null);
  const [flyTo, setFlyTo] = useState<MapViewProps["flyTo"]>(null);
  const [driving, setDriving] = useState(false);
  const [mapKind, setMapKind] = useState<"google" | "leaflet">("leaflet");
  const [toast, setToast] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [search, setSearch] = useState("");

  const roads = useMemo(() => new OsmGraphProvider(), []);
  const feats = useMemo(() => new OsmFeatureProvider(), []);
  const elev = useMemo(() => new ServerElevationProvider(), []);

  // ---------- hydrate (localStorage) + map kind
  useEffect(() => {
    setMapKind(hasGoogle() ? "google" : "leaflet");
    if (!initial) {
      const local = loadLocal();
      if (local) setDraftRaw(local);
    }
    try {
      const u = localStorage.getItem("apex-streets:units");
      if (u === "mi" || u === "km") setUnits(u);
    } catch {
      /* ignore */
    }
    setHydrated(true);
  }, [initial]);

  useEffect(() => {
    if (hydrated && !sharedId) saveLocal(draft);
  }, [draft, hydrated, sharedId]);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 3500);
  };

  /** Mutate with undo history. */
  const setDraft = useCallback((fn: (d: CircuitDraft) => CircuitDraft) => {
    setDraftRaw((d) => {
      const next = fn(d);
      if (next === d) return d;
      past.current.push(d);
      if (past.current.length > 100) past.current.shift();
      future.current = [];
      return next;
    });
    force((x) => x + 1);
  }, []);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    setDraftRaw((d) => {
      future.current.push(d);
      return prev;
    });
    force((x) => x + 1);
  }, []);
  const redo = useCallback(() => {
    const nx = future.current.pop();
    if (!nx) return;
    setDraftRaw((d) => {
      past.current.push(d);
      return nx;
    });
    force((x) => x + 1);
  }, []);

  // ---------- routing (SPEC 4.2)
  const reqId = useRef(0);
  useEffect(() => {
    if (!hydrated) return;
    const wps = draft.waypoints;
    if (wps.length === 0) {
      setRoute(null);
      return;
    }
    const id = ++reqId.current;
    setRouting(true);
    setRouteError(null);
    const closeLoop = draft.closed && wps.length >= 3;
    roads
      .route(wps, { closeLoop })
      .then((r) => {
        if (id !== reqId.current) return;
        setRoute(wps.length >= 2 ? r : null);
        if (!r.ok && wps.length >= 2) setRouteError("Some legs could not follow a road (shown dashed). Move the waypoint closer to a street.");
      })
      .catch((e) => id === reqId.current && setRouteError(String(e?.message ?? e)))
      .finally(() => id === reqId.current && setRouting(false));
  }, [draft.waypoints, draft.closed, hydrated, roads]);

  const sig = routeSig(route);

  // ---------- corridor features + elevation once the loop is closed (one request per route change)
  useEffect(() => {
    if (!route || !route.closed || route.polyline.length < 3) return;
    const s = sig;
    const timer = window.setTimeout(async () => {
      setFeatureError(null);
      feats
        .corridor(route.polyline, defaultConfig.routing.corridorRadiusM)
        .then((data) => setFeatures({ sig: s, data }))
        .catch((e) => setFeatureError(String(e?.message ?? e)));
      try {
        const pts = await engine().elevationSamplePoints(route.polyline, true, defaultConfig.elevation.sampleStepM);
        const values = await elev.sample(pts);
        let L = 0;
        for (let i = 0; i < route.polyline.length; i++) L += distM(route.polyline[i], route.polyline[(i + 1) % route.polyline.length]);
        setElevation({ sig: s, stepM: L / values.length, values, source: elev.source });
      } catch {
        /* elevation optional */
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [sig, route, feats, elev]);

  // ---------- analysis in the worker (debounced 150 ms)
  const analysisId = useRef(0);
  useEffect(() => {
    if (!route || route.polyline.length < 2) {
      setResult(null);
      return;
    }
    const id = ++analysisId.current;
    const timer = window.setTimeout(async () => {
      setAnalysing(true);
      try {
        const r = await engine().analyse({
          centerline: route.polyline,
          closed: route.closed,
          direction: draft.direction,
          startFinishS: draft.startFinishS,
          features: features?.sig === sig ? features.data : { ways: roads.roadsNear(route.polyline), nodes: [] },
          paddockFeatures: paddock?.sig === sig ? paddock.data : undefined,
          elevation: elevation?.sig === sig ? { stepM: elevation.stepM, values: elevation.values } : undefined,
          overrides: draft.overrides,
          pitCandidateIndex: draft.pitCandidateIndex,
        });
        if (id === analysisId.current) {
          setResult(r);
          setAnalysisError(null);
        }
      } catch (e) {
        if (id === analysisId.current) {
          setResult(null);
          setAnalysisError(String((e as Error)?.message ?? e));
        }
      } finally {
        if (id === analysisId.current) setAnalysing(false);
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [route, sig, draft.direction, draft.startFinishS, draft.overrides, draft.pitCandidateIndex, features, paddock, elevation, roads]);

  // ---------- paddock search around pit candidates (wider query, SPEC 8.6)
  useEffect(() => {
    if (!result || !result.closed || !route || paddock?.sig === sig || features?.sig !== sig) return;
    const lanes = result.pitCandidates.slice(0, 3).flatMap((c) => c.lane.polyline);
    if (lanes.length < 2) return;
    const s = sig;
    feats
      .paddock(lanes, defaultConfig.paddock.searchRadiusM)
      .then((data) => setPaddock({ sig: s, data }))
      .catch(() => setPaddock({ sig: s, data: { ways: [], nodes: [] } }));
  }, [result, route, sig, paddock, features, feats]);

  // ---------- interactions
  const addWaypoint = (p: LngLat) => {
    if (draft.closed) {
      flash("Loop is closed. Double-click the line to insert a waypoint, or press Backspace to reopen.");
      return;
    }
    setDraft((d) => ({ ...d, waypoints: [...d.waypoints, p], startFinishS: undefined }));
  };
  const removeLast = useCallback(() => {
    setDraft((d) => {
      if (d.closed) return { ...d, closed: false, startFinishS: undefined };
      if (!d.waypoints.length) return d;
      return { ...d, waypoints: d.waypoints.slice(0, -1), startFinishS: undefined };
    });
  }, [setDraft]);
  const closeLoop = () => {
    if (draft.waypoints.length < 3) return flash("Place at least 3 waypoints first.");
    setDraft((d) => ({ ...d, closed: true, startFinishS: undefined }));
  };
  const insertAt = (p: LngLat) => {
    if (!route) return;
    let best = { leg: 0, d: Infinity };
    route.legs.forEach((leg, k) => {
      for (const q of leg.path) {
        const d = distM(p, q);
        if (d < best.d) best = { leg: k, d };
      }
    });
    setDraft((d) => {
      const w = d.waypoints.slice();
      w.splice(best.leg + 1, 0, p);
      return { ...d, waypoints: w, startFinishS: undefined };
    });
  };
  const moveStartFinish = (p: LngLat) => {
    if (!result) return;
    let bi = 0;
    let bd = Infinity;
    result.path.forEach((q, i) => {
      const d = distM(p, q);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    const L = result.path.length * result.geometry.sampleDs;
    setDraft((d) => ({ ...d, startFinishS: (result.startFinishS + bi * result.geometry.sampleDs) % L }));
  };
  const fly = useCallback(
    (s0: number, s1?: number) => {
      if (!result) return;
      const a = result.path[pathIndexAt(result, s0)];
      if (s1 === undefined || Math.abs(s1 - s0) < 5) return setFlyTo({ pos: a, zoom: 17, key: Date.now() });
      const pts: LngLat[] = [];
      const ds = result.geometry.sampleDs;
      const L = result.path.length * ds;
      const end = s1 >= s0 ? s1 : s1 + L;
      for (let s = s0; s <= end; s += ds * 4) pts.push(result.path[pathIndexAt(result, s)]);
      pts.push(result.path[pathIndexAt(result, s1)]);
      const xs = pts.map((q) => q[0]);
      const ys = pts.map((q) => q[1]);
      setFlyTo({ pos: a, bounds: [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], key: Date.now() });
    },
    [result],
  );
  const fitAll = () => {
    const pts = route?.polyline.length ? route.polyline : draft.waypoints;
    if (!pts.length) return;
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    setFlyTo({ pos: pts[0], bounds: [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], key: Date.now() });
  };

  // keyboard: Backspace remove last, Ctrl+Z / Ctrl+Y
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || driving) return;
      if (e.key === "Backspace") {
        e.preventDefault();
        removeLast();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [removeLast, undo, redo, driving]);

  // ---------- save / share (SPEC 12)
  const derived = (): StoredCircuit["result"] | undefined =>
    result
      ? { lengthM: Math.round(result.geometry.lengthM), turns: result.geometry.turnCount, score: Math.round(result.score.total * 10) / 10, subscores: Object.fromEntries(Object.entries(result.score.subscores).map(([k, v]) => [k, Math.round(v * 10) / 10])), grade: result.score.grade, verdict: result.score.verdict }
      : undefined;

  const save = async (): Promise<string | null> => {
    if (draft.waypoints.length < 2) {
      flash("Draw a circuit first.");
      return null;
    }
    const stored = toStored(draft, derived());
    const { id: _id, createdAt: _c, ...body } = stored;
    try {
      if (sharedId && !sharedId.startsWith("u.")) {
        const token = localStorage.getItem(editTokenKey(sharedId));
        if (token) {
          const res = await fetch(`/api/circuits/${sharedId}`, { method: "PUT", headers: { "content-type": "application/json", "x-edit-token": token }, body: JSON.stringify(body) });
          if (res.ok) {
            flash("Saved.");
            return `${location.origin}/c/${sharedId}`;
          }
        }
      }
      const res = await fetch("/api/circuits", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (res.ok) {
        const { id, editToken } = (await res.json()) as { id: string; editToken: string };
        try {
          localStorage.setItem(editTokenKey(id), editToken);
        } catch {
          /* ignore */
        }
        flash("Saved to the cloud.");
        return `${location.origin}/c/${id}`;
      }
    } catch {
      /* fall through */
    }
    // no database: encode the circuit in the URL
    flash("Saved as a self-contained link.");
    return `${location.origin}/c/${encodeShareId(stored)}`;
  };
  const share = async () => {
    const url = await save();
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      flash("Share link copied to the clipboard.");
    } catch {
      window.prompt("Share link", url);
    }
  };

  /** Start fresh: clear the circuit, its derived data, undo history and the saved local draft. */
  const resetAll = () => {
    if (draft.waypoints.length && !window.confirm("Start a new circuit? This clears the current circuit and its undo history. Saved share links are not affected.")) return;
    past.current = [];
    future.current = [];
    const fresh = emptyDraft();
    saveLocal(fresh);
    if (sharedId) {
      window.location.assign("/");
      return;
    }
    setDraftRaw(fresh);
    setRoute(null);
    setResult(null);
    setFeatures(null);
    setPaddock(null);
    setElevation(null);
    setFeatureError(null);
    setRouteError(null);
    setAnalysisError(null);
    setCursorS(null);
    setDriving(false);
    setTab("Analysis");
    force((x) => x + 1);
    flash("Started a new circuit. Click the map to place waypoints.");
  };

  const exportGeoJSON = () => {
    if (!result) return;
    const pit = result.pitCandidates[draft.pitCandidateIndex] ?? result.pitCandidates[0];
    const marks = [];
    for (let s = 0; s < result.geometry.lengthM; s += 50) marks.push({ type: "Feature", properties: { layer: "F1_DISTANCE_MARKS", distanceM: s }, geometry: { type: "Point", coordinates: result.path[pathIndexAt(result, s)] } });
    const fc = {
      type: "FeatureCollection",
      properties: { name: draft.name, engineVersion: result.engineVersion, note: "FIA-style layer names for presentation only; not a compliance drawing." },
      features: [
        { type: "Feature", properties: { layer: "F1_TRACK_CENTRELINE" }, geometry: { type: "LineString", coordinates: [...result.path, result.path[0]] } },
        { type: "Feature", properties: { layer: "F1_CONTROL_LINE" }, geometry: { type: "Point", coordinates: result.path[0] } },
        ...result.geometry.corners.map((c) => ({ type: "Feature", properties: { layer: "F1_TURN_NUMBERS", turn: c.number, name: c.name }, geometry: { type: "Point", coordinates: c.apexLngLat } })),
        ...marks,
        ...(pit
          ? [
              { type: "Feature", properties: { layer: "F1_PIT_LANE", speedLimitKph: pit.speedLimitKph }, geometry: { type: "LineString", coordinates: [...pit.entry.roadPolyline, ...pit.lane.polyline, ...pit.exit.roadPolyline] } },
              { type: "Feature", properties: { layer: "F1_SC_LINES", line: "SC1" }, geometry: { type: "Point", coordinates: result.path[pathIndexAt(result, pit.entry.sc1)] } },
              { type: "Feature", properties: { layer: "F1_SC_LINES", line: "SC2" }, geometry: { type: "Point", coordinates: result.path[pathIndexAt(result, pit.exit.sc2)] } },
              { type: "Feature", properties: { layer: "F1_GARAGES" }, geometry: { type: "Polygon", coordinates: [pit.garageFootprint.ring] } },
            ]
          : []),
      ],
    };
    const blob = new Blob([JSON.stringify(fc, null, 1)], { type: "application/geo+json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${draft.name.replace(/[^\w-]+/g, "_") || "circuit"}.geojson`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const doSearch = async () => {
    if (!search.trim()) return;
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(search)}`, { headers: { accept: "application/json" } });
      const data = (await res.json()) as { lon: string; lat: string }[];
      if (data[0]) setFlyTo({ pos: [Number(data[0].lon), Number(data[0].lat)], zoom: 15, key: Date.now() });
      else flash("Place not found.");
    } catch {
      flash("Search failed.");
    }
  };

  const initialCenter = useMemo<LngLat>(() => {
    const w = (initial?.waypoints as LngLat[] | undefined) ?? loadLocalSafe()?.waypoints ?? [];
    if (!w.length) return DEFAULT_CENTER;
    return [w.reduce((a, p) => a + p[0], 0) / w.length, w.reduce((a, p) => a + p[1], 0) / w.length];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydrated]);

  const pitIdx = Math.min(draft.pitCandidateIndex, Math.max(0, (result?.pitCandidates.length ?? 1) - 1));
  const status = routing ? "Loading OpenStreetMap roads and routing… (the public Overpass server can take up to a minute)" : analysing ? "Analysing…" : routeError ?? analysisError ?? null;

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      {/* top bar */}
      <header className="z-20 flex flex-wrap items-center gap-2 border-b border-zinc-200 bg-white px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900">
        <h1 className="text-base font-extrabold tracking-tight">
          <span className="text-[#e10600]">APEX</span> STREETS
        </h1>
        <input aria-label="Circuit name" className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-2 py-1 text-sm hover:border-zinc-300 focus:border-zinc-400 focus:outline-none sm:max-w-xs dark:hover:border-zinc-700" value={draft.name} onChange={(e) => setDraftRaw((d) => ({ ...d, name: e.target.value }))} />
        <div className="flex flex-wrap items-center gap-1.5">
          <Btn onClick={() => void save().then((u) => u && sharedId === undefined && history.replaceState(null, "", u.replace(location.origin, "")))}>Save</Btn>
          <Btn onClick={share}>Share</Btn>
          <Btn onClick={exportGeoJSON} disabled={!result} title="FIA-style layered GeoJSON">Export</Btn>
          <Btn primary onClick={() => setDriving(true)} disabled={!result || !result.closed}>Drive</Btn>
          <Btn onClick={resetAll} title="Start a new circuit from scratch">Reset</Btn>
          <Btn onClick={() => {
            const u = units === "km" ? "mi" : "km";
            setUnits(u);
            try {
              localStorage.setItem("apex-streets:units", u);
            } catch {
              /* ignore */
            }
          }} title="Units">{units === "km" ? "km" : "mi"}</Btn>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 flex-col md:flex-row">
        {/* left drawer: tools */}
        <aside className="z-10 flex shrink-0 flex-row flex-wrap gap-1.5 border-b border-zinc-200 bg-white p-2 md:w-52 md:flex-col md:flex-nowrap md:border-b-0 md:border-r dark:border-zinc-800 dark:bg-zinc-900" aria-label="Drawing tools">
          <form className="flex w-full gap-1" onSubmit={(e) => (e.preventDefault(), void doSearch())}>
            <input aria-label="Search a place" placeholder="Search a city…" className="min-w-0 flex-1 rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Btn onClick={() => void doSearch()}>Go</Btn>
          </form>
          <p className="hidden text-[11px] text-zinc-500 md:block">Click the map to add waypoints. Drag to reroute, double-click the line to insert, right-click or Backspace to remove the last one. Click waypoint 1 to close the loop.</p>
          <Btn primary onClick={closeLoop} disabled={draft.closed || draft.waypoints.length < 3}>Close loop</Btn>
          <Btn onClick={removeLast} disabled={!draft.waypoints.length}>Remove last</Btn>
          <div className="flex gap-1.5">
            <Btn onClick={undo} disabled={!past.current.length} title="Ctrl+Z">Undo</Btn>
            <Btn onClick={redo} disabled={!future.current.length} title="Ctrl+Y">Redo</Btn>
          </div>
          <Btn onClick={() => setDraft((d) => ({ ...d, direction: d.direction === "cw" ? "ccw" : "cw", startFinishS: undefined }))} disabled={!draft.closed}>
            Direction: {draft.direction === "cw" ? "clockwise" : "anticlockwise"}
          </Btn>
          <Btn onClick={fitAll} disabled={!draft.waypoints.length}>Fit to circuit</Btn>
          <Btn onClick={() => setDraft((d) => ({ ...emptyDraft(), name: d.name }))} disabled={!draft.waypoints.length}>Clear</Btn>
          <Btn onClick={() => { setDraft(() => ({ ...emptyDraft(), name: "Monaco streets (example)", waypoints: EXAMPLE, closed: true, direction: "cw" })); setFlyTo({ pos: EXAMPLE[0], zoom: 15, key: Date.now() }); }}>Load example</Btn>
          <fieldset className="mt-1 w-full text-xs">
            <legend className="mb-1 font-semibold text-zinc-500">Layers</legend>
            {(
              [
                ["feasibility", "Feasibility colours"],
                ["turns", "Turn numbers"],
                ["straights", "Straights + overtaking"],
                ["pit", "Pit complex"],
                ["corridor", "Corridor width strip"],
              ] as [keyof Layers, string][]
            ).map(([k, label]) => (
              <label key={k} className="mr-3 inline-flex items-center gap-1 md:flex">
                <input type="checkbox" checked={layers[k]} onChange={() => setLayers((l) => ({ ...l, [k]: !l[k] }))} />
                {label}
              </label>
            ))}
          </fieldset>
          {result ? (
            <div className="w-full rounded bg-zinc-100 p-2 text-xs tabular-nums dark:bg-zinc-800" aria-live="polite">
              <div>{fmtDist(result.geometry.lengthM, units)} · {result.geometry.turnCount} turns</div>
              <div>Lap {fmtLap(result.speed.lapTimeS)}</div>
              {result.closed ? <div className="font-semibold">Score {Math.round(result.score.total)} ({result.score.grade})</div> : null}
            </div>
          ) : null}
        </aside>

        {/* map */}
        <main className="relative min-h-[45vh] flex-1">
          {hydrated ? (
            <MapCanvas
              kind={mapKind}
              initialCenter={initialCenter}
              initialZoom={draft.waypoints.length ? 15 : 14}
              waypoints={draft.waypoints}
              closed={draft.closed}
              route={route}
              result={result}
              layers={layers}
              pitIndex={pitIdx}
              cursorS={cursorS}
              flyTo={flyTo}
              onMapClick={addWaypoint}
              onRemoveLast={removeLast}
              onWaypointClick={(i) => (i === 0 && !draft.closed && draft.waypoints.length >= 3 ? closeLoop() : undefined)}
              onWaypointDrag={(i, p) => setDraft((d) => ({ ...d, waypoints: d.waypoints.map((w, k) => (k === i ? p : w)), startFinishS: undefined }))}
              onInsert={insertAt}
              onStartFinishDrag={moveStartFinish}
              onTurnClick={(n) => {
                const c = result?.geometry.corners.find((x) => x.number === n);
                if (c) fly(c.entryS, c.exitS);
              }}
              onError={(msg) => {
                flash(`Google Maps failed (${msg}); using the OpenStreetMap map.`);
                setMapKind("leaflet");
              }}
            />
          ) : null}
          {status ? <div className="pointer-events-none absolute left-1/2 top-3 z-[500] -translate-x-1/2 rounded bg-zinc-900/85 px-3 py-1 text-xs text-white">{status}</div> : null}
          {toast ? <div role="status" className="absolute bottom-3 left-1/2 z-[500] -translate-x-1/2 rounded bg-zinc-900 px-3 py-2 text-sm text-white shadow">{toast}</div> : null}
          <div className="pointer-events-none absolute bottom-1 left-1 z-[400] rounded bg-white/80 px-1.5 text-[10px] text-zinc-700">© OpenStreetMap contributors</div>
        </main>

        {/* right panel (bottom sheet on mobile) */}
        <section className={`z-10 flex min-h-0 flex-col border-zinc-200 bg-white md:w-[380px] md:border-l dark:border-zinc-800 dark:bg-zinc-900 ${sheetOpen ? "max-h-[55vh] md:max-h-none" : "max-h-11 md:max-h-none"}`} aria-label="Results">
          <div role="tablist" aria-label="Result tabs" className="flex shrink-0 border-b border-zinc-200 dark:border-zinc-800">
            {TABS.map((t) => (
              <button key={t} role="tab" type="button" aria-selected={tab === t} className={`flex-1 px-2 py-2 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 ${tab === t ? "border-b-2 border-[#e10600] text-zinc-900 dark:text-white" : "text-zinc-500"}`} onClick={() => { setTab(t); setSheetOpen(true); }}>
                {t}
              </button>
            ))}
            <button type="button" className="px-2 text-xs text-zinc-500 md:hidden" onClick={() => setSheetOpen((o) => !o)} aria-label={sheetOpen ? "Collapse panel" : "Expand panel"}>
              {sheetOpen ? "▾" : "▴"}
            </button>
          </div>
          <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto p-3">
            {tab === "Analysis" ? <AnalysisPanel result={result} units={units} onFly={fly} elevationSource={elevation?.source ?? null} /> : null}
            {tab === "Feasibility" ? <FeasibilityPanel result={result} units={units} overrides={draft.overrides} onOverrides={(o: Overrides) => setDraft((d) => ({ ...d, overrides: o }))} onFly={fly} hasFeatures={features?.sig === sig} featureError={featureError} /> : null}
            {tab === "Pit & Grid" ? <PitPanel result={result} units={units} index={pitIdx} onIndex={(i) => setDraft((d) => ({ ...d, pitCandidateIndex: i }))} layerOn={layers.pit} onToggleLayer={() => setLayers((l) => ({ ...l, pit: !l.pit }))} onFly={fly} /> : null}
            {tab === "Score" ? <ScoreRadar result={result} onFly={fly} /> : null}
            <p className="mt-4 border-t border-zinc-200 pt-2 text-[11px] text-zinc-500 dark:border-zinc-800">Plausibility estimate, not an engineering or regulatory assessment. Data © OpenStreetMap contributors.</p>
          </div>
        </section>
      </div>

      {/* bottom: elevation + speed trace */}
      <footer className="hidden h-36 shrink-0 border-t border-zinc-200 bg-white px-2 pt-1 sm:block dark:border-zinc-800 dark:bg-zinc-900">
        <ProfileChart result={result} units={units} cursorS={cursorS} onCursor={setCursorS} />
      </footer>

      {driving && result ? <DriveMode result={result} units={units} googleAvailable={mapKind === "google"} onExit={() => setDriving(false)} /> : null}
    </div>
  );
}

function loadLocalSafe() {
  try {
    return loadLocal();
  } catch {
    return null;
  }
}
