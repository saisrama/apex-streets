"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { defaultConfig, type AnalysisResult, type LngLat } from "@apex/shared";
import { cumulativeTime, kph, samplePath } from "@apex/engine";
import { GOOGLE_KEY, loadGoogle } from "@/lib/googleMaps";
import { StreetViewCoverage } from "@/lib/providers/streetViewCoverage";
import { fmtLap, fmtLen, fmtSpeed, type Units } from "@/lib/units";
import { Btn } from "./ui";

type Mode = "cinematic" | "onboard" | "free";
type Phase = "init" | "resolving" | "imagery" | "warming" | "ready" | "failed";
interface Frame {
  /** index into the playback track points */
  ti: number;
  pano: string | null;
  heading: number;
}
const D = defaultConfig.drive;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Session-only pano-id cache (never persisted: pano IDs are unstable across sessions, SPEC 2.4). */
const panoIdCache = new Map<string, string | null>();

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

/** Street View Static image for a panorama (loaded by the browser; nothing is stored). */
const staticUrl = (pano: string, heading: number) =>
  `https://maps.googleapis.com/maps/api/streetview?size=640x400&pano=${encodeURIComponent(pano)}&heading=${Math.round(heading)}&pitch=0&fov=100&return_error_code=true&key=${GOOGLE_KEY}`;

/** Load one image; resolves true when it is fully loaded and decoded. */
function loadImage(url: string, timeoutMs = 8000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      resolve(ok);
    };
    img.onload = () => (img.decode ? img.decode().then(() => finish(true), () => finish(true)) : finish(true));
    img.onerror = () => finish(false);
    img.src = url;
    setTimeout(() => finish(false), timeoutMs);
  });
}

const PANO_OPTS: google.maps.StreetViewPanoramaOptions = {
  addressControl: false,
  linksControl: false,
  panControl: false,
  enableCloseButton: false,
  fullscreenControl: false,
  motionTracking: false,
  motionTrackingControl: false,
  showRoadLabels: false,
  zoomControl: false,
  clickToGo: false,
  disableDefaultUI: true,
};

/**
 * Street View drive-through (SPEC 11).
 * 1. Behind a loading screen: resolve the panorama for every frame of the lap, then download a
 *    Street View image for each one. The drive only starts once the whole lap is loaded.
 * 2. Play the preloaded images with a two-layer swap, so nothing ever shows half-loaded or black.
 *    Free look switches to the interactive panorama.
 * Fallback (Static API not enabled on the key): two stacked interactive panoramas, each hop only
 * swapped in after it has had time to draw.
 */
