import { GenerationStatus, Prisma, UserRequestOutcome, prisma } from '@readtube/database';
import { Output, generateText, streamText } from 'ai';
import { FatalError, getWorkflowMetadata, getWritable } from 'workflow';

import { DEFAULT_AI_MODEL } from '@/constants';
import { aggregateUsage } from '@/lib/ai/aggregateUsage';
import { CURRENT_FRONTMATTER_VERSION, serializeMarkdownDocument } from '@/lib/markdownFrontmatter';
import { completeUserRequest } from '@/lib/usage/userRequest';
import { emitTerminalEvent } from '@/lib/workflows/emitTerminalEvent';
import { revertSummaryRow } from '@/lib/workflows/runRegistry';
import { isThinSummary } from '@/lib/workflows/summary/fullSummary';
import {
  SUMMARY_FIELDS,
  SUMMARY_PROMPT_VERSION,
  type SummaryField,
} from '@/lib/workflows/summary/promptSections';
import {
  type SummaryOutput,
  buildSummarySchema,
  readSummaryOutput,
  toSummaryObject,
} from '@/lib/workflows/summary/schema';

export { SUMMARY_FIELDS, SUMMARY_PROMPT_VERSION, type SummaryField };

export const FIELDS_WITH_FRONTMATTER: ReadonlySet<SummaryField> = new Set<SummaryField>([
  'short',
  'full',
]);

export type SummaryStreamEvent =
  // Emitted once when the generation step begins, before the first
  // model token. Lets the client tell "workflow still queued" apart
  // from "model is reading the transcript" in its progress box.
  | { phase: 'generating' }
  | { field: SummaryField; delta: string }
  // Replaces everything streamed so far for the field. Sent when a
  // finished paragraph gets its bold and when a thin full summary was
  // regenerated.
  | { field: SummaryField; content: string }
  | { field: SummaryField; hasLatex: boolean }
  | { type: 'done' }
  | { error: string };

export interface SummaryWorkflowInput {
  fieldsToGenerate: SummaryField[];
  prompt: string;
  transcriptId: string;
  language: string | null;
  // Optional pointer to the row in `UserRequest` that triggered this
  // workflow. Set by the route's full-generate path so the persist
  // step can backfill `usage` and `completed_at` once tokens are
  // known; `revertSummaryRowStep` flips it to FAILED on error.
  // Nullable so per-field regen, force regen, and any pre-existing
  // workflow runs that started before this column existed continue
  // to work.
  userRequestId?: string | null;
}

interface FieldResult {
  field: SummaryField;
  content: string;
  hasLatex: boolean;
}

export interface GeneratedSummary {
  results: FieldResult[];
  usage: unknown;
}

function isSummaryField(key: string): key is SummaryField {
  return (SUMMARY_FIELDS as readonly string[]).includes(key);
}

// See articleWorkflow's steps.ts for the rationale.
const FLUSH_CHARS = 60;
const FLUSH_INTERVAL_MS = 80;

/**
 * Second attempt at a full summary that came out thin, which means the
 * model probably stopped early. The same prompt is used because early
 * stops are random. Only the full summary is taken, so the headline
 * and short summary the reader already sees stay put. Best-effort: on
 * an error the thin summary is kept.
 */
async function regenerateFull(
  prompt: string,
  schema: ReturnType<typeof buildSummarySchema>
): Promise<{ full: { content: string; hasLatex: boolean }; usage: unknown } | null> {
  try {
    const result = await generateText({
      model: DEFAULT_AI_MODEL,
      output: Output.object({ schema }),
      prompt,
    });
    const { full } = toSummaryObject(result.output as SummaryOutput);
    return full == null ? null : { full, usage: result.usage };
  } catch (err) {
    console.warn('[summaryWorkflow] Retry of a thin full summary failed', err);
    return null;
  }
}

