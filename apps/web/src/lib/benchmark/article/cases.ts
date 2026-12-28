import { createHash } from 'crypto';
import { z } from 'zod';

import type { BenchmarkCase } from '@/lib/benchmark/summary/cases';
import { answerKeyPointSchema } from '@/lib/benchmark/summary/cases';

const sharedFields = {
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Decides the generation strategy, like a real video's duration. */
  durationMinutes: z.number().positive(),
  /** Article languages to generate. null = the transcript's own. */
  targets: z.array(z.string().min(2).nullable()).min(1),
  /** Everyone who speaks, as the judge should know them. */
  speakers: z.array(z.string().min(1)).min(1),
  /** Who said or did what. Only for videos with several speakers. */
  attributions: z.array(z.object({ statement: z.string().min(1), speaker: z.string().min(1) })),
};

/** Reuses the transcript and answer key of a summary benchmark case. */
const reusedCaseSchema = z.object({ ...sharedFields, summaryCase: z.string().min(1) }).strict();

const ownCaseSchema = z
  .object({
    ...sharedFields,
    kind: z.string().min(1),
    /** Transcript language. */
    language: z.string().min(2),
    title: z.string().min(1),
    channel: z.string().min(1),
    points: z.array(answerKeyPointSchema).refine((points) => points.some((p) => p.core), {
      message: 'at least one core point is required',
    }),
    transcript: z.string().min(1),
  })
  .strict();

export type ArticleCase = z.infer<typeof ownCaseSchema>;

export function parseArticleCase(
  json: string,
  summaryCases: readonly BenchmarkCase[]
): ArticleCase {
  const raw: unknown = JSON.parse(json);
  if (raw == null || typeof raw !== 'object' || !('summaryCase' in raw)) {
    return ownCaseSchema.parse(raw);
  }
  const { summaryCase, ...own } = reusedCaseSchema.parse(raw);
  const source = summaryCases.find((c) => c.id === summaryCase);
  if (source == null) {
    throw new Error(`${own.id}: there is no summary case "${summaryCase}"`);
  }
  return { ...source, ...own };
}

/** Identifies the case set, so articles written from different
 *  transcripts are never compared. Order-independent. */
export function hashArticleCases(cases: readonly ArticleCase[]): string {
  const sorted = [...cases].sort((a, b) => a.id.localeCompare(b.id));
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 12);
}

export const isConversation = (testCase: ArticleCase): boolean => testCase.speakers.length > 1;

/** How a target language is written in options, reports, and sheets. */
export const targetLabel = (target: string | null): string => target ?? 'original';