export default function DriveMode({ result, units, googleAvailable, onExit }: { result: AnalysisResult; units: Units; googleAvailable: boolean; onExit: () => void }) {
  const bufA = useRef<HTMLDivElement>(null);
  const bufB = useRef<HTMLDivElement>(null);
  const panos = useRef<[google.maps.StreetViewPanorama, google.maps.StreetViewPanorama] | null>(null);
  const svc = useRef<google.maps.StreetViewService | null>(null);
  const [svError, setSvError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>(googleAvailable ? "init" : "ready");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [frames, setFrames] = useState<Frame[]>([]);
  /** true: play preloaded static images; false: interactive panoramas (fallback) */
  const [staticMode, setStaticMode] = useState(true);
  const [front, setFront] = useState<0 | 1>(0);
  const [imgSrc, setImgSrc] = useState<[string, string]>(["", ""]);
  const [playing, setPlaying] = useState(false);
  const [scale, setScale] = useState(1);
  const [mode, setMode] = useState<Mode>("cinematic");
  const [pitOnly, setPitOnly] = useState(false);
  const [t, setT] = useState(0);
  const [noImagery, setNoImagery] = useState(false);
  const [capHit, setCapHit] = useState(false);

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

  // refs read by the async playback loops
  const idxRef = useRef(idx);
  idxRef.current = idx;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const frontRef = useRef<0 | 1>(0);
  const shownRef = useRef(-1);

  const headingAt = (ti: number) => bearing(track.points[ti], track.points[Math.min(track.points.length - 1, ti + 2)] ?? track.points[0]);

  const frameFor = (ti: number) => {
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (frames[m].ti <= ti) lo = m;
      else hi = m - 1;
    }
    return lo;
  };

  // ---- init Street View (service + two interactive panoramas for free look / fallback)
  useEffect(() => {
    if (!googleAvailable) return;
    let disposed = false;
    loadGoogle()
      .then((g) => {
        if (disposed || !bufA.current || !bufB.current) return;
        svc.current = new g.StreetViewService();
        panos.current = [new g.StreetViewPanorama(bufA.current, PANO_OPTS), new g.StreetViewPanorama(bufB.current, PANO_OPTS)];
        setPhase("resolving");
      })
      .catch((e) => {
        setSvError(String(e?.message ?? e));
        setPhase("ready");
      });
    return () => {
      disposed = true;
    };
  }, [googleAvailable]);

  /** Interactive panorama: show and resolve after it has had time to draw. */
  const loadInto = (p: google.maps.StreetViewPanorama, id: string, heading: number, settleMs: number, copyPovFrom?: google.maps.StreetViewPanorama) =>
    new Promise<void>((resolve) => {
      const pov = modeRef.current === "free" && copyPovFrom ? copyPovFrom.getPov() : { heading, pitch: modeRef.current === "onboard" ? -8 : 0 };
      if (p.getPano() === id) {
        p.setPov(pov);
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        listener.remove();
        setTimeout(resolve, settleMs);
      };
      const listener = p.addListener("status_changed", finish);
      p.setPano(id);
      p.setPov(pov);
      setTimeout(finish, D.panoMaxWaitMs);
    });

  // ---- phase 1: resolve the panorama for every frame of the lap (or pit lane)
  useEffect(() => {
    if (!googleAvailable || !svc.current || phase !== "resolving") return;
    let cancelled = false;
    (async () => {
      const lengthM = track.points.length * track.ds;
      const stepIdx = Math.max(1, Math.ceil(Math.max(D.playbackStepM, lengthM / D.maxFramesPerLap) / track.ds));
      const tis: number[] = [];
      for (let i = 0; i < track.points.length; i += stepIdx) tis.push(i);
      setProgress({ done: 0, total: tis.length });
      const ids: (string | null)[] = new Array(tis.length).fill(null);
      let next = 0;
      let done = 0;
      let hitCap = false;
      const worker = async () => {
        while (!cancelled && next < tis.length) {
          const k = next++;
          const p = track.points[tis[k]];
          const key = `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
          if (panoIdCache.has(key)) ids[k] = panoIdCache.get(key)!;
          else if (StreetViewCoverage.lookups >= D.sessionLookupCap) hitCap = true;
          else {
            StreetViewCoverage.lookups++;
            try {
              const r = await svc.current!.getPanorama({ location: { lat: p[1], lng: p[0] }, radius: D.coverageRadiusM, sources: [google.maps.StreetViewSource.OUTDOOR], preference: google.maps.StreetViewPreference.NEAREST });
              ids[k] = r.data.location?.pano ?? null;
            } catch {
              ids[k] = null;
            }
            panoIdCache.set(key, ids[k]);
          }
          done++;
          if (done % 4 === 0 || done === tis.length) setProgress({ done, total: tis.length });
        }
      };
      await Promise.all(Array.from({ length: D.coverageConcurrency }, worker));
      if (cancelled) return;
      // drop consecutive duplicates: several frames often snap to the same panorama
      const fr: Frame[] = [];
      tis.forEach((ti, k) => {
        const last = fr[fr.length - 1];
        if (!last || last.pano !== ids[k] || ids[k] === null) fr.push({ ti, pano: ids[k], heading: headingAt(ti) });
      });
      setCapHit(hitCap);
      setFrames(fr);
      setPhase(fr.some((f) => f.pano) ? "imagery" : "failed");
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, googleAvailable, track]);

  // ---- phase 2: download a Street View image for every frame (the whole lap is loaded up front)
  useEffect(() => {
    if (phase !== "imagery") return;
    let cancelled = false;
    (async () => {
      const withPano = frames.filter((f) => f.pano);
      setProgress({ done: 0, total: withPano.length });
      // probe: if the Static API is not enabled for this key, fall back to interactive panoramas
      const probe = await loadImage(staticUrl(withPano[0].pano!, withPano[0].heading));
      if (cancelled) return;
      if (!probe) {
        setStaticMode(false);
        setPhase("warming");
        return;
      }
      let next = 1;
      let done = 1;
      const worker = async () => {
        while (!cancelled && next < withPano.length) {
          const f = withPano[next++];
          const ok = await loadImage(staticUrl(f.pano!, f.heading));
          if (!ok) f.pano = null; // treat as a gap
          done++;
          if (done % 3 === 0 || done === withPano.length) setProgress({ done, total: withPano.length });
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      if (cancelled) return;
      setStaticMode(true);
      setPhase("warming");
    })();
    return () => {
      cancelled = true;
    };
  }, [phase, frames]);

  // ---- phase 3: put the first frame on screen, then reveal the drive and start playing
  useEffect(() => {
    if (phase !== "warming") return;
    let cancelled = false;
    (async () => {
      const first = frames.find((f) => f.pano);
      if (!first) {
        setPhase("failed");
        return;
      }
      if (staticMode) {
        setImgSrc([staticUrl(first.pano!, first.heading), ""]);
      } else if (panos.current) {
        const [a, b] = panos.current;
        await loadInto(a, first.pano!, first.heading, 1200);
        const second = frames.find((f) => f.pano && f !== first);
        if (second) await loadInto(b, second.pano!, second.heading, 1200);
      }
      if (cancelled) return;
      frontRef.current = 0;
      setFront(0);
      shownRef.current = frames.indexOf(first);
      setT(times[first.ti] ?? 0);
      setPhase("ready");
      setPlaying(true);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, frames, staticMode]);

  // ---- playback: always swap to a frame that is already fully loaded
  useEffect(() => {
    if (phase !== "ready" || frames.length === 0) return;
    if (!staticMode && !panos.current) return;
    let cancelled = false;
    (async () => {
      while (!cancelled) {
        if (modeRef.current === "free") {
          await sleep(150);
          continue;
        }
        const target = frameFor(idxRef.current);
        if (target === shownRef.current) {
          await sleep(40);
          continue;
        }
        const f = frames[target];
        if (!f.pano) {
          setNoImagery(true);
          shownRef.current = target;
          await sleep(100);
          continue;
        }
        setNoImagery(false);
        const back = (1 - frontRef.current) as 0 | 1;
        const started = performance.now();
        if (staticMode) {
          const url = staticUrl(f.pano, f.heading);
          await loadImage(url, 3000); // already cached from the preload: resolves almost instantly
          if (cancelled) break;
          setImgSrc((cur) => {
            const n: [string, string] = [cur[0], cur[1]];
            n[back] = url;
            return n;
          });
          await sleep(16);
        } else {
          const [pa, pb] = panos.current!;
          await loadInto(back === 0 ? pa : pb, f.pano, f.heading, 1200, back === 0 ? pb : pa);
        }
        if (cancelled) break;
        frontRef.current = back;
        setFront(back);
        shownRef.current = target;
        const minDwell = staticMode ? 90 : D.minDwellMs;
        const elapsed = performance.now() - started;
        if (elapsed < minDwell) await sleep(minDwell - elapsed);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, frames, staticMode]);

  // free look: pause and hand the current panorama to the interactive viewer
  useEffect(() => {
    if (phase !== "ready" || !panos.current) return;
    const f = frames[shownRef.current];
    if (mode === "free") {
      setPlaying(false);
      if (f?.pano) void loadInto(panos.current[0], f.pano, f.heading, 0);
      return;
    }
    if (!staticMode && f) panos.current[frontRef.current].setPov({ heading: f.heading, pitch: mode === "onboard" ? -8 : 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  // ---- clock (only once the drive is ready)
  useEffect(() => {
    if (!playing || phase !== "ready") return;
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
  }, [playing, scale, lapT, track.closed, phase]);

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

  const switchPath = (toPit: boolean) => {
    setPlaying(false);
    setPitOnly(toPit);
    setT(0);
    shownRef.current = -1;
    setFrames([]);
    setImgSrc(["", ""]);
    if (mode === "free") setMode("cinematic");
    if (googleAvailable && svc.current) setPhase("resolving");
  };

  // ---- HUD values
  const vk = kph(track.v[idx] ?? 0);
  const fullS = pitOnly ? 0 : s;
  const nextCorner = pitOnly ? null : (result.geometry.corners.find((c) => c.apexS >= fullS) ?? result.geometry.corners[0]);
  const toNext = nextCorner ? (nextCorner.apexS - fullS + result.geometry.lengthM) % result.geometry.lengthM : 0;
  const inCorner = pitOnly ? null : result.geometry.corners.find((c) => (c.entryS <= c.exitS ? fullS >= c.entryS && fullS <= c.exitS : fullS >= c.entryS || fullS <= c.exitS));
  const L = result.geometry.lengthM;
  const sector = pitOnly ? 0 : Math.min(2, Math.floor((fullS / L) * 3));
  const sectorTimes = [0, 1, 2].map((k) => {
    const i0 = Math.round((k * L) / 3 / track.ds);
    const i1 = Math.min(times.length - 1, Math.round(((k + 1) * L) / 3 / track.ds));
    return times[i1] - times[i0];
  });
  const inPit = !pitOnly && pit && (pit.lane.s0 <= pit.lane.s1 ? fullS >= pit.entry.sc1 && fullS <= pit.lane.s1 : false);
  const coverage = frames.length ? frames.filter((f) => f.pano).length / frames.length : null;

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

  const loading = googleAvailable && !svError && phase !== "ready" && phase !== "failed";
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const streetView = googleAvailable && !svError && phase !== "failed";
  const showImages = streetView && staticMode && mode !== "free";
  const onboardZoom = mode === "onboard" ? "scale(1.25) translateY(6%)" : "none";
  const stepLabel =
    phase === "init" ? "Starting Street View" : phase === "resolving" ? `Step 1 of 2 · Finding panoramas ${progress.done}/${progress.total}` : phase === "imagery" ? `Step 2 of 2 · Loading imagery ${progress.done}/${progress.total}` : "Getting ready";
  const barPct = phase === "resolving" ? pct / 2 : phase === "imagery" ? 50 + pct / 2 : phase === "warming" ? 100 : 0;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" role="dialog" aria-label="Drive mode">
      <div className="relative flex-1 overflow-hidden">
        {/* interactive panoramas: free look, and the fallback when the Static API is unavailable */}
        {googleAvailable && !svError ? (
          <>
            <div ref={bufA} className="absolute inset-0" style={{ opacity: showImages ? 0 : front === 0 || mode === "free" ? 1 : 0, zIndex: front === 0 || mode === "free" ? 2 : 1 }} />
            <div ref={bufB} className="absolute inset-0" style={{ opacity: showImages || mode === "free" ? 0 : front === 1 ? 1 : 0, zIndex: front === 1 && mode !== "free" ? 2 : 1 }} />
          </>
        ) : null}
        {/* preloaded Street View images, two layers swapped only once the next one is loaded */}
        {showImages
          ? ([0, 1] as const).map((k) =>
              imgSrc[k] ? (
                <img key={k} src={imgSrc[k]} alt="" draggable={false} className="absolute inset-0 h-full w-full select-none object-cover" style={{ opacity: front === k ? 1 : 0, zIndex: front === k ? 4 : 3, transform: onboardZoom }} />
              ) : null,
            )
          : null}
        {!streetView ? (
          <div className="absolute inset-0 z-[5] flex items-center justify-center bg-zinc-900">
            <div className="max-w-md p-6 text-center text-sm text-zinc-300">
              <p className="mb-2 text-base font-semibold text-white">Map-only drive</p>
              <p>{svError ? `Street View failed to load: ${svError}` : phase === "failed" ? "No Street View imagery was found along this lap." : "Street View needs a Google Maps browser key (NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY)."} The lap still plays on the minimap with the full HUD.</p>
            </div>
          </div>
        ) : null}

        {/* loading screen: the whole lap is loaded before the drive is shown */}
        {loading ? (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-zinc-950" role="status" aria-live="polite">
            <div className="w-full max-w-sm px-6 text-center">
              <div className="mb-1 text-lg font-bold">
                <span className="text-[#e10600]">APEX</span> STREETS
              </div>
              <p className="mb-4 text-sm text-zinc-400">Loading the {pitOnly ? "pit lane" : "whole lap"} in Street View…</p>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(barPct)}>
                <div className="h-full bg-[#e10600] transition-all" style={{ width: `${barPct}%` }} />
              </div>
              <p className="mt-2 text-xs tabular-nums text-zinc-500">{stepLabel}</p>
              <Btn onClick={onExit} className="mt-6">
                Cancel
              </Btn>
            </div>
          </div>
        ) : null}

        {noImagery && phase === "ready" ? <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded bg-amber-500 px-3 py-1 text-sm font-semibold text-black">No Street View imagery here: skipping the gap</div> : null}
        {capHit && phase === "ready" ? <div className="absolute left-1/2 top-12 z-10 -translate-x-1/2 rounded bg-zinc-800 px-3 py-1 text-xs">Street View lookup limit for this session reached: some of the lap is map-only.</div> : null}
        {mode === "free" && phase === "ready" ? <div className="absolute left-1/2 top-4 z-10 -translate-x-1/2 rounded bg-black/70 px-3 py-1 text-xs">Free look: drag to look around. Switch view back to Cinematic to keep driving.</div> : null}

        {/* HUD */}
        {!loading ? (
          <>
            <div className="absolute bottom-4 left-4 z-10 rounded-lg bg-black/70 p-3 font-mono backdrop-blur">
              <div className="text-4xl font-bold tabular-nums">
                {fmtSpeed(vk, units).replace(/ .*/, "")}
                <span className="ml-1 text-sm">{units === "mi" ? "mph" : "km/h"}</span>
              </div>
              <div className="text-sm">Gear {gear(vk)}</div>
              <div className="mt-1 text-sm">{inCorner ? inCorner.name : nextCorner ? `${nextCorner.name.split(" ")[0]} in ${fmtLen(toNext, units)}` : pitOnly ? `Pit lane ${pit?.speedLimitKph} km/h` : ""}</div>
              {inPit ? <div className="mt-1 rounded bg-blue-600 px-2 text-xs">Pit entry ({pit!.speedLimitKph} km/h)</div> : null}
            </div>
            <div className="absolute right-4 top-4 z-10 rounded-lg bg-black/70 p-2 font-mono text-sm backdrop-blur">
              <div>Lap {fmtLap(t)}</div>
              {!pitOnly
                ? sectorTimes.map((st, k) => (
                    <div key={k} className={k === sector ? "text-yellow-300" : "text-zinc-400"}>
                      S{k + 1} {st.toFixed(1)} s
                    </div>
                  ))
                : null}
            </div>
            <svg className="absolute bottom-4 right-4 z-10 rounded-lg bg-black/60" width={mm.w} height={mm.h} aria-label="Minimap">
              <path d={mm.d} fill="none" stroke="#e5e7eb" strokeWidth={2} />
              {mm.pitD ? <path d={mm.pitD} fill="none" stroke={inPit || pitOnly ? "#60a5fa" : "#1d4ed8"} strokeWidth={inPit || pitOnly ? 3 : 1.5} /> : null}
              <circle cx={pos[0]} cy={pos[1]} r={4} fill="#e10600" stroke="#fff" />
            </svg>
            {showImages ? <div className="absolute bottom-1 left-1/2 z-10 -translate-x-1/2 text-[10px] text-white/70">Imagery © Google</div> : null}
          </>
        ) : null}
      </div>

      {/* controls */}
      <div className="z-30 flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-950 p-2 text-sm">
        <Btn primary onClick={() => setPlaying((p) => !p)} disabled={loading || mode === "free"}>
          {playing ? "Pause" : "Play"}
        </Btn>
        <Btn onClick={() => setT(0)} disabled={loading} title="Back to the start line">
          Restart
        </Btn>
        <input aria-label="Scrub" type="range" min={0} max={lapT} step={0.05} value={t} onChange={(e) => setT(Number(e.target.value))} disabled={loading} className="min-w-[8rem] flex-1 accent-red-600" />
        <label className="flex items-center gap-1">
          Speed
          <select className="rounded bg-zinc-800 px-1 py-1" value={scale} onChange={(e) => setScale(Number(e.target.value))}>
            {[0.25, 0.5, 1, 2, 4].map((x) => (
              <option key={x} value={x}>
                {x}x
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          View
          <select className="rounded bg-zinc-800 px-1 py-1" value={mode} onChange={(e) => setMode(e.target.value as Mode)} disabled={loading}>
            <option value="cinematic">Cinematic</option>
            <option value="onboard">Onboard</option>
            <option value="free">Free look</option>
          </select>
        </label>
        {!pitOnly ? (
          <label className="flex items-center gap-1">
            Jump to
            <select
              className="rounded bg-zinc-800 px-1 py-1"
              value=""
              disabled={loading}
              onChange={(e) => {
                const c = result.geometry.corners.find((x) => x.number === Number(e.target.value));
                if (c) setT(times[Math.min(times.length - 1, Math.round(Math.max(0, c.entryS - 150) / track.ds))]);
              }}
            >
              <option value="">turn…</option>
              {result.geometry.corners.map((c) => (
                <option key={c.number} value={c.number!}>
                  T{c.number}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        {pit ? (
          <Btn onClick={() => switchPath(!pitOnly)} disabled={loading}>
            {pitOnly ? "Drive the lap" : "Drive the pit lane"}
          </Btn>
        ) : null}
        {coverage !== null ? (
          <span className="text-xs text-zinc-400">
            Imagery {Math.round(coverage * 100)}% of {pitOnly ? "pit lane" : "lap"}
            {phase === "ready" && !staticMode ? " · interactive mode" : ""}
          </span>
        ) : null}
        <span className="text-xs text-zinc-500">
          Lookups {StreetViewCoverage.lookups}/{D.sessionLookupCap}
        </span>
        <Btn onClick={onExit} className="ml-auto">
          Exit
        </Btn>
      </div>
    </div>
  );
}
