import type { ApexConfig, PitTemplate } from "@apex/shared";

/** Design templates from real street circuits (SPEC 2.3 / 8.5 step 4). */
export const TEMPLATE_INFO: Record<PitTemplate, { label: string; example: string; note: string }> = {
  "straight-side": {
    label: "Straight-side",
    example: "most circuits",
    note: "Pit lane runs parallel to the start/finish straight; entry before the last corner, exit after the line.",
  },
  "corner-exit-branch": {
    label: "Corner-exit branch",
    example: "Miami",
    note: "The straight is short, so the pit lane branches off at the exit of the previous corner.",
  },
  "outside-merge": {
    label: "Outside merge",
    example: "Jeddah",
    note: "The pit exit wraps around the outside of the next corner. Unsafe if it merges inside a braking zone.",
  },
  "monaco-separated": {
    label: "Separated (legacy exception)",
    example: "Monaco",
    note: "Pit lane physically separated from the track with a long marked exit line. Temporary and a safety compromise.",
  },
};

export function templatePenalty(t: PitTemplate, cfg: ApexConfig): number {
  return cfg.pit.templatePenalty[t] ?? 0;
}
