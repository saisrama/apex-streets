"use client";
import { useMemo, useState } from "react";
import type { AnalysisResult, Corner } from "@apex/shared";
import { fmtDist, fmtLap, fmtLen, fmtSpeed, type Units } from "@/lib/units";
import { Empty, Stat } from "./ui";

type SortKey = "number" | "class" | "headingChangeDeg" | "minRadiusM" | "apexSpeedKph";

export default function AnalysisPanel({ result, units, onFly, elevationSource }: { result: AnalysisResult | null; units: Units; onFly: (s0: number, s1?: number) => void; elevationSource: string | null }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "number", dir: 1 });
  const corners = useMemo(() => {
    const cs = result?.geometry.corners.slice() ?? [];
    cs.sort((a, b) => {
      const va = a[sort.key] as number | string | null;
      const vb = b[sort.key] as number | string | null;
      return (va! < vb! ? -1 : va! > vb! ? 1 : 0) * sort.dir;
    });
    return cs;
  }, [result, sort]);

  if (!result) return <Empty>Click on the map to place waypoints. The route follows real roads (one-way streets are ignored, as on a race weekend). Close the loop to get the full analysis.</Empty>;
  const g = result.geometry;
  const e = g.elevation;
  const head = (k: SortKey, label: string) => (
    <th scope="col" className="cursor-pointer select-none px-1 py-1 text-left font-medium hover:text-zinc-900 dark:hover:text-white" onClick={() => setSort((s) => ({ key: k, dir: s.key === k ? ((-s.dir) as 1 | -1) : 1 }))} aria-sort={sort.key === k ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button type="button" className="focus:outline-none focus-visible:underline">
        {label}
        {sort.key === k ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Length" value={fmtDist(g.lengthM, units)} sub={result.closed ? "closed loop" : "open, not closed"} />
        <Stat label="Lap estimate" value={fmtLap(result.speed.lapTimeS)} sub={`avg ${fmtSpeed(result.speed.meanSpeedKph, units)}`} />
        <Stat label="Turns" value={g.turnCount} sub={`${g.leftRightCounts.L} left / ${g.leftRightCounts.R} right, ${g.kinks.length} kinks`} />
        <Stat label="Longest straight" value={fmtLen(g.longestStraightM, units)} sub={`top ${fmtSpeed(result.speed.topSpeedKph, units)}`} />
        <Stat label="Elevation" value={e.available ? `${fmtLen(e.maxM - e.minM, units)} range` : "loading / n/a"} sub={e.available ? `climb ${fmtLen(e.totalClimbM, units)}, max ${e.maxGradientPct.toFixed(1)}%` : undefined} />
        <Stat label="Crests" value={e.available ? e.crests.length : "n/a"} sub={e.available ? `${e.crests.filter((c) => c.blind).length} blind` : elevationSource ?? undefined} />
      </div>
      {elevationSource && e.available ? <p className="text-[11px] text-zinc-500">Elevation: {elevationSource}, smoothed over 30 m.</p> : null}
      <div className="overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <caption className="sr-only">Corners</caption>
          <thead className="text-zinc-500">
            <tr>
              {head("number", "T")}
              <th scope="col" className="px-1 py-1 text-left font-medium">
                Name
              </th>
              {head("class", "Type")}
              {head("headingChangeDeg", "Angle")}
              {head("minRadiusM", "Min R")}
              {head("apexSpeedKph", "Apex")}
            </tr>
          </thead>
          <tbody>
            {corners.map((c: Corner) => (
              <tr key={c.number} className="cursor-pointer border-t border-zinc-200 hover:bg-zinc-100 dark:border-zinc-800 dark:hover:bg-zinc-800" onClick={() => onFly(c.entryS, c.exitS)} tabIndex={0} onKeyDown={(ev) => ev.key === "Enter" && onFly(c.entryS, c.exitS)}>
                <td className="px-1 py-1 font-semibold">T{c.number}</td>
                <td className="max-w-[9rem] truncate px-1 py-1" title={c.streetName ?? ""}>
                  {c.streetName ?? "—"}
                  {c.complexId ? <span className="ml-1 text-[10px] text-purple-600">C{c.complexId}</span> : null}
                </td>
                <td className="px-1 py-1 capitalize">{c.class}</td>
                <td className="px-1 py-1">
                  {Math.round(c.headingChangeDeg)}° {c.direction}
                </td>
                <td className="px-1 py-1">{fmtLen(c.minRadiusM, units)}</td>
                <td className="px-1 py-1">{fmtSpeed(c.apexSpeedKph, units)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {corners.length === 0 ? <p className="mt-2 text-xs text-zinc-500">No counted corners yet.</p> : null}
      </div>
      <p className="text-[11px] text-zinc-500">Lap time from a quasi-steady-state model (grip, downforce, power, braking at 4.1 g). Uncalibrated assumptions: compare with real circuits in the Score tab.</p>
    </div>
  );
}
