import type { Grade } from '@/lib/benchmark/summary/grade';

/**
 * A full summary shorter than this multiple of the short one is
 * "thin": the model stopped after its first key point. Measured ratios
 * are bimodal (below 1.8 or above 2.7), so 2 separates them cleanly.
 */
export const THIN_RATIO = 2;

export interface BenchmarkRun {
  caseId: string;
  language: string;
  /** 0-based repetition of the same case and language. */
  run: number;
  short: string;
  full: string;
  latencyMs: number;
  costUsd: number | null;
  /** Only the first few runs of each case are graded, and never thin ones. */
  grade: Grade | null;
}

export interface LanguageMetrics {
  runs: number;
  thinRuns: number;
  thinRate: number;
  gradedRuns: number;
  coreCoverage: number | null;
  allCoverage: number | null;
  majorErrorsPerSummary: number | null;
  medianFullChars: number;
  medianLatencyMs: number;
  meanCostUsd: number | null;
}

export type BenchmarkMetrics = Record<string, LanguageMetrics>;

export function isThin(run: Pick<BenchmarkRun, 'short' | 'full'>): boolean {
  return run.full.length < THIN_RATIO * run.short.length;
}

export function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarizeRuns(runs: readonly BenchmarkRun[]): LanguageMetrics {
  const thinRuns = runs.filter(isThin).length;
  const grades = runs.flatMap((r) => (r.grade == null ? [] : [r.grade]));
  return {
    runs: runs.length,
    thinRuns,
    thinRate: thinRuns / runs.length,
    gradedRuns: grades.length,
    coreCoverage: mean(grades.map((g) => g.coreCoverage)),
    allCoverage: mean(grades.map((g) => g.allCoverage)),
    majorErrorsPerSummary: mean(grades.map((g) => g.majorErrors.length)),
    medianFullChars: median(runs.map((r) => r.full.length)),
    medianLatencyMs: median(runs.map((r) => r.latencyMs)),
    meanCostUsd: mean(runs.flatMap((r) => (r.costUsd == null ? [] : [r.costUsd]))),
  };
}

export function aggregateByLanguage(runs: readonly BenchmarkRun[]): BenchmarkMetrics {
  const languages = Array.from(new Set(runs.map((r) => r.language)));
  return Object.fromEntries(
    languages.map((language) => [
      language,
      summarizeRuns(runs.filter((r) => r.language === language)),
    ])
  );
}
