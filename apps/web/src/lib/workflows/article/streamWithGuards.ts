import { Output, streamText } from 'ai';
import type { z } from 'zod';

import {
  DEFAULT_AI_MODEL,
  MAX_ARTICLE_CALL_ATTEMPTS,
  REASONING_INACTIVITY_TIMEOUT_MS,
  STREAM_INACTIVITY_TIMEOUT_MS,
} from '@/constants';

export interface StreamWithGuardsArgs<TSchema extends z.ZodTypeAny> {
  prompt: string;
  schema: TSchema;
  /** Log prefix for diagnostics. */
  label: string;
  /** Default: `DEFAULT_AI_MODEL`. The article benchmark tries others. */
  model?: string;
  /** Default: whatever the provider uses. */
  reasoning?: Parameters<typeof streamText>[0]['reasoning'];
}

/**
 * One structured model call that is retried when it fails, returns
 * something that doesn't fit the schema, or stalls. It streams only so a
 * stall shows: a slow call that still sends tokens is left alone.
 *
 * Throws the last error once the attempts are used up.
 */
export async function streamWithGuards<TSchema extends z.ZodTypeAny>({
  prompt,
  schema,
  label,
  model = DEFAULT_AI_MODEL,
  reasoning,
}: StreamWithGuardsArgs<TSchema>): Promise<{ output: z.infer<TSchema>; usage: unknown }> {
  // A model that reasons first sends nothing while it does.
  const timeoutMs =
    reasoning == null ? STREAM_INACTIVITY_TIMEOUT_MS : REASONING_INACTIVITY_TIMEOUT_MS;
  for (let attempt = 1; ; attempt++) {
    const controller = new AbortController();
    const abort = () => controller.abort(new Error(`No tokens received within ${timeoutMs}ms`));
    let timer = setTimeout(abort, timeoutMs);
    let streamError: unknown = null;

    try {
      const result = streamText({
        model,
        output: Output.object({ schema }),
        reasoning,
        prompt,
        abortSignal: controller.signal,
        onError: ({ error }) => {
          streamError = error;
        },
      });
      for await (const _part of result.stream) {
        clearTimeout(timer);
        timer = setTimeout(abort, timeoutMs);
      }
      return { output: (await result.output) as z.infer<TSchema>, usage: await result.usage };
    } catch (err) {
      const cause = streamError ?? (controller.signal.aborted ? controller.signal.reason : err);
      if (attempt >= MAX_ARTICLE_CALL_ATTEMPTS) {
        console.error(`[${label}] failed:`, cause);
        throw cause;
      }
      console.warn(
        `[${label}] attempt ${attempt}/${MAX_ARTICLE_CALL_ATTEMPTS} failed; retrying`,
        cause
      );
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }
}
