import { Output, generateText } from 'ai';
import { z } from 'zod';

import { extractGatewayCost } from '@/lib/ai/generateSummary';
import type { AnswerKeyPoint, BenchmarkCase } from '@/lib/benchmark/summary/cases';

/** Deliberately a different vendor from `DEFAULT_AI_MODEL`, so a model
 *  never grades its own writing. Changing it invalidates the baseline. */
export const JUDGE_MODEL = 'anthropic/claude-sonnet-5.6';

export const gradeSchema = z.object({
  points: z.array(
    z.object({
      n: z.number().describe('Number of the point in the answer key.'),
      covered: z
        .enum(['yes', 'partly', 'no'])
        .describe(
          'yes: a reader of the summary would know it. partly: touched on, but the substance is missing. no: absent.'
        ),
    })
  ),
  claims: z.number().describe('Number of distinct factual claims in the summary.'),
  errors: z
    .array(
      z.object({
        claim: z.string(),
        why: z.string(),
        severity: z
          .enum(['major', 'minor'])
          .describe(
            'major: a reader would come away with a wrong belief about what the video says. minor: small imprecision.'
          ),
      })
    )
    .describe('Claims the transcript contradicts or does not support.'),
});

export type RawGrade = z.infer<typeof gradeSchema>;

export interface Grade {
  /** 0..1, a partly covered point counts half. */
  coreCoverage: number;
  allCoverage: number;
  claims: number;
  majorErrors: { claim: string; why: string }[];
  minorErrorCount: number;
  /** Core points the summary leaves out entirely. */
  missedCorePoints: string[];
}

const COVERAGE_CREDIT = { yes: 1, partly: 0.5, no: 0 } as const;

/** Turn the judge's per-point verdicts into scores. A point the judge
 *  skipped counts as not covered. */
export function scoreGrade(points: readonly AnswerKeyPoint[], raw: RawGrade): Grade {
  const verdicts = new Map(raw.points.map((p) => [p.n, p.covered]));
  const graded = points.map((p, i) => ({ ...p, covered: verdicts.get(i + 1) ?? 'no' }));
  const coverage = (subset: typeof graded) =>
    subset.length === 0
      ? 0
      : subset.reduce((sum, p) => sum + COVERAGE_CREDIT[p.covered], 0) / subset.length;
  const core = graded.filter((p) => p.core);
  return {
    coreCoverage: coverage(core),
    allCoverage: coverage(graded),
    claims: raw.claims,
    majorErrors: raw.errors
      .filter((e) => e.severity === 'major')
      .map(({ claim, why }) => ({ claim, why })),
    minorErrorCount: raw.errors.filter((e) => e.severity === 'minor').length,
    missedCorePoints: core.filter((p) => p.covered === 'no').map((p) => p.point),
  };
}

/** Shared by the API judge and the skill's grading sheets. */
export const GRADING_TASK = `Grade a summary of a video against the video's transcript. The summary may be in another language than the transcript; judge meaning only. Ignore length, layout, and style.

1. For each numbered point in the answer key, say whether the summary conveys it. Return one result per point.
2. Count the factual claims in the summary, and list those the transcript contradicts or does not support. Reasonable paraphrase is fine.`;

export function buildJudgePrompt(testCase: BenchmarkCase, summary: string): string {
  return `${GRADING_TASK}

Answer key:
${testCase.points.map((p, i) => `${i + 1}. ${p.point}`).join('\n')}

Transcript:
${testCase.transcript}

Summary to grade:
${summary}`;
}

export async function gradeSummary(
  testCase: BenchmarkCase,
  summary: string,
  timeoutMs: number
): Promise<{ grade: Grade; costUsd: number | null }> {
  const result = await generateText({
    model: JUDGE_MODEL,
    output: Output.object({ schema: gradeSchema }),
    prompt: buildJudgePrompt(testCase, summary),
    abortSignal: AbortSignal.timeout(timeoutMs),
  });
  return {
    grade: scoreGrade(testCase.points, result.output),
    costUsd: extractGatewayCost(result.providerMetadata),
  };
}
