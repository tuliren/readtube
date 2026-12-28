import { type DeepPartial, Output, parsePartialJson, streamText } from 'ai';
import type { z } from 'zod';

import {
  DEFAULT_AI_MODEL,
  MAX_ARTICLE_CALL_ATTEMPTS,
  REASONING_INACTIVITY_TIMEOUT_MS,
  STREAM_INACTIVITY_TIMEOUT_MS,
} from '@/constants';

/** Every partial answer is a write to the client's stream. */
const PARTIAL_INTERVAL_MS = 400;

export interface StreamWithGuardsArgs<TSchema extends z.ZodTypeAny> {
  prompt: string;
  schema: TSchema;
  /** Log prefix for diagnostics. */
  label: string;
  /** Default: `DEFAULT_AI_MODEL`. The article benchmark tries others. */
  model?: string;
  /** Default: whatever the provider uses. */
  reasoning?: Parameters<typeof streamText>[0]['reasoning'];
  /** Gets the answer so far while it is being written. A retry starts
   *  over. */
  onPartial?: (partial: DeepPartial<z.infer<TSchema>>) => Promise<void>;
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
  onPartial,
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
      let text = '';
      let lastPartialAt = Date.now();
      for await (const part of result.stream) {
        clearTimeout(timer);
        timer = setTimeout(abort, timeoutMs);
        if (onPartial == null || part.type !== 'text-delta') {
          continue;
        }
        text += part.text;
        if (Date.now() - lastPartialAt >= PARTIAL_INTERVAL_MS) {
          const { value } = await parsePartialJson(text);
          if (value != null) {
            await onPartial(value as DeepPartial<z.infer<TSchema>>);
          }
          lastPartialAt = Date.now();
        }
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
