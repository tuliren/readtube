/**
 * Benchmark the production summary prompt and model on the fictional
 * transcripts in `benchmark/summary/cases`, and compare the result with
 * `benchmark/summary/baseline.json`. See `benchmark/summary/README.md`.
 *
 * Exits with 1 on a significant regression or when too many calls fail.
 * Writes a markdown report and every generated summary to
 * `scripts/output/`, and appends the report to the job summary when run
 * in GitHub Actions. Requires `AI_GATEWAY_API_KEY`; no database access.
 *
 * Usage:
 *   yarn benchmark:summary
 *   yarn benchmark:summary --model openai/gpt-6-luna
 *   yarn benchmark:summary --cases five-tips,phone-review --runs 3
 *   yarn benchmark:summary --update-baseline
 */
import { InvalidArgumentError, program } from 'commander';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'fs';
import path from 'path';

import { DEFAULT_AI_MODEL } from '@/constants';
import { generateSummary } from '@/lib/ai/generateSummary';
import { type BenchmarkCase, hashCases, parseBenchmarkCase } from '@/lib/benchmark/summary/cases';
import { type Baseline, baselineMismatch } from '@/lib/benchmark/summary/compare';
import { JUDGE_MODEL, gradeSummary } from '@/lib/benchmark/summary/grade';
import { type BenchmarkRun, aggregateByLanguage, isThin } from '@/lib/benchmark/summary/metrics';
import {
  type BenchmarkReport,
  renderReport,
  reportRegressions,
} from '@/lib/benchmark/summary/report';
import { TARGET_LANGUAGES } from '@/lib/language/names';
import { buildSummaryPrompt } from '@/lib/workflows/summary/buildPrompt';
import { SUMMARY_FIELDS, SUMMARY_PROMPT_VERSION } from '@/lib/workflows/summary/promptSections';

const BENCHMARK_DIR = path.join(__dirname, '..', 'benchmark', 'summary');
const CASES_DIR = path.join(BENCHMARK_DIR, 'cases');
const BASELINE_PATH = path.join(BENCHMARK_DIR, 'baseline.json');
const OUTPUT_DIR = path.join(__dirname, 'output');

const CALL_TIMEOUT_MS = 180_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 3_000;
/** Above this share of failed calls the numbers can't be trusted. */
const MAX_FAILURE_RATE = 0.05;

interface Options {
  model: string;
  languages: string[];
  cases?: string[];
  runs: number;
  gradedRuns: number;
  concurrency: number;
  updateBaseline: boolean;
}

function parseList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseLanguages(value: string): string[] {
  const languages = Array.from(new Set(parseList(value)));
  const known: string[] = TARGET_LANGUAGES.map((language) => language.code);
  if (languages.length === 0 || languages.some((language) => !known.includes(language))) {
    throw new InvalidArgumentError(`Use codes from: ${known.join(', ')}.`);
  }
  return languages;
}

function parseCount(min: number) {
  return (value: string): number => {
    const count = Number(value);
    if (!Number.isInteger(count) || count < min) {
      throw new InvalidArgumentError(`Use a whole number, ${min} or more.`);
    }
    return count;
  };
}

function loadCases(ids: string[] | undefined): BenchmarkCase[] {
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

async function withRetries<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    }
  }
}

async function forEachConcurrently<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      await fn(items[next++]);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}

interface BenchmarkOutcome {
  runs: BenchmarkRun[];
  failures: string[];
  totalCalls: number;
  totalCostUsd: number;
}

