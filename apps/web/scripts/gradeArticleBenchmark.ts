/**
 * Blind grading of article benchmark runs with Claude in the session.
 * Used by the `benchmark-article` skill, which does the grading between
 * the two commands. Makes no model calls.
 *
 * Usage, from the repository root:
 *   yarn benchmark:article:grade prepare <articles.json>...
 *   yarn benchmark:article:grade report <dir> --judge <model>
 *
 * `prepare` takes files saved by `yarn benchmark:article` and writes one
 * grading sheet per case, with every version's articles mixed. With one
 * file, it is compared with the committed baseline.
 */
import { program } from 'commander';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import path from 'path';

import {
  type BlindArticle,
  blindArticles,
  parseArticleGrades,
  renderArticleSheet,
} from '@/lib/benchmark/article/blind';
import { hashArticleCases } from '@/lib/benchmark/article/cases';
import {
  type ArticleRunFile,
  loadArticleCases,
  loadBaselineArticles,
  readArticleRunFile,
} from '@/lib/benchmark/article/files';
import { type GradedArticle, renderArticleReport } from '@/lib/benchmark/article/report';

import { parseCount } from './lib/benchmarkRunner';

const OUTPUT_DIR = path.join(__dirname, 'output');

/** Which article is whose. The judge must not open it. */
interface AnswerSheet {
  sides: ArticleRunFile[];
  articles: Omit<BlindArticle, 'article'>[];
}

const sheetPath = (dir: string, caseId: string) => path.join(dir, 'sheets', `${caseId}.md`);
const gradesPath = (dir: string, caseId: string) => path.join(dir, 'grades', `${caseId}.json`);
const answerPath = (dir: string) => path.join(dir, 'do-not-open-until-graded.json');

/** Cases every side wrote about, checked to be the committed ones. */
function sharedCases(sides: readonly ArticleRunFile[]) {
  for (const side of sides) {
    if (side.casesHash !== hashArticleCases(loadArticleCases(side.caseIds))) {
      throw new Error(`The cases changed since "${side.label}" was generated. Generate it again.`);
    }
  }
  return loadArticleCases(sides[0].caseIds).filter((c) =>
    sides.every((side) => side.caseIds.includes(c.id))
  );
}

function prepare(files: string[], options: { samples: number }): void {
  const sides = files.map(readArticleRunFile);
  if (sides.length === 1) {
    const baseline = loadBaselineArticles();
    if (baseline == null) {
      throw new Error('There is no baseline yet. Give at least two files.');
    }
    sides.unshift({ ...baseline, label: 'baseline' });
  }
  if (new Set(sides.map((s) => s.label)).size < sides.length) {
    throw new Error('Two files have the same label. Generate one with another --label.');
  }
  const dir = path.join(OUTPUT_DIR, `benchmark-article-grading-${Date.now()}`);
  mkdirSync(path.join(dir, 'sheets'), { recursive: true });
  mkdirSync(path.join(dir, 'grades'));

  const articles = sharedCases(sides).flatMap((testCase) => {
    const blinded = blindArticles(testCase.id, sides, options.samples);
    if (blinded.length > 0) {
      writeFileSync(
        sheetPath(dir, testCase.id),
        renderArticleSheet(testCase, blinded, gradesPath(dir, testCase.id))
      );
      console.log(sheetPath(dir, testCase.id));
    }
    return blinded.map(({ article: _article, ...rest }) => rest);
  });
  const answers: AnswerSheet = { sides, articles };
  writeFileSync(answerPath(dir), `${JSON.stringify(answers, null, 2)}\n`);
  console.log(`\nGrade every sheet, then report on:\n${dir}`);
}

function report(dir: string, judge: string): void {
  const { sides, articles } = JSON.parse(readFileSync(answerPath(dir), 'utf8')) as AnswerSheet;
  const cases = sharedCases(sides);
  const problems: string[] = [];
  const graded: GradedArticle[] = [];
  for (const testCase of cases) {
    const mine = articles.filter((a) => a.caseId === testCase.id);
    if (mine.length === 0) {
      continue;
    }
    const file = gradesPath(dir, testCase.id);
    if (!existsSync(file)) {
      problems.push(`${testCase.id}: not graded`);
      continue;
    }
    try {
      const labels = mine.map((a) => a.label);
      const grades = parseArticleGrades(testCase, labels, readFileSync(file, 'utf8'));
      graded.push(...mine.map((a) => ({ ...a, grade: grades.get(a.label)! })));
    } catch (err) {
      problems.push(err instanceof Error ? err.message : String(err));
    }
  }
  if (problems.length > 0) {
    throw new Error(`Fix these grades first:\n${problems.join('\n')}`);
  }
  const markdown = renderArticleReport({ sides, cases, graded, judgeModel: judge });
  const file = path.join(dir, 'report.md');
  writeFileSync(file, markdown);
  console.log(`${markdown}\nReport: ${file}`);
}

program
  .command('prepare')
  .argument('<articles...>', 'JSON files saved by yarn benchmark:article')
  .option('--samples <n>', 'articles to grade per case, language, and version', parseCount(1), 1)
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
