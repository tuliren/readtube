import {
  type ArticleSide,
  blindArticles,
  parseArticleGrades,
  renderArticleSheet,
} from '@/lib/benchmark/article/blind';
import { type ArticleCase, hashArticleCases, isConversation } from '@/lib/benchmark/article/cases';
import { checkArticle, countUnattributedFirstPerson } from '@/lib/benchmark/article/checks';
import {
  type ArticleRun,
  type ArticleRunFile,
  loadArticleCases,
  loadBaselineArticles,
} from '@/lib/benchmark/article/files';
import {
  type RawArticleGrade,
  buildArticleJudgePrompt,
  scoreArticleGrade,
} from '@/lib/benchmark/article/grade';
import { renderArticleReport } from '@/lib/benchmark/article/report';
import { toCaptionSegments } from '@/lib/benchmark/article/segments';
import { ARTICLE_PROMPT_VERSION } from '@/lib/workflows/article/promptVersion';
import { selectStrategy } from '@/lib/workflows/article/strategies/select';

const testCase: ArticleCase = {
  id: 'case-a',
  kind: 'interview',
  language: 'en',
  durationMinutes: 30,
  targets: [null, 'zh-Hans'],
  title: 'Title',
  channel: 'Channel',
  speakers: ['Ada (host)', 'Bo (guest)'],
  attributions: [
    { statement: 'Sold a boat.', speaker: 'Bo' },
    { statement: 'Hates boats.', speaker: 'Ada' },
    { statement: 'Likes tea.', speaker: 'Ada' },
  ],
  points: [
    { point: 'First core', core: true },
    { point: 'Second core', core: true },
    { point: 'Extra', core: false },
  ],
  transcript: 'one two three four five six seven eight nine ten',
};

const rawGrade: RawArticleGrade = {
  points: [
    { n: 1, covered: 'yes' },
    { n: 2, covered: 'partly' },
    { n: 3, covered: 'no' },
  ],
  claims: 10,
  errors: [{ claim: 'Wrong', why: 'Not said', severity: 'major' }],
  attributions: [
    { n: 1, verdict: 'right' },
    { n: 2, verdict: 'unclear' },
    { n: 3, verdict: 'absent' },
  ],
  defects: [{ type: 'seam', where: 'And so', why: 'Starts mid-thought' }],
  readability: 4,
};

function buildRun(overrides: Partial<ArticleRun> = {}): ArticleRun {
  return {
    caseId: 'case-a',
    target: null,
    run: 0,
    strategy: 'single-pass',
    article: 'Text',
    checks: { unattributedFirstPerson: 0.5, lengthRatio: 0.8, words: 8, sections: 2 },
    latencyMs: 2000,
    costUsd: 0.01,
    ...overrides,
  };
}

describe('committed files', () => {
  const cases = loadArticleCases();

  it('cover one speaker, several speakers, and both generation strategies', () => {
    expect(new Set(cases.map(isConversation))).toEqual(new Set([true, false]));
    const strategies = cases.map(
      (c) =>
        selectStrategy({
          segments: toCaptionSegments(c.transcript, c.durationMinutes),
          durationSeconds: c.durationMinutes * 60,
        } as Parameters<typeof selectStrategy>[0]).name
    );
    expect(new Set(strategies)).toEqual(new Set(['single-pass', 'map-reduce']));
  });

  it.each(cases.filter(isConversation).map((c) => [c.id, c] as const))(
    '%s has statements to attribute to different people',
    (_id, conversation) => {
      const people = new Set(conversation.attributions.map((a) => a.speaker));
      expect(people.size).toBeGreaterThan(1);
    }
  );

  it('have a baseline from the current prompt and cases', () => {
    const baseline = loadBaselineArticles();
    expect(baseline?.casesHash).toBe(hashArticleCases(cases));
    expect(baseline?.promptVersion).toBe(ARTICLE_PROMPT_VERSION);
  });
});

describe('toCaptionSegments', () => {
  it('cuts lines into short captions that span the video', () => {
    const segments = toCaptionSegments(testCase.transcript, 1);
    expect(segments.map((s) => s.text)).toEqual([
      'one two three four five six seven eight',
      'nine ten',
    ]);
    expect(segments[0].startMs).toBe(0);
    expect(segments[1].endMs).toBe(60_000);
  });

  it('cuts Chinese by characters without losing any', () => {
    const text = '一二三四五六七八九十'.repeat(4);
    const segments = toCaptionSegments(text, 1);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.map((s) => s.text).join('')).toBe(text);
  });
});

