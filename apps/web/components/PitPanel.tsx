"use client";
import type { AnalysisResult } from "@apex/shared";
import { TEMPLATE_INFO } from "@apex/engine";
import { fmtLen, type Units } from "@/lib/units";
import { Btn, ConfidenceBadge, Empty, SeverityChip, Stat } from "./ui";

export default function PitPanel({ result, units, index, onIndex, layerOn, onToggleLayer, onFly }: { result: AnalysisResult | null; units: Units; index: number; onIndex: (i: number) => void; layerOn: boolean; onToggleLayer: () => void; onFly: (s0: number, s1?: number) => void }) {
  if (!result || !result.closed) return <Empty>Close the loop to place the pit lane, start grid and paddock.</Empty>;
  if (result.pitNone) return <Empty>{result.pitNone}</Empty>;
  const n = result.pitCandidates.length;
  const pit = result.pitCandidates[Math.min(index, n - 1)];
  if (!pit) return <Empty>Computing pit lane candidates…</Empty>;
  const t = TEMPLATE_INFO[pit.template];
  const g = pit.grid;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Btn onClick={() => onIndex((index + 1) % n)} disabled={n < 2} title="Cycle the ranked pit candidates">
          Try another placement ({index + 1}/{n})
        </Btn>
        <Btn onClick={onToggleLayer}>{layerOn ? "Hide" : "Show"} pit layer</Btn>
        <Btn onClick={() => onFly(pit.entry.sc1, pit.exit.sc2)}>Fly to pit</Btn>
      </div>
      <div className="rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-800/70">
        <div className="font-semibold">
          {t.label} <span className="font-normal text-zinc-500">({t.example})</span>
        </div>
        <p className="text-xs text-zinc-500">{t.note}</p>
        <p className="mt-1 text-xs">
          Score <b>{Math.round(pit.score)}</b>/100 · {pit.side} side of the track
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Pit lane" value={fmtLen(pit.lane.lengthM, units)} sub={`${pit.lane.fastLaneWidthM} m fast lane + ${pit.lane.workingLaneWidthM.toFixed(1)} m working`} />
        <Stat label="Speed limit" value={`${pit.speedLimitKph} km/h`} sub={pit.speedLimitKph === 60 ? `80 would save ${pit.timeLoss.savingIfRaisedS.toFixed(1)} s` : "default limit"} />
        <Stat label="Stop costs" value={`${pit.timeLoss.totalS.toFixed(1)} s`} sub={`lane ${pit.timeLoss.laneOnlyLossS.toFixed(1)} + stop ${pit.timeLoss.stationaryS} + accel ${pit.timeLoss.accelDecelS.toFixed(1)}`} />
        <Stat label="Boxes" value={pit.boxes.length} sub={`entry+lane+exit ${fmtLen(pit.timeLoss.totalLengthM, units)}`} />
        <Stat label="Free beside track" value={Number.isFinite(pit.lane.freeWidthM) ? fmtLen(pit.lane.freeWidthM, units) : "unknown"} sub="needs about 28 m for lane + garages" />
        <Stat label="Exit merge" value={fmtLen(pit.exit.mergeLengthM, units)} sub="to SC2" />
      </div>

      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Start grid</h3>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Grid + run to T1" value={`${fmtLen(g.availableM, units)}`} sub={`needs ${fmtLen(g.requiredM, units)} (${fmtLen(g.gridLengthM, units)} grid + 250 m)`} />
          <Stat label="Grid width" value={Number.isFinite(g.minWidthM) ? fmtLen(g.minWidthM, units) : "n/a"} sub="rule: 15 m through T1" />
          <Stat label="First corner" value={g.t1 ? `T${g.t1.number} · ${Math.round(g.t1.headingChangeDeg)}°` : "n/a"} sub={g.t1?.note} />
          <Stat label="Pole position" value={g.poleSide === "left" ? "Left" : "Right"} sub="inside of T1" />
        </div>
      </section>

      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Paddock</h3>
        {pit.paddock ? (
          <div className="grid grid-cols-2 gap-2">
            <Stat label="Site" value={pit.paddock.kinds.join(" + ")} sub={<ConfidenceBadge confidence="low" why="Land use from OSM; ownership is a guess." />} />
            <Stat label="Area" value={`${Math.round(pit.paddock.areaM2).toLocaleString()} m²`} sub="target 25,000 m²" />
            <Stat label="Distance" value={fmtLen(pit.paddock.distanceM, units)} sub={pit.paddock.acrossTrack ? "across the track: tunnel/bridge" : "garage side"} />
            <Stat label="Availability" value={pit.paddock.availability} sub={pit.paddock.slopePct !== null ? `slope ~${pit.paddock.slopePct.toFixed(1)}%` : "slope unknown"} />
          </div>
        ) : (
          <Empty>No open site found within 600 m: temporary build on closed streets (Monaco model).</Empty>
        )}
      </section>

      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Checks</h3>
        <ul className="space-y-1">
          {pit.checks.map((c, i) => (
            <li key={`${c.id}-${i}`}>
              <button type="button" onClick={() => c.sCoverage[0] && onFly(c.sCoverage[0][0], c.sCoverage[0][1])} className="flex w-full items-start gap-2 rounded p-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <SeverityChip severity={c.severity} />
                <span className="flex-1">
                  {c.message} <code className="text-[10px] text-zinc-500">{c.id}</code>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
