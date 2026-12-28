import { type ArticleCase, isConversation, targetLabel } from '@/lib/benchmark/article/cases';
import type { ArticleRun, ArticleRunFile } from '@/lib/benchmark/article/files';
import { type ArticleGrade, DEFECT_TYPES, type DefectType } from '@/lib/benchmark/article/grade';
import { mean } from '@/lib/benchmark/summary/metrics';
import { inline, renderDetails, table } from '@/lib/benchmark/summary/report';

export interface GradedArticle {
  side: string;
  caseId: string;
  target: string | null;
  grade: ArticleGrade;
}

export interface ArticleReport {
  sides: readonly ArticleRunFile[];
  cases: readonly ArticleCase[];
  /** Empty when only the automatic checks ran. */
  graded: readonly GradedArticle[];
  judgeModel: string | null;
  /** Articles the API judge failed to grade. */
  gradingFailures?: readonly string[];
}

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const format = (value: number | null, show: (value: number) => string) =>
  value == null ? '–' : show(value);
const average = <T>(items: readonly T[], value: (item: T) => number | null) =>
  mean(items.map(value).filter((v): v is number => v != null));

const CHECK_ROWS: { label: string; value: (runs: readonly ArticleRun[]) => string }[] = [
  {
    label: 'Paragraphs with an "I" that is nobody’s',
    value: (runs) =>
      format(
        average(runs, (r) => r.checks.unattributedFirstPerson),
        percent
      ),
  },
  {
    label: 'Length against the transcript',
    value: (runs) =>
      format(
        average(runs, (r) => r.checks.lengthRatio),
        percent
      ),
  },
  {
    label: 'Sections',
    value: (runs) =>
      format(
        average(runs, (r) => r.checks.sections),
        (v) => v.toFixed(1)
      ),
  },
  {
    label: 'Mean time',
    value: (runs) =>
      format(
        average(runs, (r) => r.latencyMs),
        (v) => `${(v / 1000).toFixed(0)}s`
      ),
  },
  ...(
    [
      ['Mean time to the overview', (r) => r.overviewMs],
      ['Mean time to the first text', (r) => r.firstTextMs],
    ] satisfies [string, (run: ArticleRun) => number | undefined][]
  ).map(([label, ms]) => ({
    label,
    value: (runs: readonly ArticleRun[]) =>
      format(
        average(runs, (r) => ms(r) ?? null),
        (v) => `${(v / 1000).toFixed(0)}s`
      ),
  })),
  {
    label: 'Mean cost per article',
    value: (runs) =>
      format(
        average(runs, (r) => r.costUsd),
        (v) => `$${v.toFixed(4)}`
      ),
  },
];

const countDefects = (type: DefectType) => (g: GradedArticle) =>
  g.grade.defects.filter((d) => d.type === type).length;

const GRADE_ROWS: { label: string; value: (graded: readonly GradedArticle[]) => string }[] = [
  {
    label: 'Readability, 1 to 5',
    value: (graded) =>
      format(
        average(graded, (g) => g.grade.readability),
        (v) => v.toFixed(2)
      ),
  },
  {
    label: 'Statements credited to the right person',
    value: (graded) =>
      format(
        average(graded, (g) => g.grade.attributionAccuracy),
        percent
      ),
  },
  {
    label: 'Core points covered',
    value: (graded) =>
      format(
        average(graded, (g) => g.grade.coreCoverage),
        percent
      ),
  },
  {
    label: 'All points covered',
    value: (graded) =>
      format(
        average(graded, (g) => g.grade.allCoverage),
        percent
      ),
  },
  {
    label: 'Major errors per article',
    value: (graded) =>
      format(
        average(graded, (g) => g.grade.majorErrors.length),
        (v) => v.toFixed(2)
      ),
  },
  ...(Object.keys(DEFECT_TYPES) as DefectType[]).map((type) => ({
    label: `Defects per article: ${type}`,
    value: (graded: readonly GradedArticle[]) =>
      format(average(graded, countDefects(type)), (v) => v.toFixed(1)),
  })),
];

