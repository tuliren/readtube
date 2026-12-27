import { Output, generateText } from 'ai';

import type { ModelRunStats } from '@/lib/ai/modelComparison';
import { SUMMARY_FIELDS } from '@/lib/workflows/summary/promptSections';
import {
  type SummaryObject,
  type SummaryOutput,
  buildSummarySchema,
  toSummaryObject,
} from '@/lib/workflows/summary/schema';

/** The gateway reports per-request cost in provider metadata; it may
 *  arrive as a number or a numeric string. */
export function extractGatewayCost(providerMetadata: unknown): number | null {
  const cost = (providerMetadata as { gateway?: { cost?: unknown } } | undefined)?.gateway?.cost;
  const parsed = typeof cost === 'string' ? Number(cost) : cost;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

/**
 * Generate all summary fields in one non-streaming call with the
 * production schema. For dev scripts (`compareModels`,
 * `benchmarkSummary`); the app streams through the workflow step, which
 * also retries a thin full summary. This doesn't, so the benchmark
 * measures how often the prompt itself fails.
 */
export async function generateSummary(
  model: string,
  prompt: string,
  timeoutMs: number
): Promise<{ summary: SummaryObject; stats: ModelRunStats }> {
  const startedAt = Date.now();
  const result = await generateText({
    model,
    output: Output.object({ schema: buildSummarySchema(SUMMARY_FIELDS) }),
    prompt,
    abortSignal: AbortSignal.timeout(timeoutMs),
  });
  return {
    summary: toSummaryObject(result.output as SummaryOutput),
    stats: {
      latencyMs: Date.now() - startedAt,
      inputTokens: result.usage.inputTokens ?? null,
      outputTokens: result.usage.outputTokens ?? null,
      reasoningTokens: result.usage.outputTokenDetails.reasoningTokens ?? null,
      costUsd: extractGatewayCost(result.providerMetadata),
    },
  };
}