async function runBenchmark(
  cases: readonly BenchmarkCase[],
  opts: Options
): Promise<BenchmarkOutcome> {
  // Repetitions on the outside, so a case's runs are spread over time.
  const jobs = Array.from({ length: opts.runs }, (_, run) => run).flatMap((run) =>
    cases.flatMap((testCase) => opts.languages.map((language) => ({ testCase, language, run })))
  );
  const outcome: BenchmarkOutcome = { runs: [], failures: [], totalCalls: 0, totalCostUsd: 0 };
  const { runs } = outcome;

  /** Returns null, and records the failure, once retries run out. */
  const attempt = async <T>(label: string, call: () => Promise<T>): Promise<T | null> => {
    outcome.totalCalls++;
    try {
      return await withRetries(call);
    } catch (err) {
      outcome.failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  await forEachConcurrently(jobs, opts.concurrency, async ({ testCase, language, run }) => {
    const label = `${testCase.id} ${language} #${run + 1}`;
    const prompt = buildSummaryPrompt(
      SUMMARY_FIELDS,
      language,
      null,
      testCase.title,
      testCase.channel,
      testCase.transcript
    );
    const generated = await attempt(`Generate ${label}`, () =>
      generateSummary(opts.model, prompt, CALL_TIMEOUT_MS)
    );
    if (generated == null) {
      return;
    }
    const { summary, stats } = generated;
    const short = summary.short?.content ?? '';
    const full = summary.full?.content ?? '';
    // Thin summaries have their own metric. Grading them too would let a
    // random early stop swing the coverage average.
    const graded =
      run < opts.gradedRuns && !isThin({ short, full })
        ? await attempt(`Grade ${label}`, () => gradeSummary(testCase, full, CALL_TIMEOUT_MS))
        : null;
    outcome.totalCostUsd += (stats.costUsd ?? 0) + (graded?.costUsd ?? 0);
    runs.push({
      caseId: testCase.id,
      language,
      run,
      short,
      full,
      latencyMs: stats.latencyMs,
      costUsd: stats.costUsd,
      grade: graded?.grade ?? null,
    });
    if (runs.length % 20 === 0) {
      console.log(`  ${runs.length} of ${jobs.length} done`);
    }
  });

  runs.sort(
    (a, b) =>
      a.caseId.localeCompare(b.caseId) ||
      opts.languages.indexOf(a.language) - opts.languages.indexOf(b.language) ||
      a.run - b.run
  );
  return outcome;
}

async function main(): Promise<void> {
  program
    .option('--model <slug>', 'AI Gateway model to benchmark', DEFAULT_AI_MODEL)
    .option('--languages <codes>', 'comma-separated target languages', parseLanguages, [
      'zh-Hans',
      'en',
    ])
    .option('--cases <ids>', 'comma-separated case ids; skips the baseline comparison', parseList)
    .option('--runs <n>', 'summaries per case and language', parseCount(1), 10)
    .option('--graded-runs <n>', 'how many of those to grade', parseCount(0), 2)
    .option('--concurrency <n>', 'parallel model calls', parseCount(1), 20)
    .option('--update-baseline', 'save this run as the new baseline', false)
    .parse();
  const opts = program.opts<Options>();
  if (opts.updateBaseline && opts.cases != null) {
    throw new Error('--update-baseline needs the full set of cases; drop --cases.');
  }

  const cases = loadCases(opts.cases);
  console.log(
    `Prompt ${SUMMARY_PROMPT_VERSION} on ${opts.model}: ${cases.length} cases × ${opts.languages.join(', ')} × ${opts.runs} runs`
  );
  const { runs, failures, totalCalls, totalCostUsd } = await runBenchmark(cases, opts);
  if (runs.length === 0) {
    throw new Error(`Every call failed. ${failures[0]}`);
  }

  const identity = {
    promptVersion: SUMMARY_PROMPT_VERSION,
    model: opts.model,
    judgeModel: JUDGE_MODEL,
    casesHash: hashCases(cases),
  };
  const baseline = existsSync(BASELINE_PATH)
    ? (JSON.parse(readFileSync(BASELINE_PATH, 'utf8')) as Baseline)
    : null;
  const report: BenchmarkReport = {
    ...identity,
    cases,
    runs,
    metrics: aggregateByLanguage(runs),
    failures,
    totalCostUsd,
    baseline,
    baselineMismatch: baselineMismatch(baseline, identity),
  };

  const markdown = renderReport(report);
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const outputBase = path.join(OUTPUT_DIR, `benchmark-summary-${Date.now()}`);
  writeFileSync(`${outputBase}.md`, markdown);
  writeFileSync(`${outputBase}.json`, `${JSON.stringify(runs, null, 2)}\n`);
  console.log(`\n${markdown}\nReport:    ${outputBase}.md\nSummaries: ${outputBase}.json`);
  if (process.env.GITHUB_STEP_SUMMARY != null) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  }

  if (failures.length > totalCalls * MAX_FAILURE_RATE) {
    console.error(`\n${failures.length} of ${totalCalls} calls failed; results are not reliable.`);
    process.exitCode = 1;
    return;
  }
  if (opts.updateBaseline) {
    const updated: Baseline = {
      ...identity,
      generatedAt: new Date().toISOString(),
      metrics: report.metrics,
    };
    writeFileSync(BASELINE_PATH, `${JSON.stringify(updated, null, 2)}\n`);
    console.log(`Baseline:  ${BASELINE_PATH}`);
    return;
  }
  if (reportRegressions(report).length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
