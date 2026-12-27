/**
 * Grade a summary benchmark run with Claude in the session instead of
 * the API judge. Used by the `benchmark-summary` skill
 * (`.claude/skills/benchmark-summary/SKILL.md`), which does the grading
 * between the two commands. Makes no model calls.
 *
 * Usage, from the repository root:
 *   yarn benchmark:summary:grade prepare <summaries.json>
 *   yarn benchmark:summary:grade report <dir> --judge <model>
 *
 * `prepare` takes the summaries file `yarn benchmark:summary` saved and
 * writes one blind grading sheet per case. `report` reads the grades
 * back and prints the usual report, exiting with 1 on a regression.
 */
import { program } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

import {
  type BlindSummary,
  blindCase,
  parseBlindGrades,
  pickSamples,
  regradeBaseline,
  renderGradingSheet,
} from '@/lib/benchmark/summary/blind';
import { hashCases } from '@/lib/benchmark/summary/cases';
import {
  type BenchmarkRunFile,
  loadBaseline,
  loadBaselineSummaries,
  loadCases,
} from '@/lib/benchmark/summary/files';
import type { Grade } from '@/lib/benchmark/summary/grade';
import { type BenchmarkRun, aggregateByLanguage } from '@/lib/benchmark/summary/metrics';
import {
  type BenchmarkReport,
  renderReport,
  reportRegressions,
} from '@/lib/benchmark/summary/report';

const OUTPUT_DIR = path.join(__dirname, 'output');

/** Which summary is which. The judge must not open it. */
interface AnswerSheet {
  runFile: string;
  summaries: BlindSummary[];
}

const sheetPath = (dir: string, caseId: string) => path.join(dir, 'sheets', `${caseId}.md`);
const gradesPath = (dir: string, caseId: string) => path.join(dir, 'grades', `${caseId}.json`);
const answerPath = (dir: string) => path.join(dir, 'do-not-open-until-graded.json');

function readRunFile(file: string): BenchmarkRunFile {
  const runFile = JSON.parse(readFileSync(file, 'utf8')) as BenchmarkRunFile;
  if (runFile.casesHash !== hashCases(loadCases(runFile.caseIds))) {
    throw new Error('The cases changed since this run. Run the benchmark again.');
  }
  return runFile;
}

function loadBaselineSamples() {
  const baseline = loadBaseline();
  const samples = loadBaselineSummaries();
  const casesHash = hashCases(loadCases());
  if (baseline?.casesHash !== casesHash || samples?.casesHash !== casesHash) {
    throw new Error('The baseline does not match the cases. Update it first; see the README.');
  }
  return { baseline, samples };
}

function prepare(runFilePath: string): void {
  const runFile = readRunFile(runFilePath);
  const { samples } = loadBaselineSamples();
  const current = pickSamples(runFile.runs);
  const dir = path.join(OUTPUT_DIR, `benchmark-grading-${Date.now()}`);
  mkdirSync(path.join(dir, 'sheets'), { recursive: true });
  mkdirSync(path.join(dir, 'grades'));

  const summaries = loadCases(runFile.caseIds).flatMap((testCase) => {
    const blinded = blindCase(testCase.id, samples.summaries, current);
    if (blinded.length > 0) {
      writeFileSync(
        sheetPath(dir, testCase.id),
        renderGradingSheet(testCase, blinded, gradesPath(dir, testCase.id))
      );
      console.log(sheetPath(dir, testCase.id));
    }
    return blinded;
  });
  const answers: AnswerSheet = { runFile: path.resolve(runFilePath), summaries };
  writeFileSync(answerPath(dir), `${JSON.stringify(answers, null, 2)}\n`);
  console.log(`\nGrade every sheet, then report on:\n${dir}`);
}

function report(dir: string, judge: string): void {
  const answers = JSON.parse(readFileSync(answerPath(dir), 'utf8')) as AnswerSheet;
  const runFile = readRunFile(answers.runFile);
  const { baseline } = loadBaselineSamples();
  const cases = loadCases(runFile.caseIds);

  const problems: string[] = [];
  const graded: (BlindSummary & { grade: Grade })[] = [];
  for (const testCase of cases) {
    const summaries = answers.summaries.filter((s) => s.caseId === testCase.id);
    const file = gradesPath(dir, testCase.id);
    if (summaries.length === 0) {
      continue;
    }
    if (!existsSync(file)) {
      problems.push(`${testCase.id}: not graded`);
      continue;
    }
    try {
      const grades = parseBlindGrades(
        testCase,
        summaries.map((s) => s.label),
        readFileSync(file, 'utf8')
      );
      graded.push(...summaries.map((s) => ({ ...s, grade: grades.get(s.label)! })));
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (problems.length > 0) {
    throw new Error(`Fix these grades first:\n${problems.join('\n')}`);
  }

  const gradeOf = (r: BenchmarkRun) =>
    graded.find(
      (s) =>
        s.side === 'current' &&
        s.caseId === r.caseId &&
        s.language === r.language &&
        s.run === r.run
    )?.grade ?? null;
  const runs = runFile.runs.map((r) => ({ ...r, grade: gradeOf(r) }));
  // Only the grades of these are used, so the other fields are blank.
  const baselineRuns = graded
    .filter((s) => s.side === 'baseline')
    .map((s) => ({ ...s, short: '', latencyMs: 0, costUsd: null }));

  const result: BenchmarkReport = {
    promptVersion: runFile.promptVersion,
    model: runFile.model,
    judgeModel: judge,
    cases,
    runs,
    metrics: aggregateByLanguage(runs),
    failures: runFile.failures,
    totalCostUsd: runFile.totalCostUsd,
    baseline: {
      ...baseline,
      judgeModel: judge,
      metrics: regradeBaseline(baseline.metrics, aggregateByLanguage(baselineRuns)),
    },
    baselineMismatch:
      cases.length === loadCases().length ? null : 'this run used only some of the cases',
  };
  const markdown = renderReport(result);
  const file = path.join(dir, 'report.md');
  writeFileSync(file, markdown);
  console.log(`${markdown}\nReport: ${file}`);
  if (reportRegressions(result).length > 0) {
    process.exitCode = 1;
  }
}

program
  .command('prepare')
  .argument('<summaries>', 'summaries JSON saved by yarn benchmark:summary')
  .action(prepare);
program
  .command('report')
  .argument('<dir>', 'directory printed by prepare')
  .requiredOption('--judge <model>', 'model that did the grading, for the report')
  .action((dir: string, options: { judge: string }) => report(dir, options.judge));

try {
  program.parse();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
