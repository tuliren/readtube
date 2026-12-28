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
  type ArticlePart,
  type ArticlePlan,
  OUTLINE_SCHEMA,
  OVERVIEW_SCHEMA,
  buildOutlinePrompt,
  buildOverviewPrompt,
} from './plan';
import { runWithConcurrency } from './runWithConcurrency';
import { SECTION_SCHEMA, buildSectionPrompt, cleanDialogue, isDialogue } from './section';
import { startNamingSpeakers } from './speakers';
import { streamWithGuards } from './streamWithGuards';
import type { ArticleWorkflowInput, GeneratedArticle, GenerationContext } from './types';

/** The parts the overview found. One that came out much too long is cut
 *  further, so no call has to outline a large share of a long video. */
export function toParts(overview: ArticleOverview, blocks: readonly string[]): ArticlePart[] {
  const ranges = toRanges(overview.parts, blocks.length);
  const found =
    ranges.length === 0
      ? [{ start: 0, end: blocks.length, topic: '' }]
      : ranges.map(({ start, end, item }) => ({ start, end, topic: item.topic }));
  return found.flatMap((part) =>
    splitByWords(blocks, part, 2 * ARTICLE_PART_WORDS).map((range) => ({
      ...range,
      topic: part.topic,
    }))
  );
}

/**
 * One short call reads the whole transcript: what kind of video it is,
 * who speaks, and its main parts. From then on everything runs in
 * parallel, however long the video is: the parts are outlined, for a
 * conversation the speakers of every line are named, and each section is
 * written as soon as the names around it are known. See "Tuning article
 * generation" in DESIGN.md.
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

    const { output: overview, usage: overviewUsage } = await streamWithGuards({
      label: 'articleWorkflow:overview',
      model,
      prompt: buildOverviewPrompt(input, blocks),
      schema: OVERVIEW_SCHEMA,
    });
    const overviewMs = Date.now() - startedAt;

    const naming = isDialogue(overview)
      ? startNamingSpeakers(input, overview, blocks, model)
      : null;
    const read = async (range: BlockRange): Promise<string[]> =>
      naming == null ? blocks.slice(range.start, range.end) : naming.read(range);

    const parts = toParts(overview, blocks);
    const outlines = await Promise.all(
      parts.map(async (part, index) => {
        const { output, usage } = await streamWithGuards({
          label: `articleWorkflow:outline[${index}]`,
          model,
          prompt: buildOutlinePrompt(input, overview, blocks, parts, index),
          schema: OUTLINE_SCHEMA,
        });
        const sections = output.sections.filter(
          ({ firstBlock }) => firstBlock >= part.start && firstBlock < part.end
        );
        return { sections, usage };
      })
    );
    const ranges = toRanges(
      withoutRepeatedHeadings(outlines.flatMap((outline) => outline.sections)),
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

    await writer.write({ phase: 'planning', sectionsTotal: ranges.length });

    let firstSectionMs: number | null = null;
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
        });
        const body = normalizeLlmJsonEscapes(output.body);
        const section = {
          topic: normalizeLlmJsonEscapes(range.item.heading).trim(),
          body: isDialogue(plan) ? cleanDialogue(body) : body.trim(),
          hasLatex: output.hasLatex,
        };
        firstSectionMs ??= Date.now() - startedAt;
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
      firstSectionMs,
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
