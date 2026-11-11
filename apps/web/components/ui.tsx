"use client";
import type { Confidence, Severity } from "@apex/shared";
import type { ReactNode } from "react";

const SEV: Record<Severity, { cls: string; icon: string; label: string }> = {
  green: { cls: "bg-green-100 text-green-800 ring-green-600/30 dark:bg-green-900/40 dark:text-green-200", icon: "✓", label: "OK" },
  amber: { cls: "bg-amber-100 text-amber-900 ring-amber-600/30 dark:bg-amber-900/40 dark:text-amber-200", icon: "!", label: "Caution" },
  red: { cls: "bg-red-100 text-red-800 ring-red-600/30 dark:bg-red-900/40 dark:text-red-200", icon: "✕", label: "Problem" },
};

/** Colour is never the only signal (SPEC 10.5): icon + text label. */
export function SeverityChip({ severity }: { severity: Severity }) {
  const s = SEV[severity];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${s.cls}`}>
      <span aria-hidden>{s.icon}</span>
      {s.label}
    </span>
  );
}

export function ConfidenceBadge({ confidence, why }: { confidence: Confidence; why?: string }) {
  if (confidence === "high") return null;
  const low = confidence === "low";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium ${low ? "border border-dotted border-zinc-400 text-zinc-500" : "border border-zinc-300 text-zinc-500"}`}
      title={why ?? (low ? "Estimate: not measured. OSM has no tag for this, so a default for the road class is used. Use a manual override if you know better." : "Derived from related OSM tags (e.g. lane count).")}
    >
      <span aria-hidden>{low ? "◌" : "◐"}</span>
      {low ? "estimate" : "derived"}
    </span>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-lg bg-zinc-100 px-3 py-2 dark:bg-zinc-800/70">
      <div className="text-[11px] uppercase tracking-wide text-zinc-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub ? <div className="text-[11px] text-zinc-500">{sub}</div> : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">{children}</div>;
}

export function Btn({ children, onClick, primary, disabled, title, className = "" }: { children: ReactNode; onClick?: () => void; primary?: boolean; disabled?: boolean; title?: string; className?: string }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:cursor-not-allowed disabled:opacity-40 ${
        primary ? "bg-[#e10600] text-white hover:bg-red-700" : "bg-white text-zinc-800 ring-1 ring-zinc-300 hover:bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700 dark:hover:bg-zinc-700"
      } ${className}`}
    >
      {children}
    </button>
  );
}
