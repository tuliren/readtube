import { readFileSync, readdirSync } from 'fs';
import path from 'path';

import { type BenchmarkCase, hashCases, parseBenchmarkCase } from '@/lib/benchmark/summary/cases';
import { type Baseline, baselineMismatch, findRegressions } from '@/lib/benchmark/summary/compare';
import { type Grade, JUDGE_MODEL, scoreGrade } from '@/lib/benchmark/summary/grade';
import {
  type BenchmarkRun,
  type LanguageMetrics,
  aggregateByLanguage,
  isThin,
} from '@/lib/benchmark/summary/metrics';
import { type BenchmarkReport, inline, renderReport } from '@/lib/benchmark/summary/report';

const BENCHMARK_DIR = path.join(__dirname, '../../../../../benchmark/summary');
const CASES_DIR = path.join(BENCHMARK_DIR, 'cases');

const testCase: BenchmarkCase = {
  id: 'case-a',
  kind: 'tips',
  language: 'en',
  title: 'Title',
  channel: 'Channel',
  points: [
    { point: 'First core', core: true },
    { point: 'Second core', core: true },
    { point: 'Extra', core: false },
  ],
  transcript: 'Transcript',
};

const grade: Grade = {
  coreCoverage: 0.75,
  allCoverage: 0.5,
  claims: 10,
  majorErrors: [],
  minorErrorCount: 0,
  missedCorePoints: [],
};

function buildRun(overrides: Partial<BenchmarkRun> = {}): BenchmarkRun {
  return {
    caseId: 'case-a',
    language: 'en',
    run: 0,
    short: 'x'.repeat(100),
    full: 'x'.repeat(400),
    latencyMs: 1000,
    costUsd: 0.002,
    grade: null,
    ...overrides,
  };
}

const metrics: LanguageMetrics = {
  runs: 100,
  thinRuns: 4,
  thinRate: 0.04,
  gradedRuns: 20,
  coreCoverage: 0.8,
  allCoverage: 0.6,
  majorErrorsPerSummary: 0.3,
  medianFullChars: 800,
  medianLatencyMs: 9000,
  meanCostUsd: 0.002,
};

describe('committed cases', () => {
  const files = readdirSync(CASES_DIR);
  const cases = files.map((file) =>
    parseBenchmarkCase(readFileSync(path.join(CASES_DIR, file), 'utf8'))
  );

  it('are valid and named after their id', () => {
    expect(files).toEqual(cases.map((c) => `${c.id}.json`));
  });

  it('match the committed baseline', () => {
    const baseline = JSON.parse(
      readFileSync(path.join(BENCHMARK_DIR, 'baseline.json'), 'utf8')
    ) as Baseline;
    expect(
      baselineMismatch(baseline, { judgeModel: JUDGE_MODEL, casesHash: hashCases(cases) })
    ).toBeNull();
  });
});

describe('hashCases', () => {
  const other = { ...testCase, id: 'case-b' };

  it('ignores order', () => {
    expect(hashCases([testCase, other])).toBe(hashCases([other, testCase]));
  });

  it('changes with the answer key', () => {
    const edited = { ...testCase, points: [{ point: 'Reworded', core: true }] };
    expect(hashCases([edited])).not.toBe(hashCases([testCase]));
  });
});

describe('scoreGrade', () => {
  it('gives half credit for partly covered points and none for skipped ones', () => {
    const result = scoreGrade(testCase.points, {
      points: [
        { n: 1, covered: 'partly' },
        { n: 3, covered: 'yes' },
      ],
      claims: 5,
      errors: [
        { claim: 'a', why: 'b', severity: 'major' },
        { claim: 'c', why: 'd', severity: 'minor' },
      ],
    });
    expect(result).toEqual({
      coreCoverage: 0.25,
      allCoverage: 0.5,
      claims: 5,
      majorErrors: [{ claim: 'a', why: 'b' }],
      minorErrorCount: 1,
      missedCorePoints: ['Second core'],
    });
  });
});

describe('isThin', () => {
  it.each([
    [199, true],
    [200, false],
    [400, false],
  ])('full of %i chars against a short of 100 is %s', (length, expected) => {
    expect(isThin({ short: 'x'.repeat(100), full: 'x'.repeat(length) })).toBe(expected);
  });
});

