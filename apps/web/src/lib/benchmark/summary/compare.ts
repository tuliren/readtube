import type { BenchmarkMetrics } from '@/lib/benchmark/summary/metrics';

/** Results of the current production prompt and model, committed as
 *  `benchmark/summary/baseline.json`. */
export interface Baseline {
  promptVersion: string;
  model: string;
  judgeModel: string;
  casesHash: string;
  generatedAt: string;
  metrics: BenchmarkMetrics;
}

/**
 * How much worse a metric may get before it counts as a regression.
 * Sized to sit above the run-to-run noise of an unchanged prompt at the
 * default run counts; smaller runs are noisier and can trip them by
 * chance.
 */
export const TOLERANCES = {
  thinRate: 0.05,
  coreCoverage: 0.05,
  majorErrorsPerSummary: 0.25,
} as const;

/** Float slack, so a change of exactly the tolerance passes. */
const EPSILON = 1e-9;

export interface Regression {
  language: string;
  metric: keyof typeof TOLERANCES;
  baseline: number;
  current: number;
}

/** Why a baseline can't be compared with this run, or null if it can. */
export function baselineMismatch(
  baseline: Baseline | null,
  current: Pick<Baseline, 'judgeModel' | 'casesHash'>
): string | null {
  if (baseline == null) {
    return 'there is no baseline yet';
  }
  if (baseline.judgeModel !== current.judgeModel) {
    return `the baseline was graded by ${baseline.judgeModel}`;
  }
  if (baseline.casesHash !== current.casesHash) {
    return 'the baseline used a different set of cases';
  }
  return null;
}

export function findRegressions(
  baseline: BenchmarkMetrics,
  current: BenchmarkMetrics
): Regression[] {
  return Object.entries(current).flatMap(([language, now]) => {
    const before = baseline[language];
    if (before == null) {
      return [];
    }
    const candidates = [
      { metric: 'thinRate', higherIsWorse: true },
      { metric: 'coreCoverage', higherIsWorse: false },
      { metric: 'majorErrorsPerSummary', higherIsWorse: true },
    ] as const;
    return candidates.flatMap(({ metric, higherIsWorse }) => {
      const from = before[metric];
      const to = now[metric];
      if (from == null || to == null) {
        return [];
      }
      const worseBy = higherIsWorse ? to - from : from - to;
      return worseBy > TOLERANCES[metric] + EPSILON
        ? [{ language, metric, baseline: from, current: to }]
        : [];
    });
  });
}
