/**
 * Generate articles for the fictional transcripts in
 * `benchmark/article/cases` with the production prompts and model, and
 * run the checks that need no judge. Grading is done by Claude, with the
 * `benchmark-article` skill. See `benchmark/article/README.md`.
 *
 * Saves every article to `scripts/output/`. Requires
 * `AI_GATEWAY_API_KEY`; no database access.
 *
 * Usage:
 *   yarn benchmark:article
 *   yarn benchmark:article --model openai/gpt-6-luna --label luna-6
 *   yarn benchmark:article --cases panel-podcast,repair-tutorial
 *   yarn benchmark:article --update-baseline
 */
import { ArticleStyle } from '@readtube/database';
import { program } from 'commander';
import { appendFileSync, mkdirSync, writeFileSync } from 'fs';
import path from 'path';

import { DEFAULT_AI_MODEL } from '@/constants';
import { type ArticleCase, hashArticleCases, targetLabel } from '@/lib/benchmark/article/cases';
import { checkArticle } from '@/lib/benchmark/article/checks';
import {
  type ArticleRun,
  type ArticleRunFile,
  BASELINE_ARTICLES_PATH,
  loadArticleCases,
  loadBaselineArticles,
} from '@/lib/benchmark/article/files';
import { renderArticleReport } from '@/lib/benchmark/article/report';
import { toCaptionSegments } from '@/lib/benchmark/article/segments';
import { ARTICLE_PROMPT_VERSION } from '@/lib/workflows/article/promptVersion';
import { selectStrategy } from '@/lib/workflows/article/strategies/select';
import type { ArticleWorkflowInput } from '@/lib/workflows/article/strategies/types';

import { forEachConcurrently, parseCount, parseList, withRetries } from './lib/benchmarkRunner';

const OUTPUT_DIR = path.join(__dirname, 'output');
/** Above this share of failed articles the numbers can't be trusted. */
const MAX_FAILURE_RATE = 0.05;

interface Options {
  model: string;
  label?: string;
  cases?: string[];
  runs: number;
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
    durationSeconds: testCase.durationMinutes * 60,
  };
}

async function main(): Promise<void> {
  program
    .option('--model <slug>', 'AI Gateway model to benchmark', DEFAULT_AI_MODEL)
    .option('--label <name>', 'name for this version in reports')
    .option('--cases <ids>', 'comma-separated case ids', parseList)
    .option('--runs <n>', 'articles per case and language', parseCount(1), 1)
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
  // The strategies log their section plan, which drowns the report.
  console.info = () => {};
  const runs: ArticleRun[] = [];
  const failures: string[] = [];
  await forEachConcurrently(jobs, opts.concurrency, async ({ testCase, target, run }) => {
    const input = toWorkflowInput(testCase, target);
    const strategy = selectStrategy(input);
    const label = `${testCase.id} ${targetLabel(target)} #${run + 1}`;
    try {
      const { article, latencyMs } = await withRetries(async () => {
        const startedAt = Date.now();
        const context = { writer: { write: async () => {} }, model: opts.model };
        const article = await strategy.generate(input, context);
        return { article, latencyMs: Date.now() - startedAt };
      });
      runs.push({
        caseId: testCase.id,
        target,
        run,
        strategy: strategy.name,
        article: article.content,
        checks: checkArticle(testCase, target, article.content),
        latencyMs,
        costUsd: costOf(article.usage, prices),
      });
      console.log(`  ${runs.length} of ${jobs.length}: ${label}, ${strategy.name}`);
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
  const markdown = renderArticleReport({
    sides: baseline == null ? [runFile] : [{ ...baseline, label: 'baseline' }, runFile],
    cases,
    graded: [],
    judgeModel: null,
  });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const outputBase = path.join(OUTPUT_DIR, `benchmark-article-${runFile.label}-${Date.now()}`);
  writeFileSync(`${outputBase}.md`, markdown);
  writeFileSync(`${outputBase}.json`, `${JSON.stringify(runFile, null, 2)}\n`);
  console.log(`\n${markdown}\nReport:   ${outputBase}.md\nArticles: ${outputBase}.json`);
  if (process.env.GITHUB_STEP_SUMMARY != null) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }

  if (failures.length > jobs.length * MAX_FAILURE_RATE) {
    console.error(`\n${failures.length} of ${jobs.length} articles failed; not reliable.`);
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
