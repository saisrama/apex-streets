import type { ApexConfig, Check, Grade, SubScores, Verdict } from "@apex/shared";

export function totalScore(sub: SubScores, cfg: ApexConfig): number {
  const w = cfg.score.weights;
  return (Object.keys(w) as (keyof SubScores)[]).reduce((acc, k) => acc + (sub[k] * w[k]) / 100, 0);
}

export function grade(total: number, cfg: ApexConfig): Grade {
  const s = cfg.score;
  if (total >= s.gradeA) return "A";
  if (total >= s.gradeB) return "B";
  if (total >= s.gradeC) return "C";
  if (total >= s.gradeD) return "D";
  return "F";
}

/**
 * Verdict gates (SPEC 9.3):
 *  - Not feasible: any hard fail
 *  - Possible with major works: 3+ red checks (distinct ids) or pit/paddock sub-score under 40
 *  - Plausible: everything else
 */
export function verdict(checks: Check[], pitStartScore: number, cfg: ApexConfig): { verdict: Verdict; hardFails: string[]; redIds: string[] } {
  const hardFails = [...new Set(checks.filter((c) => c.hardFail && c.severity === "red").map((c) => c.message))];
  const redIds = [...new Set(checks.filter((c) => c.severity === "red" && c.category !== "coverage").map((c) => c.id))];
  if (hardFails.length) return { verdict: "Not feasible", hardFails, redIds };
  if (redIds.length >= cfg.score.majorWorksRedCount || pitStartScore < cfg.score.majorWorksPitScore) return { verdict: "Possible with major works", hardFails, redIds };
  return { verdict: "Plausible", hardFails, redIds };
}
