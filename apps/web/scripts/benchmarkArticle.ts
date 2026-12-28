/**
 * Generate articles for the fictional transcripts in
 * `benchmark/article/cases` with the production prompts and model, check
 * them, and have an API judge grade them next to the baseline's articles.
 * See `benchmark/article/README.md`.
 *
 * Saves every article and a report to `scripts/output/`. Requires
 * `AI_GATEWAY_API_KEY`; no database access.
 *
 * Usage:
 *   yarn benchmark:article
 *   yarn benchmark:article --model openai/gpt-6-luna --label luna-6
 *   yarn benchmark:article --cases panel-podcast,repair-tutorial
 *   yarn benchmark:article --graded-runs 0
 *   yarn benchmark:article --update-baseline
 */
import { ArticleStyle } from '@readtube/database';
import { program } from 'commander';
import { appendFileSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';

import { DEFAULT_AI_MODEL } from '@/constants';
import { blindArticles } from '@/lib/benchmark/article/blind';
import { type ArticleCase, hashArticleCases, targetLabel } from '@/lib/benchmark/article/cases';
import { checkArticle } from '@/lib/benchmark/article/checks';
import {
  type ArticleRun,
  type ArticleRunFile,
  BASELINE_ARTICLES_PATH,
  loadArticleCases,
  loadBaselineArticles,
} from '@/lib/benchmark/article/files';
import { gradeArticle } from '@/lib/benchmark/article/grade';
import { type GradedArticle, renderArticleReport } from '@/lib/benchmark/article/report';
import { toCaptionSegments } from '@/lib/benchmark/article/segments';
import { JUDGE_MODEL } from '@/lib/benchmark/summary/grade';
import { generateArticle } from '@/lib/workflows/article/generateArticle';
import { ARTICLE_PROMPT_VERSION } from '@/lib/workflows/article/promptVersion';
import type { ArticleStreamEvent, ArticleWorkflowInput } from '@/lib/workflows/article/types';

import { forEachConcurrently, parseCount, parseList, withRetries } from './lib/benchmarkRunner';

const OUTPUT_DIR = path.join(__dirname, 'output');
const GRADING_TIMEOUT_MS = 300_000;
const GRADING_CONCURRENCY = 13;
/** Above this share of failed calls the numbers can't be trusted. */
const MAX_FAILURE_RATE = 0.05;

interface Options {
  model: string;
  label?: string;
  cases?: string[];
  runs: number;
  gradedRuns: number;
  concurrency: number;
  updateBaseline: boolean;
}

interface TokenPrices {
  input: number;
  output: number;
}

/** USD per token from the gateway's public model list, or null. */
async function fetchTokenPrices(model: string): Promise<TokenPrices | null> {
  try {
    const response = await fetch('https://ai-gateway.vercel.sh/v1/models');
    const { data } = (await response.json()) as {
      data: { id: string; pricing?: { input?: string; output?: string } }[];
    };
    const pricing = data.find((m) => m.id === model)?.pricing;
    const prices = { input: Number(pricing?.input), output: Number(pricing?.output) };
    return Number.isFinite(prices.input) && Number.isFinite(prices.output) ? prices : null;
  } catch {
    return null;
  }
}

function costOf(usage: unknown, prices: TokenPrices | null): number | null {
  const { inputTokens, outputTokens } = (usage ?? {}) as Record<string, unknown>;
  return prices == null || typeof inputTokens !== 'number' || typeof outputTokens !== 'number'
    ? null
    : inputTokens * prices.input + outputTokens * prices.output;
}

function toWorkflowInput(testCase: ArticleCase, target: string | null): ArticleWorkflowInput {
  return {
    transcriptId: 'benchmark',
    style: ArticleStyle.NARRATIVE,
    language: target,
    sourceLanguage: target == null ? testCase.language : null,
    segments: toCaptionSegments(testCase.transcript, testCase.durationMinutes),
    videoTitle: testCase.title,
    channelName: testCase.channel,
  };
}

/** Grade the first `samples` articles per case and language of each side.
 *  The judge sees one article at a time and never the side's name. */
async function gradeSides(
  sides: readonly ArticleRunFile[],
  cases: readonly ArticleCase[],
  samples: number
): Promise<{ graded: GradedArticle[]; failures: string[]; total: number }> {
  const jobs = cases.flatMap((testCase) =>
    blindArticles(testCase.id, sides, samples).map((article) => ({ testCase, article }))
  );
  const graded: GradedArticle[] = [];
  const failures: string[] = [];
  let costUsd = 0;
  await forEachConcurrently(jobs, GRADING_CONCURRENCY, async ({ testCase, article }) => {
    const { side, caseId, target } = article;
    try {
      const result = await withRetries(() => gradeArticle(testCase, article, GRADING_TIMEOUT_MS));
      graded.push({ side, caseId, target, grade: result.grade });
      costUsd += result.costUsd ?? 0;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(`${side}, ${caseId} ${targetLabel(target)}: ${message}`);
    }
  });
  if (jobs.length > 0) {
    console.log(`Graded ${graded.length} of ${jobs.length} articles for $${costUsd.toFixed(2)}`);
  }
  return { graded, failures, total: jobs.length };
}

async function main(): Promise<void> {
  program
    .option('--model <slug>', 'AI Gateway model to benchmark', DEFAULT_AI_MODEL)
    .option('--label <name>', 'name for this version in reports')
    .option('--cases <ids>', 'comma-separated case ids', parseList)
    .option('--runs <n>', 'articles per case and language', parseCount(1), 1)
    .option('--graded-runs <n>', 'how many of those to grade', parseCount(0), 1)
    .option('--concurrency <n>', 'articles generated at a time', parseCount(1), 6)
    .option('--update-baseline', 'save this run as the new baseline', false)
    .parse();
  const opts = program.opts<Options>();
  if (opts.updateBaseline && opts.cases != null) {
    throw new Error('--update-baseline needs the full set of cases; drop --cases.');
  }

  const cases = loadArticleCases(opts.cases);
  const jobs = Array.from({ length: opts.runs }, (_, run) => run).flatMap((run) =>
    cases.flatMap((testCase) => testCase.targets.map((target) => ({ testCase, target, run })))
  );
  console.log(`Prompt ${ARTICLE_PROMPT_VERSION} on ${opts.model}: ${jobs.length} articles`);

  const prices = await fetchTokenPrices(opts.model);
  // Every article logs its plan, which drowns the report.
  console.info = () => {};
  const runs: ArticleRun[] = [];
  const failures: string[] = [];
  await forEachConcurrently(jobs, opts.concurrency, async ({ testCase, target, run }) => {
    const input = toWorkflowInput(testCase, target);
    const label = `${testCase.id} ${targetLabel(target)} #${run + 1}`;
    try {
      const { article, latencyMs, overviewMs, firstTextMs } = await withRetries(async () => {
        const startedAt = Date.now();
        let overviewMs: number | undefined;
        let firstTextMs: number | undefined;
        const write = async (event: ArticleStreamEvent) => {
          if ('overview' in event && event.overview.about !== '') {
            overviewMs ??= Date.now() - startedAt;
          }
          if ('section' in event) {
            firstTextMs ??= Date.now() - startedAt;
          }
        };
        const article = await generateArticle(input, { writer: { write }, model: opts.model });
        return { article, latencyMs: Date.now() - startedAt, overviewMs, firstTextMs };
      });
      runs.push({
        caseId: testCase.id,
        target,
        run,
        article: article.content,
        checks: checkArticle(testCase, target, article.content),
        latencyMs,
        overviewMs,
        firstTextMs,
        costUsd: costOf(article.usage, prices),
      });
      console.log(`  ${runs.length} of ${jobs.length}: ${label}`);
    } catch (err) {
      failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });
  if (runs.length === 0) {
    throw new Error(`Every article failed. ${failures[0]}`);
  }
  runs.sort(
    (a, b) =>
      a.caseId.localeCompare(b.caseId) ||
      targetLabel(a.target).localeCompare(targetLabel(b.target)) ||
      a.run - b.run
  );

  const runFile: ArticleRunFile = {
    label: opts.label ?? ARTICLE_PROMPT_VERSION,
    promptVersion: ARTICLE_PROMPT_VERSION,
    model: opts.model,
    casesHash: hashArticleCases(cases),
    caseIds: cases.map((c) => c.id),
    failures,
    runs,
  };
  const baseline = loadBaselineArticles();
  // Articles written from other transcripts can't be compared.
  const isComparable =
    baseline != null &&
    !opts.updateBaseline &&
    baseline.casesHash === hashArticleCases(loadArticleCases());
  const sides = isComparable ? [{ ...baseline, label: 'baseline' }, runFile] : [runFile];
  const grading = await gradeSides(sides, cases, opts.gradedRuns);
  const markdown = renderArticleReport({
    sides,
    cases,
    graded: grading.graded,
    judgeModel: grading.graded.length === 0 ? null : JUDGE_MODEL,
    gradingFailures: grading.failures,
  });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const outputBase = path.join(OUTPUT_DIR, `benchmark-article-${runFile.label}-${Date.now()}`);
  writeFileSync(`${outputBase}.md`, markdown);
  writeFileSync(`${outputBase}.json`, `${JSON.stringify(runFile, null, 2)}\n`);
  console.log(`\n${markdown}\nReport:   ${outputBase}.md\nArticles: ${outputBase}.json`);
  if (process.env.GITHUB_STEP_SUMMARY != null) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }

  const failed = failures.length + grading.failures.length;
  const calls = jobs.length + grading.total;
  if (failed > calls * MAX_FAILURE_RATE) {
    console.error(`\n${failed} of ${calls} articles and grades failed; not reliable.`);
    process.exitCode = 1;
    return;
  }
  if (opts.updateBaseline) {
    writeFileSync(BASELINE_ARTICLES_PATH, `${JSON.stringify(runFile, null, 2)}\n`);
    console.log(`Baseline: ${BASELINE_ARTICLES_PATH}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