function renderGroup(report: ArticleReport, title: string, cases: readonly ArticleCase[]): string {
  const ids = new Set(cases.map((c) => c.id));
  const cells = new Set(report.graded.map((g) => `${g.caseId} ${targetLabel(g.target)}`));
  const runs = report.sides.map((side) =>
    side.runs.filter(
      (r) =>
        ids.has(r.caseId) && (cells.size === 0 || cells.has(`${r.caseId} ${targetLabel(r.target)}`))
    )
  );
  if (runs.every((r) => r.length === 0)) {
    return '';
  }
  const graded = report.sides.map((side) =>
    report.graded.filter((g) => g.side === side.label && ids.has(g.caseId))
  );
  const rows = [
    ...(report.graded.length === 0
      ? []
      : GRADE_ROWS.map(({ label, value }) => [label, ...graded.map(value)])),
    ...CHECK_ROWS.map(({ label, value }) => [label, ...runs.map(value)]),
  ];
  return `### ${title}\n\n${table(['Metric', ...report.sides.map((s) => s.label)], rows)}`;
}

function renderCases(report: ArticleReport): string {
  if (report.graded.length === 0) {
    return '';
  }
  const rows = report.cases.flatMap((testCase) =>
    testCase.targets.flatMap((target) => {
      const cell = report.graded.filter((g) => g.caseId === testCase.id && g.target === target);
      return cell.length === 0
        ? []
        : [
            [
              testCase.id,
              targetLabel(target),
              ...report.sides.map((side) => {
                const mine = cell.filter((g) => g.side === side.label);
                return `${format(
                  average(mine, (g) => g.grade.readability),
                  (v) => v.toFixed(1)
                )}, ${format(
                  average(mine, (g) => g.grade.coreCoverage),
                  percent
                )}`;
              }),
            ],
          ];
    })
  );
  const header = ['Case', 'Language', ...report.sides.map((s) => s.label)];
  return `### Readability and core points by case\n\n${table(header, rows)}`;
}

/** Markdown report, for the terminal and the saved file. */
export function renderArticleReport(report: ArticleReport): string {
  const details = (title: string, items: (grade: ArticleGrade) => string[]) =>
    renderDetails(
      title,
      report.graded.flatMap((g) =>
        items(g.grade).map(
          (item) => `**${g.side}** \`${g.caseId}\` ${targetLabel(g.target)}: ${inline(item)}`
        )
      )
    );
  const sections = [
    '# Article benchmark',
    report.sides
      .map(
        (s) =>
          `- **${s.label}**: prompt \`${s.promptVersion}\` on \`${s.model}\`, ${s.runs.length} articles${s.failures.length === 0 ? '' : `, ⚠️ ${s.failures.length} failed`}`
      )
      .join('\n'),
    report.judgeModel == null
      ? 'Automatic checks only. Nothing was graded.'
      : `${report.graded.length} articles graded blind by \`${report.judgeModel}\`.`,
    renderGroup(report, 'All videos', report.cases),
    renderGroup(report, 'Several speakers', report.cases.filter(isConversation)),
    renderGroup(
      report,
      'One speaker',
      report.cases.filter((c) => !isConversation(c))
    ),
    renderCases(report),
    details('Statements credited to nobody or the wrong person', (g) => g.misattributed),
    details('Core points missed', (g) => g.missedCorePoints),
    details('Major errors', (g) => g.majorErrors.map((e) => `${e.claim} (${e.why})`)),
    details('Defects', (g) => g.defects.map((d) => `${d.type}: ${d.where} (${d.why})`)),
    renderDetails(
      'Failed generations',
      report.sides.flatMap((s) => s.failures.map((f) => `**${s.label}** ${inline(f)}`))
    ),
    renderDetails('Failed grades', (report.gradingFailures ?? []).map(inline)),
  ];
  return `${sections.filter((section) => section !== '').join('\n\n')}\n`;
}
