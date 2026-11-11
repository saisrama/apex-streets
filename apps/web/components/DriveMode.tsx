"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { defaultConfig, type AnalysisResult, type LngLat } from "@apex/shared";
import { cumulativeTime, kph, samplePath } from "@apex/engine";
import { loadGoogle } from "@/lib/googleMaps";
import { StreetViewCoverage } from "@/lib/providers/streetViewCoverage";
import { fmtLap, fmtLen, fmtSpeed, type Units } from "@/lib/units";
import { Btn } from "./ui";

type Mode = "cinematic" | "onboard" | "free";
const D = defaultConfig.drive;

function gear(v: number): number {
  let g = 1;
  D.gearBandsKph.forEach((b, i) => {
    if (v >= b) g = i + 1;
  });
  return g;
}

function bearing(a: LngLat, b: LngLat): number {
  const toR = Math.PI / 180;
  const y = Math.sin((b[0] - a[0]) * toR) * Math.cos(b[1] * toR);
  const x = Math.cos(a[1] * toR) * Math.sin(b[1] * toR) - Math.sin(a[1] * toR) * Math.cos(b[1] * toR) * Math.cos((b[0] - a[0]) * toR);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Street View drive-through (SPEC 11). Pano IDs are kept in memory for this session only. */
export default function DriveMode({ result, units, googleAvailable, onExit }: { result: AnalysisResult; units: Units; googleAvailable: boolean; onExit: () => void }) {
  const svEl = useRef<HTMLDivElement>(null);
  const pano = useRef<google.maps.StreetViewPanorama | null>(null);
  const svc = useRef<google.maps.StreetViewService | null>(null);
  const panoCache = useRef(new Map<number, string | null>()); // session-only, never persisted
  const [svError, setSvError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [scale, setScale] = useState(1);
  const [mode, setMode] = useState<Mode>("cinematic");
  const [pitOnly, setPitOnly] = useState(false);
  const [t, setT] = useState(0);
  const [noImagery, setNoImagery] = useState(false);
  const [coverage, setCoverage] = useState<{ flags: boolean[]; done: number; total: number } | null>(null);
  const lastHop = useRef(0);
  const lastIdx = useRef(-1);

  // playback path: full lap or the pit lane polyline, every 12 m
  const pit = result.pitCandidates[0];
  const track = useMemo(() => {
    const ds = result.geometry.sampleDs;
    if (pitOnly && pit) {
      const sp = samplePath([...pit.entry.roadPolyline, ...pit.lane.polyline, ...pit.exit.roadPolyline], false, D.playbackStepM);
      const v = sp.points.map((_, i) => (i * sp.stepM < 30 ? 30 : pit.speedLimitKph / 3.6));
      return { points: sp.points, v, ds: sp.stepM, closed: false };
    }
    const step = Math.max(1, Math.round(D.playbackStepM / ds));
    const points: LngLat[] = [];
    const v: number[] = [];
    for (let i = 0; i < result.path.length; i += step) {
      points.push(result.path[i]);
      v.push(result.speed.vMs[i]);
    }
    return { points, v, ds: step * ds, closed: result.closed };
  }, [result, pitOnly, pit]);
  const times = useMemo(() => cumulativeTime(track.v, track.ds), [track]);
  const lapT = times[times.length - 1] + (track.closed ? track.ds / Math.max(1, track.v[track.v.length - 1]) : 0);
  const idx = useMemo(() => {
    let lo = 0;
    let hi = times.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (times[m] <= t) lo = m;
      else hi = m - 1;
    }
    return lo;
  }, [t, times]);
  const s = idx * track.ds;

  // init Street View
  useEffect(() => {
    if (!googleAvailable) return;
    let disposed = false;
    loadGoogle()
      .then((g) => {
        if (disposed || !svEl.current) return;
        svc.current = new g.StreetViewService();
        pano.current = new g.StreetViewPanorama(svEl.current, { addressControl: false, linksControl: false, panControl: false, enableCloseButton: false, fullscreenControl: false, motionTracking: false, showRoadLabels: false, zoomControl: false });
      })
      .catch((e) => setSvError(String(e?.message ?? e)));
    return () => {
      disposed = true;
    };
  }, [googleAvailable]);

  const getPano = useCallback(async (i: number): Promise<string | null> => {
    if (panoCache.current.has(i)) return panoCache.current.get(i)!;
    if (!svc.current) return null;
    if (StreetViewCoverage.lookups >= D.sessionLookupCap) return null;
    StreetViewCoverage.lookups++;
    const p = track.points[i];
    try {
      const r = await svc.current.getPanorama({ location: { lat: p[1], lng: p[0] }, radius: D.coverageRadiusM, sources: [google.maps.StreetViewSource.OUTDOOR], preference: google.maps.StreetViewPreference.NEAREST });
      const id = r.data.location?.pano ?? null;
      panoCache.current.set(i, id);
      return id;
    } catch {
      panoCache.current.set(i, null);
      return null;
    }
  }, [track]);

  // per-frame hop (rate-limited: cinematic ~5 hops/s)
  useEffect(() => {
    if (!pano.current || idx === lastIdx.current) return;
    const now = performance.now();
    const minGap = 1000 / D.cinematicHopsPerSecond;
    if (playing && now - lastHop.current < minGap) return;
    lastHop.current = now;
    lastIdx.current = idx;
    const i = idx;
    const heading = bearing(track.points[i], track.points[Math.min(track.points.length - 1, i + 2)] ?? track.points[0]);
    getPano(i).then((id) => {
      if (!pano.current) return;
      if (!id) {
        setNoImagery(true);
        return;
      }
      setNoImagery(false);
      pano.current.setPano(id);
      if (mode !== "free") pano.current.setPov({ heading, pitch: mode === "onboard" ? -8 : 0 });
    });
    // look ahead: preload the next panoramas
    for (let k = 1; k <= D.preloadAhead; k++) {
      const j = (i + k * Math.max(1, Math.round(scale))) % track.points.length;
      if (!panoCache.current.has(j)) void getPano(j);
    }
  }, [idx, playing, mode, getPano, track, scale]);

  // clock
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = (now - prev) / 1000;
      prev = now;
      setT((x) => {
        const nx = x + dt * scale;
        return nx >= lapT ? (track.closed ? nx - lapT : lapT) : nx;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, scale, lapT, track.closed]);

  // keyboard: space play/pause, Esc exit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onExit();
      if (e.key === " " && (e.target as HTMLElement)?.tagName !== "BUTTON") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExit]);

  const runCoverage = async () => {
    if (!svc.current) return;
    const pts = samplePath(result.path, result.closed, D.coverageStepM).points;
    const cov = new StreetViewCoverage(svc.current);
    setCoverage({ flags: [], done: 0, total: pts.length });
    const flags = await cov.scan(pts, D.coverageStepM, (done) => setCoverage((c) => (c ? { ...c, done } : c)));
    setCoverage({ flags, done: pts.length, total: pts.length });
  };

  // HUD values
  const vk = kph(track.v[idx] ?? 0);
  const fullS = pitOnly ? 0 : s;
  const nextCorner = pitOnly ? null : result.geometry.corners.find((c) => c.apexS >= fullS) ?? result.geometry.corners[0];
  const toNext = nextCorner ? (nextCorner.apexS - fullS + result.geometry.lengthM) % result.geometry.lengthM : 0;
  const inCorner = pitOnly ? null : result.geometry.corners.find((c) => (c.entryS <= c.exitS ? fullS >= c.entryS && fullS <= c.exitS : fullS >= c.entryS || fullS <= c.exitS));
  const L = result.geometry.lengthM;
  const sector = pitOnly ? 0 : Math.min(2, Math.floor((fullS / L) * 3));
  const sectorTimes = [0, 1, 2].map((k) => {
    const i0 = Math.round(((k * L) / 3) / track.ds);
    const i1 = Math.min(times.length - 1, Math.round((((k + 1) * L) / 3) / track.ds));
    return times[i1] - times[i0];
  });
  const inPit = !pitOnly && pit && (pit.lane.s0 <= pit.lane.s1 ? fullS >= pit.entry.sc1 && fullS <= pit.lane.s1 : false);

  // minimap (SVG)
  const mm = useMemo(() => {
    const xs = result.path.map((p) => p[0]);
    const ys = result.path.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const kx = Math.cos(((minY + maxY) / 2) * (Math.PI / 180));
    const w = (maxX - minX) * kx || 1;
    const h = maxY - minY || 1;
    const sc = 140 / Math.max(w, h);
    const tr = (p: LngLat) => [(p[0] - minX) * kx * sc + 5, (maxY - p[1]) * sc + 5] as const;
    const d = result.path.filter((_, i) => i % 3 === 0).map((p, i) => `${i ? "L" : "M"}${tr(p)[0].toFixed(1)},${tr(p)[1].toFixed(1)}`).join(" ") + (result.closed ? "Z" : "");
    const pitD = pit ? pit.lane.polyline.map((p, i) => `${i ? "L" : "M"}${tr(p)[0].toFixed(1)},${tr(p)[1].toFixed(1)}`).join(" ") : "";
    return { d, pitD, tr, w: w * sc + 10, h: h * sc + 10 };
  }, [result, pit]);
  const pos = mm.tr(track.points[idx] ?? result.path[0]);
  const covFrac = coverage && coverage.flags.length ? coverage.flags.filter(Boolean).length / coverage.flags.length : null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-label="Drive mode">
      <div className="relative flex-1">
        {googleAvailable && !svError ? <div ref={svEl} className="absolute inset-0" /> : (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-900">
            <div className="max-w-md p-6 text-center text-sm text-zinc-300">
              <p className="mb-2 text-base font-semibold text-white">Map-only drive</p>
              <p>{svError ? `Street View failed to load: ${svError}` : "Street View needs a Google Maps browser key (NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY)."} The lap still plays on the minimap with the full HUD.</p>
            </div>
          </div>
        )}
        {noImagery ? <div className="absolute left-1/2 top-4 -translate-x-1/2 rounded bg-amber-500 px-3 py-1 text-sm font-semibold text-black">No Street View imagery here: skipping the gap</div> : null}
        <div className="pointer-events-none absolute left-1/2 top-12 -translate-x-1/2 text-center text-[11px] text-zinc-300">Street View hops between discrete panoramas; playback at race speed is never silky.</div>

        {/* HUD */}
        <div className="absolute bottom-4 left-4 rounded-lg bg-black/70 p-3 font-mono backdrop-blur">
          <div className="text-4xl font-bold tabular-nums">{fmtSpeed(vk, units).replace(/ .*/, "")}<span className="ml-1 text-sm">{units === "mi" ? "mph" : "km/h"}</span></div>
          <div className="text-sm">Gear {gear(vk)}</div>
          <div className="mt-1 text-sm">{inCorner ? inCorner.name : nextCorner ? `${nextCorner.name.split(" ")[0]} in ${fmtLen(toNext, units)}` : pitOnly ? `Pit lane ${pit?.speedLimitKph} km/h` : ""}</div>
          {inPit ? <div className="mt-1 rounded bg-blue-600 px-2 text-xs">Pit entry ({pit!.speedLimitKph} km/h)</div> : null}
        </div>
        <div className="absolute right-4 top-4 rounded-lg bg-black/70 p-2 font-mono text-sm backdrop-blur">
          <div>Lap {fmtLap(t)}</div>
          {!pitOnly ? sectorTimes.map((st, k) => <div key={k} className={k === sector ? "text-yellow-300" : "text-zinc-400"}>S{k + 1} {st.toFixed(1)} s</div>) : null}
        </div>
        <svg className="absolute bottom-4 right-4 rounded-lg bg-black/60" width={mm.w} height={mm.h} aria-label="Minimap">
          <path d={mm.d} fill="none" stroke="#e5e7eb" strokeWidth={2} />
          {mm.pitD ? <path d={mm.pitD} fill="none" stroke={inPit || pitOnly ? "#60a5fa" : "#1d4ed8"} strokeWidth={inPit || pitOnly ? 3 : 1.5} /> : null}
          <circle cx={pos[0]} cy={pos[1]} r={4} fill="#e10600" stroke="#fff" />
        </svg>
      </div>

      {/* controls */}
      <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-950 p-2 text-sm">
        <Btn primary onClick={() => setPlaying((p) => !p)}>{playing ? "Pause" : "Play"}</Btn>
        <input aria-label="Scrub" type="range" min={0} max={lapT} step={0.05} value={t} onChange={(e) => setT(Number(e.target.value))} className="min-w-[8rem] flex-1 accent-red-600" />
        <label className="flex items-center gap-1">
          Speed
          <select className="rounded bg-zinc-800 px-1 py-1" value={scale} onChange={(e) => setScale(Number(e.target.value))}>
            {[0.25, 0.5, 1, 2, 4].map((x) => <option key={x} value={x}>{x}x</option>)}
          </select>
        </label>
        <label className="flex items-center gap-1">
          View
          <select className="rounded bg-zinc-800 px-1 py-1" value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="cinematic">Cinematic</option>
            <option value="onboard">Onboard</option>
            <option value="free">Free look</option>
          </select>
        </label>
        {!pitOnly ? (
          <label className="flex items-center gap-1">
            Jump to
            <select className="rounded bg-zinc-800 px-1 py-1" value="" onChange={(e) => {
              const c = result.geometry.corners.find((x) => x.number === Number(e.target.value));
              if (c) setT(times[Math.min(times.length - 1, Math.round(Math.max(0, c.entryS - 150) / track.ds))]);
            }}>
              <option value="">turn…</option>
              {result.geometry.corners.map((c) => <option key={c.number} value={c.number!}>T{c.number}</option>)}
            </select>
          </label>
        ) : null}
        {pit ? <Btn onClick={() => { setPitOnly((p) => !p); setT(0); }}>{pitOnly ? "Drive the lap" : "Drive the pit lane"}</Btn> : null}
        {googleAvailable && !svError ? (
          <Btn onClick={runCoverage} disabled={!!coverage && coverage.done < coverage.total} title={`Checks Street View every ${D.coverageStepM} m (session cap ${D.sessionLookupCap} lookups)`}>
            {coverage ? (coverage.done < coverage.total ? `Scanning ${coverage.done}/${coverage.total}` : `Coverage ${Math.round((covFrac ?? 0) * 100)}%`) : "Scan coverage"}
          </Btn>
        ) : null}
        <span className="text-xs text-zinc-500">Lookups {StreetViewCoverage.lookups}/{D.sessionLookupCap}</span>
        <Btn onClick={onExit} className="ml-auto">Exit</Btn>
      </div>
    </div>
  );
}
