import { createHash } from 'crypto';
import { z } from 'zod';

export const answerKeyPointSchema = z.object({
  point: z.string().min(1),
  /** A reader who missed a core point would not know what the video says. */
  core: z.boolean(),
});

const benchmarkCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  kind: z.string().min(1),
  /** Transcript language. */
  language: z.string().min(2),
  title: z.string().min(1),
  channel: z.string().min(1),
  points: z.array(answerKeyPointSchema).refine((points) => points.some((p) => p.core), {
    message: 'at least one core point is required',
  }),
  transcript: z.string().min(1),
});

export type AnswerKeyPoint = z.infer<typeof answerKeyPointSchema>;
export type BenchmarkCase = z.infer<typeof benchmarkCaseSchema>;

export function parseBenchmarkCase(json: string): BenchmarkCase {
  return benchmarkCaseSchema.parse(JSON.parse(json));
}

/** Identifies the case set, so results are never compared across
 *  different transcripts or answer keys. Order-independent. */
export function hashCases(cases: readonly BenchmarkCase[]): string {
  const sorted = [...cases].sort((a, b) => a.id.localeCompare(b.id));
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex').slice(0, 12);
}