export async function generateSummaryStep(input: SummaryWorkflowInput): Promise<GeneratedSummary> {
  'use step';

  const fields = input.fieldsToGenerate;
  const schema = buildSummarySchema(fields);
  const writable = getWritable<SummaryStreamEvent>();
  const writer = writable.getWriter();
  await writer.write({ phase: 'generating' });

  const result = streamText({
    model: DEFAULT_AI_MODEL,
    output: Output.object({ schema }),
    prompt: input.prompt,
  });

  const accumulated: Record<SummaryField, string> = {
    headline: '',
    short: '',
    full: '',
  };
  const hasLatexByField: Partial<Record<SummaryField, boolean>> = {};
  const emittedHasLatex: Partial<Record<SummaryField, boolean>> = {};
  // Per-field coalescing buffers — see articleWorkflow's steps.ts
  // for the rationale (Redis-backed stream, every write is a network
  // op, structured-output partials arrive every few tokens).
  const pending: Record<SummaryField, string> = {
    headline: '',
    short: '',
    full: '',
  };
  const lastFlushAt: Record<SummaryField, number> = {
    headline: Date.now(),
    short: Date.now(),
    full: Date.now(),
  };
  const flushField = async (field: SummaryField) => {
    if (pending[field].length === 0) {
      return;
    }
    await writer.write({ field, delta: pending[field] });
    pending[field] = '';
    lastFlushAt[field] = Date.now();
  };
  const maybeFlushField = async (field: SummaryField) => {
    if (pending[field].length === 0) {
      return;
    }
    if (
      pending[field].length >= FLUSH_CHARS ||
      Date.now() - lastFlushAt[field] >= FLUSH_INTERVAL_MS
    ) {
      await flushField(field);
    }
  };

  const wantsShort = fields.includes('short');
  const wantsFull = fields.includes('full');

  const handleText = async (field: SummaryField, text: string) => {
    if (text.startsWith(accumulated[field])) {
      pending[field] += text.slice(accumulated[field].length);
      accumulated[field] = text;
      await maybeFlushField(field);
    } else if (!accumulated[field].startsWith(text)) {
      // A finished paragraph got its bold, so text already sent changed.
      pending[field] = '';
      accumulated[field] = text;
      await writer.write({ field, content: text });
      lastFlushAt[field] = Date.now();
    }
  };
  const handleHasLatex = async (field: 'short' | 'full', hasLatex: boolean | undefined) => {
    if (emittedHasLatex[field] || typeof hasLatex !== 'boolean') {
      return;
    }
    // Drain pending content for this field before the flag so order
    // is preserved on the wire.
    await flushField(field);
    emittedHasLatex[field] = true;
    hasLatexByField[field] = hasLatex;
    await writer.write({ field, hasLatex });
  };

  try {
    for await (const partial of result.partialOutputStream as AsyncIterable<SummaryOutput>) {
      if (partial == null) {
        continue;
      }
      const output = readSummaryOutput(partial);
      // Keys appear in the order the model writes them, so every field
      // but the last one is complete. Its buffered tail is flushed here
      // because no later partial makes the field grow again.
      const started = Object.keys(partial).filter(isSummaryField);
      const current = started.at(-1);
      for (const field of started) {
        if (field === 'headline') {
          await handleText(field, output.headline ?? '');
        } else {
          await handleText(field, output[field]?.content ?? '');
          await handleHasLatex(field, output[field]?.hasLatex);
        }
        if (field !== current) {
          await flushField(field);
        }
      }
    }

    for (const field of fields) {
      await flushField(field);
    }

    // Fallback for hasLatex if the flag never appeared in the partial
    // stream (e.g. truncated tail). Read the settled output once and
    // emit any missing flags.
    const needsFallback =
      (wantsShort && !emittedHasLatex.short) || (wantsFull && !emittedHasLatex.full);
    if (needsFallback) {
      try {
        const settled = readSummaryOutput((await result.output) as SummaryOutput);
        await handleHasLatex('short', settled.short?.hasLatex);
        await handleHasLatex('full', settled.full?.hasLatex);
      } catch {
        // Body already streamed; classification is best-effort.
      }
    }

    const allFieldsHaveContent = fields.every((field) => accumulated[field].trim().length > 0);
    if (!allFieldsHaveContent) {
      throw new FatalError('Generation produced no content');
    }

    let usage: unknown = null;
    try {
      usage = await result.usage;
    } catch {
      // usage telemetry is best-effort
    }

    if (wantsShort && wantsFull && isThinSummary(accumulated)) {
      const retry = await regenerateFull(input.prompt, schema);
      if (retry != null) {
        usage = aggregateUsage([usage, retry.usage]);
        if (retry.full.content.length > accumulated.full.length) {
          accumulated.full = retry.full.content;
          hasLatexByField.full = retry.full.hasLatex;
          await writer.write({ field: 'full', content: retry.full.content });
          await writer.write({ field: 'full', hasLatex: retry.full.hasLatex });
        }
      }
    }

    return {
      results: fields.map((field) => ({
        field,
        content: accumulated[field].trim(),
        hasLatex: hasLatexByField[field] === true,
      })),
      usage,
    };
  } finally {
    writer.releaseLock();
  }
}