describe('aggregateByLanguage', () => {
  it('separates languages and averages only graded runs', () => {
    const result = aggregateByLanguage([
      buildRun({ grade }),
      buildRun({ run: 1, full: 'x'.repeat(100), latencyMs: 3000, costUsd: null }),
      buildRun({ language: 'zh-Hans' }),
    ]);
    expect(Object.keys(result)).toEqual(['en', 'zh-Hans']);
    expect(result.en).toEqual({
      runs: 2,
      thinRuns: 1,
      thinRate: 0.5,
      gradedRuns: 1,
      coreCoverage: 0.75,
      allCoverage: 0.5,
      majorErrorsPerSummary: 0,
      medianFullChars: 250,
      medianLatencyMs: 2000,
      meanCostUsd: 0.002,
    });
    expect(result['zh-Hans'].coreCoverage).toBeNull();
  });
});

describe('findRegressions', () => {
  it.each<[string, Partial<LanguageMetrics>, string[]]>([
    ['identical results', {}, []],
    ['improvements', { thinRate: 0, coreCoverage: 0.95, majorErrorsPerSummary: 0 }, []],
    ['a change of exactly the tolerance', { thinRate: 0.09, coreCoverage: 0.75 }, []],
    ['more thin summaries', { thinRate: 0.12 }, ['thinRate']],
    ['lower coverage', { coreCoverage: 0.7 }, ['coreCoverage']],
    ['more major errors', { majorErrorsPerSummary: 1 }, ['majorErrorsPerSummary']],
    ['ungraded runs', { coreCoverage: null, majorErrorsPerSummary: null }, []],
  ])('%s', (_, change, expected) => {
    const result = findRegressions({ en: metrics }, { en: { ...metrics, ...change } });
    expect(result.map((r) => r.metric)).toEqual(expected);
  });

  it('skips languages the baseline lacks', () => {
    expect(findRegressions({ en: metrics }, { ja: { ...metrics, thinRate: 1 } })).toEqual([]);
  });
});

describe('baselineMismatch', () => {
  const baseline: Baseline = {
    promptVersion: 'v1',
    model: 'provider/model',
    judgeModel: 'judge',
    casesHash: 'hash',
    generatedAt: '2026-01-01T00:00:00Z',
    metrics: {},
  };

  it.each([
    ['no baseline', null, 'judge', 'hash', 'there is no baseline yet'],
    ['another judge', baseline, 'other', 'hash', 'graded by judge'],
    ['other cases', baseline, 'judge', 'other', 'different set of cases'],
  ])('explains %s', (_, stored, judgeModel, casesHash, expected) => {
    expect(baselineMismatch(stored, { judgeModel, casesHash })).toContain(expected);
  });

  it('accepts a different prompt and model', () => {
    expect(baselineMismatch(baseline, { judgeModel: 'judge', casesHash: 'hash' })).toBeNull();
  });
});

describe('renderReport', () => {
  const report: BenchmarkReport = {
    promptVersion: 'v2',
    model: 'provider/model',
    judgeModel: 'judge',
    cases: [testCase],
    runs: [
      buildRun({
        grade: {
          ...grade,
          missedCorePoints: ['Second core'],
          majorErrors: [{ claim: 'a|b', why: 'c' }],
        },
      }),
    ],
    metrics: { en: metrics },
    failures: [],
    totalCostUsd: 1.234,
    baseline: {
      promptVersion: 'v1',
      model: 'provider/model',
      judgeModel: 'judge',
      casesHash: 'hash',
      generatedAt: '2026-01-01T00:00:00Z',
      metrics: { en: metrics },
    },
    baselineMismatch: null,
  };

  it('shows the baseline next to this run', () => {
    const markdown = renderReport(report);
    expect(markdown).toContain('No significant regression');
    expect(markdown).toContain('| Metric | Baseline | This run |');
    expect(markdown).toContain('| Thin summaries | 4.0% (4 of 100) | 4.0% (4 of 100) |');
    expect(markdown).toContain('| case-a | tips | 0 of 1 | 75.0% |');
    expect(markdown).toContain('- `case-a` en: Second core');
  });

  it('lists each regression with its allowed change', () => {
    const markdown = renderReport({ ...report, metrics: { en: { ...metrics, thinRate: 0.2 } } });
    expect(markdown).toContain('Significant regression');
    expect(markdown).toContain('- Thin summaries (en): 4.0% → 20.0%, allowed change 5.0%');
  });

  it('leaves the baseline out when it cannot be compared', () => {
    const markdown = renderReport({ ...report, baselineMismatch: 'the cases changed' });
    expect(markdown).toContain('Not compared with a baseline:** the cases changed.');
    expect(markdown).toContain('| Metric | This run |');
  });
});

describe('inline', () => {
  it.each([
    ['a\n\nb', 'a b'],
    ['a | b', 'a \\| b'],
    ['</details>', '&lt;/details>'],
  ])('escapes %j', (input, expected) => {
    expect(inline(input)).toBe(expected);
  });
});
