import { existsSync, readFileSync, readdirSync } from 'fs';
import path from 'path';

import { type ArticleCase, parseArticleCase } from '@/lib/benchmark/article/cases';
import type { ArticleChecks } from '@/lib/benchmark/article/checks';
import { loadCases } from '@/lib/benchmark/summary/files';

const BENCHMARK_DIR = path.join(__dirname, '../../../../benchmark/article');
const CASES_DIR = path.join(BENCHMARK_DIR, 'cases');
/** Articles by the production prompt and model, to grade new ones against. */
export const BASELINE_ARTICLES_PATH = path.join(BENCHMARK_DIR, 'baseline-articles.json');

export interface ArticleRun {
  caseId: string;
  target: string | null;
  /** 0-based repetition of the same case and target. */
  run: number;
  article: string;
  checks: ArticleChecks;
  latencyMs: number;
  /** Until the reader saw what the video is about. Missing in older files. */
  overviewMs?: number;
  /** Until the text of the article began to arrive. Missing in older files. */
  firstTextMs?: number;
  costUsd: number | null;
}

/** What `benchmarkArticle.ts` saves, and the shape of the baseline. */
export interface ArticleRunFile {
  /** Name for this side in reports. */
  label: string;
  promptVersion: string;
  model: string;
  casesHash: string;
  caseIds: string[];
  failures: string[];
  runs: ArticleRun[];
}

/** All committed cases, or only `ids`. Throws on an unknown id. */
export function loadArticleCases(ids?: readonly string[]): ArticleCase[] {
  const summaryCases = loadCases();
  const all = readdirSync(CASES_DIR)
    .filter((file) => file.endsWith('.json'))
    .sort()
    .map((file) =>
      parseArticleCase(readFileSync(path.join(CASES_DIR, file), 'utf8'), summaryCases)
    );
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

export const readArticleRunFile = (file: string): ArticleRunFile =>
  JSON.parse(readFileSync(file, 'utf8')) as ArticleRunFile;

export const loadBaselineArticles = (): ArticleRunFile | null =>
  existsSync(BASELINE_ARTICLES_PATH) ? readArticleRunFile(BASELINE_ARTICLES_PATH) : null;