export async function persistSummaryStep(
  input: SummaryWorkflowInput & GeneratedSummary
): Promise<void> {
  'use step';

  const { transcriptId, language, fieldsToGenerate, results, usage } = input;
  const { workflowRunId } = getWorkflowMetadata();
  const requestedFields = new Set(fieldsToGenerate);
  const resultByField = new Map(results.map((r) => [r.field, r]));

  // The route's claim helper inserts a row before this step ever
  // runs, so an existing row is the steady state. Read it for the
  // merge of non-regenerated fields (per-field regenerate keeps the
  // others intact). The findFirst is intentionally not status-filtered
  // — we want the row we just claimed, which has status=GENERATING.
  const existing = await prisma.summary.findFirst({
    where: { transcript_id: transcriptId, language },
    select: { id: true, headline: true, short: true, full: true },
  });

  const wrapForStorage = (field: SummaryField): string => {
    const r = resultByField.get(field)!;
    if (!FIELDS_WITH_FRONTMATTER.has(field)) {
      return r.content;
    }
    return serializeMarkdownDocument(r.content, {
      version: CURRENT_FRONTMATTER_VERSION,
      hasLatex: r.hasLatex,
    });
  };

  // The same UPDATE atomically lands the new content AND flips status
  // back to READY, so a concurrent reader never sees the row in a
  // half-state where status=GENERATING but content is the new
  // material. workflow_id stays at our runId — useful for tracing
  // which run produced the cached row.
  const summaryData = {
    headline: requestedFields.has('headline')
      ? wrapForStorage('headline')
      : (existing?.headline ?? null),
    short: requestedFields.has('short') ? wrapForStorage('short') : (existing?.short ?? null),
    full: requestedFields.has('full') ? wrapForStorage('full') : (existing?.full ?? null),
    prompt_version: SUMMARY_PROMPT_VERSION,
    model: DEFAULT_AI_MODEL,
    usage:
      usage == null
        ? Prisma.JsonNull
        : (JSON.parse(JSON.stringify(usage)) as Prisma.InputJsonValue),
    status: GenerationStatus.READY,
    workflow_id: workflowRunId,
  };

  let summaryId: string;
  if (existing) {
    await prisma.summary.update({
      where: { id: existing.id },
      data: { ...summaryData, generated_at: new Date() },
    });
    summaryId = existing.id;
  } else {
    // Defensive fallback: the claim helper should have inserted the
    // row, but a manual DB cleanup or backfill might have removed it
    // mid-workflow. Create from scratch with the standard P2002 retry.
    try {
      const created = await prisma.summary.create({
        data: { transcript_id: transcriptId, language, ...summaryData },
        select: { id: true },
      });
      summaryId = created.id;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const raced = await prisma.summary.findFirst({
          where: { transcript_id: transcriptId, language },
          select: { id: true },
        });
        if (raced) {
          await prisma.summary.update({
            where: { id: raced.id },
            data: { ...summaryData, generated_at: new Date() },
          });
          summaryId = raced.id;
        } else {
          throw err;
        }
      } else {
        throw err;
      }
    }
  }

  // Backfill the audit row that the route inserted when it kicked off
  // this workflow. Wrapped so a stale id (the route's row was deleted
  // out from under us) never bubbles back as a workflow failure —
  // the user content is already persisted at this point.
  if (input.userRequestId != null) {
    try {
      await completeUserRequest(prisma, input.userRequestId, {
        outcome: UserRequestOutcome.GENERATED,
        usage,
        summaryId,
      });
    } catch (err) {
      console.error('[persistSummaryStep] failed to complete UserRequest:', err);
    }
  }
}

/**
 * Failure-path step: revert the row this workflow claimed at start
 * time so a later request doesn't see a stuck-in-GENERATING row.
 * Wraps {@link revertSummaryRow} as a workflow step so the runtime
 * persists its execution. See `summary/index.ts` for invocation.
 *
 * Also flips the route's UserRequest row (when threaded in) to
 * FAILED with the terminal error message so per-user dashboards
 * show the failed attempt rather than a stuck "in flight" row.
 */
export async function revertSummaryRowStep(
  input: SummaryWorkflowInput,
  errorMessage?: string
): Promise<void> {
  'use step';

  const { workflowRunId } = getWorkflowMetadata();
  await revertSummaryRow(prisma, input.transcriptId, input.language, workflowRunId);

  if (input.userRequestId != null) {
    try {
      await completeUserRequest(prisma, input.userRequestId, {
        outcome: UserRequestOutcome.FAILED,
        errorMessage: errorMessage ?? 'Summary workflow failed.',
      });
    } catch (err) {
      console.error('[revertSummaryRowStep] failed to flip UserRequest to FAILED:', err);
    }
  }
}

export async function emitTerminalEventStep(event: SummaryStreamEvent): Promise<void> {
  'use step';
  await emitTerminalEvent(event);
}
