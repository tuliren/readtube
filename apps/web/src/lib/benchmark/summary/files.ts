import { existsSync, readFileSync, readdirSync } from 'fs';
import path from 'path';

import type { BaselineSummaries } from '@/lib/benchmark/summary/blind';
import { type BenchmarkCase, parseBenchmarkCase } from '@/lib/benchmark/summary/cases';
import type { Baseline } from '@/lib/benchmark/summary/compare';
import type { BenchmarkRun } from '@/lib/benchmark/summary/metrics';

const BENCHMARK_DIR = path.join(__dirname, '../../../../benchmark/summary');
const CASES_DIR = path.join(BENCHMARK_DIR, 'cases');
export const BASELINE_PATH = path.join(BENCHMARK_DIR, 'baseline.json');
export const BASELINE_SUMMARIES_PATH = path.join(BENCHMARK_DIR, 'baseline-summaries.json');

/** What `benchmarkSummary.ts` saves for each run, next to its report. */
export interface BenchmarkRunFile {
  promptVersion: string;
  model: string;
  casesHash: string;
  caseIds: string[];
  failures: string[];
  totalCostUsd: number;
  runs: BenchmarkRun[];
}

/** All committed cases, or only `ids`. Throws on an unknown id. */
export function loadCases(ids?: readonly string[]): BenchmarkCase[] {
  const all = readdirSync(CASES_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) => parseBenchmarkCase(readFileSync(path.join(CASES_DIR, file), 'utf8')));
  if (ids == null) {
    return all;
  }
  const unknown = ids.filter((id) => !all.some((c) => c.id === id));
  if (ids.length === 0 || unknown.length > 0) {
    throw new Error(
      `Unknown cases: "${unknown.join(', ')}". Use: ${all.map((c) => c.id).join(', ')}`
    );
  }
  return all.filter((c) => ids.includes(c.id));
}

function readJson<T>(file: string): T | null {
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
}

export const loadBaseline = () => readJson<Baseline>(BASELINE_PATH);
export const loadBaselineSummaries = () => readJson<BaselineSummaries>(BASELINE_SUMMARIES_PATH);
