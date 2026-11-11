"use client";
import { useState } from "react";
import type { AnalysisResult, Check, Overrides } from "@apex/shared";
import { fmtDist, type Units } from "@/lib/units";
import { Btn, ConfidenceBadge, Empty, SeverityChip } from "./ui";

const GROUPS: { key: Check["category"][]; title: string }[] = [
  { key: ["circuit"], title: "Circuit" },
  { key: ["road"], title: "Road and corridor" },
  { key: ["safety"], title: "Run-off and safety" },
  { key: ["logistics", "coverage"], title: "Logistics and city impact" },
];
const RANK = { red: 0, amber: 1, green: 2 };

export default function FeasibilityPanel({
  result,
  units,
  overrides,
  onOverrides,
  onFly,
  hasFeatures,
  featureError,
}: {
  result: AnalysisResult | null;
  units: Units;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  onFly: (s0: number, s1?: number) => void;
  hasFeatures: boolean;
  featureError: string | null;
}) {
  const [form, setForm] = useState({ s0: "", s1: "", width: "", surface: "asphalt" });
  if (!result) return <Empty>Close the loop to run feasibility checks.</Empty>;
  const L = result.geometry.lengthM;
  const counts = { red: 0, amber: 0, green: 0 };
  result.checks.filter((c) => !["pit", "grid"].includes(c.category)).forEach((c) => counts[c.severity]++);

  const addWidth = () => {
    const s0 = Number(form.s0);
    const s1 = Number(form.s1);
    const m = Number(form.width);
    if (!Number.isFinite(s0) || !Number.isFinite(s1) || !(m > 0)) return;
    onOverrides({ ...overrides, widthBySection: [...(overrides.widthBySection ?? []), { s0, s1, m }] });
  };
  const addSurface = () => {
    const s0 = Number(form.s0);
    const s1 = Number(form.s1);
    if (!Number.isFinite(s0) || !Number.isFinite(s1)) return;
    onOverrides({ ...overrides, surfaceBySection: [...(overrides.surfaceBySection ?? []), { s0, s1, surface: form.surface }] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <SeverityChip severity="red" /> {counts.red}
        <SeverityChip severity="amber" /> {counts.amber}
        <SeverityChip severity="green" /> {counts.green}
      </div>
      {!hasFeatures && !featureError ? <p className="text-xs text-zinc-500">Loading OpenStreetMap features along the route…</p> : null}
      {featureError ? <p className="text-xs text-red-600">OSM features failed to load ({featureError}). Road checks are incomplete.</p> : null}
      {GROUPS.map((g) => {
        const items = result.checks.filter((c) => g.key.includes(c.category)).sort((a, b) => RANK[a.severity] - RANK[b.severity]);
        if (!items.length) return null;
        return (
          <section key={g.title}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">{g.title}</h3>
            <ul className="space-y-1">
              {items.map((c, i) => (
                <li key={`${c.id}-${i}`}>
                  <button
                    type="button"
                    onClick={() => c.sCoverage[0] && onFly(c.sCoverage[0][0], c.sCoverage[0][1])}
                    className="w-full rounded-md p-2 text-left text-sm hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 dark:hover:bg-zinc-800"
                  >
                    <div className="flex items-start gap-2">
                      <SeverityChip severity={c.severity} />
                      <span className="flex-1">{c.message}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 pl-1 text-[11px] text-zinc-500">
                      <code>{c.id}</code>
                      {c.hardFail ? <span className="font-semibold text-red-600">hard fail</span> : null}
                      {c.userOverride ? <span className="rounded bg-blue-100 px-1 text-blue-800">user override</span> : null}
                      <ConfidenceBadge confidence={c.confidence} />
                      <span>{c.source}</span>
                      {c.sCoverage.length && c.sCoverage[0][1] > c.sCoverage[0][0] ? <span>· {fmtDist(c.sCoverage.reduce((a, [x, y]) => a + Math.max(0, y - x), 0), units, 1)}</span> : null}
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}

      <section className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Manual overrides</h3>
        <p className="mb-2 text-[11px] text-zinc-500">Know the real width or surface? An override replaces the estimate for that section (distance from the start line, 0 to {Math.round(L)} m) and is labelled “user override”.</p>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <label className="flex flex-col text-[11px]">
            From (m)
            <input className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" inputMode="decimal" value={form.s0} onChange={(e) => setForm({ ...form, s0: e.target.value })} />
          </label>
          <label className="flex flex-col text-[11px]">
            To (m)
            <input className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" inputMode="decimal" value={form.s1} onChange={(e) => setForm({ ...form, s1: e.target.value })} />
          </label>
          <label className="flex flex-col text-[11px]">
            Width (m)
            <input className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" inputMode="decimal" value={form.width} onChange={(e) => setForm({ ...form, width: e.target.value })} />
          </label>
          <label className="flex flex-col text-[11px]">
            Surface
            <select className="rounded border border-zinc-300 bg-transparent px-2 py-1 text-sm dark:border-zinc-700" value={form.surface} onChange={(e) => setForm({ ...form, surface: e.target.value })}>
              {["asphalt", "concrete", "paving_stones", "sett", "cobblestone", "gravel"].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <Btn onClick={addWidth}>Override width</Btn>
          <Btn onClick={addSurface}>Override surface</Btn>
          <Btn onClick={() => setForm({ ...form, s0: "0", s1: String(Math.round(L)) })}>Whole lap</Btn>
        </div>
        {(overrides.widthBySection?.length || overrides.surfaceBySection?.length) ? (
          <ul className="mt-2 space-y-1 text-xs">
            {overrides.widthBySection?.map((o, i) => (
              <li key={`w${i}`} className="flex items-center justify-between">
                <span>
                  Width {o.m} m on {Math.round(o.s0)}–{Math.round(o.s1)} m
                </span>
                <button type="button" className="text-red-600 hover:underline" onClick={() => onOverrides({ ...overrides, widthBySection: overrides.widthBySection!.filter((_, k) => k !== i) })}>
                  remove
                </button>
              </li>
            ))}
            {overrides.surfaceBySection?.map((o, i) => (
              <li key={`s${i}`} className="flex items-center justify-between">
                <span>
                  Surface {o.surface} on {Math.round(o.s0)}–{Math.round(o.s1)} m
                </span>
                <button type="button" className="text-red-600 hover:underline" onClick={() => onOverrides({ ...overrides, surfaceBySection: overrides.surfaceBySection!.filter((_, k) => k !== i) })}>
                  remove
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