describe('countUnattributedFirstPerson', () => {
  it.each([
    ['a bare first person', 'I sold my boat.', 1],
    ['a bare Chinese first person', '我把船卖了。', 1],
    ['a quote', 'Bo said, “I sold my boat.”', 0],
    ['a Chinese quote', '老柯说：“我把船卖了。”', 0],
    ['a blockquote', '> I sold my boat.', 0],
    ['a labelled turn', '**Bo:** I sold my boat.', 0],
    ['a labelled turn with the colon outside', '**Bo**: I sold my boat.', 0],
    ['a turn over two paragraphs', '**Bo:** I sold it.\n\nThen I cried.', 0],
    ['a new section without a new label', '**Bo:** I sold it.\n\n## Later\n\nThen I cried.', 1],
    ['the third person', 'Bo sold the boat.', 0],
  ])('counts %s', (_name, article, expected) => {
    expect(countUnattributedFirstPerson(article).unattributed).toBe(expected);
  });
});

describe('checkArticle', () => {
  it('compares length only in the transcript’s language', () => {
    const article = '## One\n\nBo sold it.\n\n## Two\n\nBo cried.';
    expect(checkArticle(testCase, null, article)).toMatchObject({ sections: 2, lengthRatio: 0.7 });
    expect(checkArticle(testCase, 'zh-Hans', article).lengthRatio).toBeNull();
  });
});

describe('scoreArticleGrade', () => {
  it('leaves absent statements out of the attribution score', () => {
    expect(scoreArticleGrade(testCase, rawGrade)).toMatchObject({
      coreCoverage: 0.75,
      attributionAccuracy: 0.5,
      misattributed: ['Hates boats. (unclear, was Ada)'],
      readability: 4,
    });
  });

  it('has no attribution score when nothing was there to attribute', () => {
    const attributions = rawGrade.attributions.map((a) => ({ ...a, verdict: 'absent' as const }));
    expect(
      scoreArticleGrade(testCase, { ...rawGrade, attributions }).attributionAccuracy
    ).toBeNull();
  });
});

describe('blind grading', () => {
  const sides: ArticleSide[] = [
    { label: 'old', runs: [buildRun({ article: 'Old' }), buildRun({ run: 1 })] },
    { label: 'new', runs: [buildRun({ article: 'New' }), buildRun({ target: 'zh-Hans' })] },
  ];

  it('mixes the sides and drops languages that one side lacks', () => {
    const blinded = blindArticles('case-a', sides, 1, () => 0);
    expect(blinded.map((a) => a.label)).toEqual(['A1', 'A2']);
    expect(blinded.map((a) => a.article).sort()).toEqual(['New', 'Old']);
  });

  it('writes a sheet that does not name the sides', () => {
    const sheet = renderArticleSheet(testCase, blindArticles('case-a', sides, 1), 'grades.json');
    expect(sheet).toContain('## Article A2');
    expect(sheet).toContain('Hates boats. Correct person: Ada.');
    expect(sheet).not.toMatch(/\bold\b|\bnew\b/);
  });

  it.each([
    ['an article', {}],
    ['a point', { A1: { ...rawGrade, points: rawGrade.points.slice(1) } }],
    ['an attribution', { A1: { ...rawGrade, attributions: rawGrade.attributions.slice(1) } }],
  ])('rejects grades that miss %s', (_name, grades) => {
    expect(() => parseArticleGrades(testCase, ['A1'], JSON.stringify(grades))).toThrow('case-a A1');
  });
});

describe('buildArticleJudgePrompt', () => {
  it('gives the judge the video, the answer key, and the article', () => {
    const prompt = buildArticleJudgePrompt(testCase, 'zh-Hans', 'The article.');
    expect(prompt).toContain(testCase.transcript);
    expect(prompt).toContain('Hates boats. Correct person: Ada.');
    expect(prompt).toContain('(language: zh-Hans)\n\n<article>\nThe article.');
  });
});

describe('renderArticleReport', () => {
  const side = (label: string): ArticleRunFile => ({
    label,
    promptVersion: 'v1',
    model: 'a/b',
    casesHash: 'x',
    caseIds: ['case-a'],
    failures: [],
    runs: [buildRun()],
  });

  it('compares the sides and lists what went wrong', () => {
    const report = renderArticleReport({
      sides: [side('old'), side('new')],
      cases: [testCase],
      graded: [
        {
          side: 'old',
          caseId: 'case-a',
          target: null,
          grade: scoreArticleGrade(testCase, rawGrade),
        },
        {
          side: 'new',
          caseId: 'case-a',
          target: null,
          grade: scoreArticleGrade(testCase, { ...rawGrade, readability: 5, defects: [] }),
        },
      ],
      judgeModel: 'judge',
    });
    expect(report).toContain('| Readability, 1 to 5 | 4.00 | 5.00 |');
    expect(report).toContain('| Defects per article: seam | 1.0 | 0.0 |');
    expect(report).toContain('**old** `case-a` original: seam: And so (Starts mid-thought)');
    expect(report).not.toContain('One speaker');
  });

  it('shows only the automatic checks before grading', () => {
    const report = renderArticleReport({
      sides: [side('old')],
      cases: [testCase],
      graded: [],
      judgeModel: null,
    });
    expect(report).toContain('Nothing was graded');
    expect(report).not.toContain('Readability');
  });
});
