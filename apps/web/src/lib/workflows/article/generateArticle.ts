import type { DeepPartial } from 'ai';
import { FatalError } from 'workflow';

import { ARTICLE_CONTEXT_WORDS, ARTICLE_PART_WORDS, MAX_PARALLEL_SECTIONS } from '@/constants';
import { aggregateUsage } from '@/lib/ai/aggregateUsage';
import { normalizeLlmJsonEscapes } from '@/lib/ai/normalizeJsonEscapes';

import {
  type BlockRange,
  contextAround,
  splitByWords,
  toBlocks,
  toRanges,
  withoutRepeatedHeadings,
} from './blocks';
import {
  type ArticleOverview,
  type ArticlePlan,
  OUTLINE_SCHEMA,
  OVERVIEW_SCHEMA,
  buildOutlinePrompt,
  buildOverviewPrompt,
  joinOutlines,
} from './plan';
import { runWithConcurrency } from './runWithConcurrency';
import { SECTION_SCHEMA, buildSectionPrompt, cleanBody, isDialogue } from './section';
import { startNamingSpeakers } from './speakers';
import { streamWithGuards } from './streamWithGuards';
import type {
  ArticleOverviewPreview,
  ArticleWorkflowInput,
  GeneratedArticle,
  GenerationContext,
} from './types';

/** What the reader sees of an overview that may be half written. */
export const toPreview = (overview: DeepPartial<ArticleOverview>): ArticleOverviewPreview => ({
  about: overview.about ?? '',
  speakers: (overview.speakers ?? []).flatMap((speaker) =>
    speaker?.name == null || speaker.name === ''
      ? []
      : [{ name: speaker.name, role: speaker.role ?? '' }]
  ),
});

/**
 * Everything runs in parallel, however long the video is. One short call
 * reads the whole transcript to find out what kind of video it is and who
 * speaks, while others outline its parts. For a conversation, the
 * speakers of every line are named next, and each section is written as
 * soon as the names around it are known. See "Tuning article generation"
 * in DESIGN.md.
 *
 * Failures are FatalErrors: section events have reached the client by
 * then, and a step retry would send them again.
 */
export async function generateArticle(
  input: ArticleWorkflowInput,
  { writer, model }: GenerationContext
): Promise<GeneratedArticle> {
  const startedAt = Date.now();
  try {
    const blocks = toBlocks(input.segments);
    if (blocks.length === 0) {
      throw new Error('The transcript is empty.');
    }

    const parts = splitByWords(blocks, { start: 0, end: blocks.length }, ARTICLE_PART_WORDS);
    const outlining = Promise.all(
      parts.map((_part, index) =>
        streamWithGuards({
          label: `articleWorkflow:outline[${index}]`,
          model,
          prompt: buildOutlinePrompt(input, blocks, parts, index),
          schema: OUTLINE_SCHEMA,
        })
      )
    );
    // A failure is thrown where the outlines are awaited. Without a
    // handler here it would end the process if that comes later.
    outlining.catch(() => {});

    const { output: overview, usage: overviewUsage } = await streamWithGuards({
      label: 'articleWorkflow:overview',
      model,
      prompt: buildOverviewPrompt(input, blocks),
      schema: OVERVIEW_SCHEMA,
      onPartial: (partial) => writer.write({ overview: toPreview(partial) }),
    });
    await writer.write({ overview: toPreview(overview) });
    const overviewMs = Date.now() - startedAt;

    const naming = isDialogue(overview)
      ? startNamingSpeakers(input, overview, blocks, model)
      : null;
    const read = async (range: BlockRange): Promise<string[]> =>
      naming == null ? blocks.slice(range.start, range.end) : naming.read(range);

    const outlines = await outlining;
    const ranges = toRanges(
      withoutRepeatedHeadings(
        joinOutlines(
          blocks,
          parts,
          outlines.map(({ output }) => output)
        )
      ),
      blocks.length
    );
    if (ranges.length === 0) {
      throw new Error('Planning produced no sections.');
    }
    const plan: ArticlePlan = { ...overview, sections: ranges.map((r) => r.item) };
    console.info('[articleWorkflow] plan', {
      format: plan.format,
      speakers: plan.speakers.length,
      blocks: blocks.length,
      parts: parts.length,
      sections: ranges.length,
      overviewMs,
      planMs: Date.now() - startedAt,
    });

    const headings = ranges.map((r) => normalizeLlmJsonEscapes(r.item.heading).trim());
    await writer.write({ phase: 'planning', sectionsTotal: ranges.length, headings });

    let firstTextMs: number | null = null;
    const sections = await runWithConcurrency(
      ranges,
      MAX_PARALLEL_SECTIONS,
      async (range, index) => {
        const context = contextAround(blocks, range, ARTICLE_CONTEXT_WORDS);
        const [before, own, after] = await Promise.all(
          [context.before, range, context.after].map(read)
        );
        const { output, usage } = await streamWithGuards({
          label: `articleWorkflow:section[${index}]`,
          model,
          prompt: buildSectionPrompt(input, plan, { index, blocks: own, before, after }),
          schema: SECTION_SCHEMA,
          // Reading starts here, so this one is shown as it is written.
          onPartial:
            index > 0
              ? undefined
              : async (partial) => {
                  const body = cleanBody(plan, partial.body ?? '');
                  if (body !== '') {
                    firstTextMs ??= Date.now() - startedAt;
                    await writer.write({
                      section: index,
                      topic: headings[index],
                      body,
                      hasLatex: false,
                      isPartial: true,
                    });
                  }
                },
        });
        const section = {
          topic: headings[index],
          body: cleanBody(plan, output.body),
          hasLatex: output.hasLatex,
        };
        firstTextMs ??= Date.now() - startedAt;
        await writer.write({ section: index, ...section });
        return { ...section, usage };
      }
    );

    const content = sections
      .filter((s) => s.body.length > 0)
      .map((s) => `## ${s.topic}\n\n${s.body}`)
      .join('\n\n');
    if (content.length === 0) {
      throw new Error('Generation produced no content.');
    }
    console.info('[articleWorkflow] written', {
      firstTextMs,
      totalMs: Date.now() - startedAt,
    });
    const hasLatex = sections.some((s) => s.hasLatex);
    await writer.write({ delta: content });
    await writer.write({ hasLatex });
    return {
      content,
      hasLatex,
      usage: aggregateUsage([
        overviewUsage,
        ...outlines.map((outline) => outline.usage),
        ...(naming == null ? [] : await naming.usages()),
        ...sections.map((s) => s.usage),
      ]),
    };
  } catch (err) {
    throw new FatalError(err instanceof Error ? err.message : 'Article generation failed.');
  }
}
