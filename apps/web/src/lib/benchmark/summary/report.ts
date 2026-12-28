import type { BenchmarkCase } from '@/lib/benchmark/summary/cases';
import {
  type Baseline,
  type Regression,
  TOLERANCES,
  findRegressions,
} from '@/lib/benchmark/summary/compare';
import {
  type BenchmarkMetrics,
  type BenchmarkRun,
  type LanguageMetrics,
  mean,
} from '@/lib/benchmark/summary/metrics';
import { isThinSummary } from '@/lib/workflows/summary/fullSummary';

export interface BenchmarkReport {
  promptVersion: string;
  model: string;
  judgeModel: string;
  cases: readonly BenchmarkCase[];
  runs: readonly BenchmarkRun[];
  metrics: BenchmarkMetrics;
  /** Generations or gradings that kept failing after retries. */
  failures: readonly string[];
  totalCostUsd: number;
  baseline: Baseline | null;
  /** Why `baseline` can't be compared, or null when it can. */
  baselineMismatch: string | null;
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

function formatNullable(value: number | null, format: (value: number) => string): string {
  return value == null ? '–' : format(value);
}

const GATED: Record<Regression['metric'], { label: string; format: (value: number) => string }> = {
  thinRate: { label: 'Thin summaries', format: percent },
  coreCoverage: { label: 'Core points covered', format: percent },
  majorErrorsPerSummary: {
    label: 'Major errors per summary',
    format: (value) => value.toFixed(2),
  },
};

const ROWS: { label: string; value: (m: LanguageMetrics) => string }[] = [
  {
    label: GATED.thinRate.label,
    value: (m) => `${percent(m.thinRate)} (${m.thinRuns} of ${m.runs})`,
  },
  {
    label: GATED.coreCoverage.label,
    value: (m) => formatNullable(m.coreCoverage, GATED.coreCoverage.format),
  },
  { label: 'All points covered', value: (m) => formatNullable(m.allCoverage, percent) },
  {
    label: GATED.majorErrorsPerSummary.label,
    value: (m) => formatNullable(m.majorErrorsPerSummary, GATED.majorErrorsPerSummary.format),
  },
  {
    label: 'Median full summary, characters',
    value: (m) => Math.round(m.medianFullChars).toLocaleString('en-US'),
  },
  { label: 'Median time', value: (m) => `${(m.medianLatencyMs / 1000).toFixed(1)}s` },
  {
    label: 'Mean cost per summary',
    value: (m) => formatNullable(m.meanCostUsd, (v) => `$${v.toFixed(5)}`),
  },
];

/** Keep model output from breaking out of a table cell or list item. */
export function inline(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').replace(/</g, '&lt;').trim();
}

export function table(header: string[], rows: string[][]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

export function reportRegressions(report: BenchmarkReport): Regression[] {
  return report.baseline == null || report.baselineMismatch != null
    ? []
    : findRegressions(report.baseline.metrics, report.metrics);
}

function renderVerdict(report: BenchmarkReport): string {
  if (report.baselineMismatch != null) {
    return `**Not compared with a baseline:** ${report.baselineMismatch}.`;
  }
  const regressions = reportRegressions(report);
  if (regressions.length === 0) {
    return '✅ **No significant regression** against the baseline.';
  }
  const items = regressions.map(({ metric, language, baseline, current }) => {
    const { label, format } = GATED[metric];
    return `- ${label} (${language}): ${format(baseline)} → ${format(current)}, allowed change ${format(TOLERANCES[metric])}`;
  });
  return `❌ **Significant regression** against the baseline:\n\n${items.join('\n')}`;
}

function renderMetrics(report: BenchmarkReport): string {
  const compared = report.baselineMismatch == null ? report.baseline : null;
  return Object.entries(report.metrics)
    .map(([language, metrics]) => {
      const before = compared?.metrics[language];
      const header = ['Metric', ...(before == null ? [] : ['Baseline']), 'This run'];
      const rows = ROWS.map(({ label, value }) => [
        label,
        ...(before == null ? [] : [value(before)]),
        value(metrics),
      ]);
      return `### ${language}\n\n${table(header, rows)}`;
    })
    .join('\n\n');
}

function renderCases(report: BenchmarkReport): string {
  const languages = Object.keys(report.metrics);
  const rows = report.cases.map((testCase) => [
    testCase.id,
    testCase.kind,
    ...languages.flatMap((language) => {
      const runs = report.runs.filter((r) => r.caseId === testCase.id && r.language === language);
      const coverage = mean(runs.flatMap((r) => (r.grade == null ? [] : [r.grade.coreCoverage])));
      return [
        `${runs.filter(isThinSummary).length} of ${runs.length}`,
        formatNullable(coverage, percent),
      ];
    }),
  ]);
  const header = ['Case', 'Kind', ...languages.flatMap((l) => [`${l} thin`, `${l} core points`])];
  return `### By case\n\n${table(header, rows)}`;
}

export function renderDetails(title: string, items: string[]): string {
  if (items.length === 0) {
    return '';
  }
  const list = items.map((item) => `- ${item}`).join('\n');
  return `<details><summary>${title} (${items.length})</summary>\n\n${list}\n\n</details>`;
}

/** Markdown report, used for the terminal, the local file, and the
 *  GitHub Actions job summary. */
export function renderReport(report: BenchmarkReport): string {
  const graded = report.runs.flatMap((run) =>
    run.grade == null ? [] : [{ where: `\`${run.caseId}\` ${run.language}`, grade: run.grade }]
  );
  const sections = [
    '# Summary benchmark',
    renderVerdict(report),
    `Prompt \`${report.promptVersion}\` on \`${report.model}\`, graded by \`${report.judgeModel}\`. ${report.runs.length} summaries, ${graded.length} graded, $${report.totalCostUsd.toFixed(2)} in total.`,
    report.failures.length === 0
      ? ''
      : `⚠️ **Calls that failed after retries: ${report.failures.length}.** Some results are missing.`,
    renderMetrics(report),
    renderCases(report),
    renderDetails(
      'Core points missed',
      graded.flatMap(({ where, grade }) =>
        grade.missedCorePoints.map((point) => `${where}: ${inline(point)}`)
      )
    ),
    renderDetails(
      'Major errors',
      graded.flatMap(({ where, grade }) =>
        grade.majorErrors.map((e) => `${where}: ${inline(e.claim)} (${inline(e.why)})`)
      )
    ),
    renderDetails('Failed calls', report.failures.map(inline)),
  ];
  return `${sections.filter((section) => section !== '').join('\n\n')}\n`;
}
