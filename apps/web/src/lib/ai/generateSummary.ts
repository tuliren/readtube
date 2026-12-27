import { Output, generateText } from 'ai';

import type { ModelRunStats } from '@/lib/ai/modelComparison';
import { normalizeLlmJsonEscapes } from '@/lib/ai/normalizeJsonEscapes';
import { SUMMARY_FIELDS } from '@/lib/workflows/summary/promptSections';
import { type SummaryObject, buildSummarySchema } from '@/lib/workflows/summary/schema';

/** The gateway reports per-request cost in provider metadata; it may
 *  arrive as a number or a numeric string. */
export function extractGatewayCost(providerMetadata: unknown): number | null {
  const cost = (providerMetadata as { gateway?: { cost?: unknown } } | undefined)?.gateway?.cost;
  const parsed = typeof cost === 'string' ? Number(cost) : cost;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

/** Mirrors the production summary step, which un-escapes literal
 *  `\n` sequences some models emit in JSON-mode output. */
function normalizeSummary(summary: SummaryObject): SummaryObject {
  const normalizeField = (field: SummaryObject['full']) =>
    field == null ? field : { ...field, content: normalizeLlmJsonEscapes(field.content) };
  return {
    headline: summary.headline == null ? undefined : normalizeLlmJsonEscapes(summary.headline),
    full: normalizeField(summary.full),
    short: normalizeField(summary.short),
  };
}

/**
 * Generate all summary fields in one non-streaming call with the
 * production schema. For dev scripts (`compareModels`,
 * `benchmarkSummary`); the app streams through the workflow step.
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
    summary: normalizeSummary(result.output as SummaryObject),
    stats: {
      latencyMs: Date.now() - startedAt,
      inputTokens: result.usage.inputTokens ?? null,
      outputTokens: result.usage.outputTokens ?? null,
      reasoningTokens: result.usage.outputTokenDetails.reasoningTokens ?? null,
      costUsd: extractGatewayCost(result.providerMetadata),
    },
  };
}
