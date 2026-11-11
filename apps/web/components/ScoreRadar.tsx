"use client";
import { useState } from "react";
import { PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Legend, Tooltip } from "recharts";
import { defaultConfig, type AnalysisResult, type SubScores } from "@apex/shared";
import real from "@/lib/realCircuits.json";
import { Empty, SeverityChip } from "./ui";

const LABELS: Record<keyof SubScores, string> = {
  racing: "Racing",
  challenge: "Challenge",
  spectacle: "Spectacle",
  safety: "Safety",
  feasibility: "Feasibility",
  pitStart: "Pit & start",
  spectators: "Spectators",
};

interface RealCircuit {
  name: string;
  total: number | null;
  grade: string | null;
  verdict: string | null;
  subscores: SubScores | null;
}

const VERDICT_STYLE: Record<string, string> = {
  Plausible: "bg-green-600",
  "Possible with major works": "bg-amber-500",
  "Not feasible": "bg-red-600",
};

export default function ScoreRadar({ result, onFly }: { result: AnalysisResult | null; onFly: (s0: number, s1?: number) => void }) {
  const [compare, setCompare] = useState<string>("");
  if (!result) return <Empty>Close the loop to score the circuit.</Empty>;
  const sc = result.score;
  const cmp = (real as RealCircuit[]).find((r) => r.name === compare && r.subscores);
  const data = (Object.keys(LABELS) as (keyof SubScores)[]).map((k) => ({ axis: LABELS[k], you: Math.round(sc.subscores[k]), ref: cmp?.subscores ? Math.round(cmp.subscores[k]) : undefined, weight: defaultConfig.score.weights[k] }));
  const headline = sc.verdict === "Not feasible" ? "Not feasible" : `${Math.round(sc.total)}`;
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4">
        <div className="flex h-24 w-24 flex-col items-center justify-center rounded-full bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
          <div className="text-3xl font-bold tabular-nums">{Math.round(sc.total)}</div>
          <div className="text-xs">grade {sc.grade}</div>
        </div>
        <div className="flex-1">
          <div className={`inline-block rounded px-2 py-1 text-sm font-semibold text-white ${VERDICT_STYLE[sc.verdict]}`}>{sc.verdict === "Not feasible" ? `✕ ${headline}` : sc.verdict === "Plausible" ? `✓ ${sc.verdict}` : `! ${sc.verdict}`}</div>
          {sc.hardFails.length ? (
            <ul className="mt-1 list-disc pl-4 text-xs text-red-700 dark:text-red-400">
              {sc.hardFails.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
          ) : null}
          {!result.closed ? <p className="mt-1 text-xs text-zinc-500">Loop not closed: pit, grid and score are provisional.</p> : null}
        </div>
      </div>

      <div className="h-64 w-full" role="img" aria-label={`Radar chart of sub-scores: ${data.map((d) => `${d.axis} ${d.you}`).join(", ")}`}>
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={data} outerRadius="72%">
            <PolarGrid />
            <PolarAngleAxis dataKey="axis" tick={{ fontSize: 11 }} />
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false} />
            <Radar name="This circuit" dataKey="you" stroke="#e10600" fill="#e10600" fillOpacity={0.35} />
            {cmp ? <Radar name={cmp.name} dataKey="ref" stroke="#2563eb" fill="#2563eb" fillOpacity={0.15} /> : null}
            <Tooltip />
            {cmp ? <Legend /> : null}
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <label className="flex items-center gap-2 text-xs">
        Compare with
        <select className="flex-1 rounded border border-zinc-300 bg-transparent px-2 py-1 dark:border-zinc-700" value={compare} onChange={(e) => setCompare(e.target.value)}>
          <option value="">(none)</option>
          {(real as RealCircuit[]).map((r) => (
            <option key={r.name} value={r.name} disabled={!r.subscores}>
              {r.name}
              {r.total !== null ? ` (${Math.round(r.total)})` : " (not calibrated yet)"}
            </option>
          ))}
        </select>
      </label>
      <table className="w-full text-xs tabular-nums">
        <tbody>
          {data.map((d) => (
            <tr key={d.axis} className="border-t border-zinc-200 dark:border-zinc-800">
              <td className="py-1">{d.axis}</td>
              <td className="py-1 text-zinc-500">weight {d.weight}</td>
              <td className="py-1 text-right font-semibold">{d.you}</td>
              {cmp ? <td className="py-1 text-right text-blue-600">{d.ref}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>

      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Race engineer notes</h3>
        <ol className="space-y-1">
          {sc.notes.map((n, i) => (
            <li key={i}>
              <button type="button" onClick={() => onFly(n.s[0], n.s[1])} className="flex w-full items-start gap-2 rounded p-1.5 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800">
                <SeverityChip severity={n.severity} />
                <span className="flex-1">{n.text}</span>
              </button>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
