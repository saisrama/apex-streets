"use client";
import { useMemo } from "react";
import { Area, ComposedChart, Line, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnalysisResult } from "@apex/shared";
import { kph } from "@apex/engine";
import type { Units } from "@/lib/units";

/** Bottom strip: elevation + speed trace with a draggable cursor linked to a map marker (SPEC 10.1). */
export default function ProfileChart({ result, units, cursorS, onCursor }: { result: AnalysisResult | null; units: Units; cursorS: number | null; onCursor: (s: number | null) => void }) {
  const data = useMemo(() => {
    if (!result) return [];
    const ds = result.geometry.sampleDs;
    const step = Math.max(1, Math.round(10 / ds));
    const out: { s: number; v: number; z?: number }[] = [];
    for (let i = 0; i < result.speed.vMs.length; i += step) {
      const sp = kph(result.speed.vMs[i]);
      out.push({ s: i * ds, v: Math.round(units === "mi" ? sp / 1.609344 : sp), z: result.elevationProfile ? Math.round(result.elevationProfile.z[i] * 10) / 10 : undefined });
    }
    return out;
  }, [result, units]);
  if (!result) return <div className="flex h-full items-center justify-center text-xs text-zinc-500">Elevation and speed trace appear here.</div>;
  const zs = data.map((d) => d.z ?? 0);
  const zMin = Math.floor(Math.min(...zs)) - 2;
  const zMax = Math.ceil(Math.max(...zs)) + 2;
  const pit = result.pitCandidates[0];
  const toX = (s: number) => (units === "mi" ? s / 1609.344 : s / 1000);
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        data={data}
        margin={{ top: 6, right: 8, bottom: 0, left: -18 }}
        onMouseMove={(st: { activeLabel?: string | number }) => {
          if (st?.activeLabel !== undefined) onCursor(Number(st.activeLabel));
        }}
        onMouseLeave={() => onCursor(null)}
      >
        <XAxis dataKey="s" type="number" domain={[0, "dataMax"]} tickFormatter={(s: number) => `${toX(s).toFixed(1)}`} tick={{ fontSize: 10 }} unit={units === "mi" ? "mi" : "km"} />
        <YAxis yAxisId="v" tick={{ fontSize: 10 }} domain={[0, "dataMax + 20"]} />
        {result.elevationProfile ? <YAxis yAxisId="z" orientation="right" tick={{ fontSize: 10 }} domain={[zMin, zMax]} /> : null}
        {result.elevationProfile ? <Area yAxisId="z" dataKey="z" type="monotone" stroke="#71717a" fill="#a1a1aa" fillOpacity={0.25} isAnimationActive={false} name="Elevation (m)" /> : null}
        <Line yAxisId="v" dataKey="v" type="monotone" stroke="#e10600" dot={false} strokeWidth={1.5} isAnimationActive={false} name={units === "mi" ? "Speed (mph)" : "Speed (km/h)"} />
        {pit ? <ReferenceArea yAxisId="v" x1={pit.lane.s0} x2={pit.lane.s1 > pit.lane.s0 ? pit.lane.s1 : result.geometry.lengthM} fill="#2563eb" fillOpacity={0.08} /> : null}
        {result.geometry.corners.map((c) => (
          <ReferenceLine key={c.number} yAxisId="v" x={c.apexS} stroke="#d4d4d8" strokeDasharray="2 3" label={{ value: `T${c.number}`, position: "insideTop", fontSize: 9, fill: "#71717a" }} />
        ))}
        {cursorS !== null ? <ReferenceLine yAxisId="v" x={cursorS} stroke="#e10600" /> : null}
        <Tooltip labelFormatter={(s) => `${toX(Number(s)).toFixed(2)} ${units === "mi" ? "mi" : "km"}`} contentStyle={{ fontSize: 11 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}
