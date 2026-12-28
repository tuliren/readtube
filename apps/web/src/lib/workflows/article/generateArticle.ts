import { FatalError } from 'workflow';

import { ARTICLE_CONTEXT_WORDS, MAX_PARALLEL_SECTIONS } from '@/constants';
import { aggregateUsage } from '@/lib/ai/aggregateUsage';
import { normalizeLlmJsonEscapes } from '@/lib/ai/normalizeJsonEscapes';

import { contextAround, toBlocks, toRanges } from './blocks';
import { type ArticlePlan, PLAN_SCHEMA, buildPlanPrompt } from './plan';
import { runWithConcurrency } from './runWithConcurrency';
import { SECTION_SCHEMA, buildSectionPrompt, cleanDialogue, isDialogue } from './section';
import { findSpeakers } from './speakers';
import { streamWithGuards } from './streamWithGuards';
import type { ArticleWorkflowInput, GeneratedArticle, GenerationContext } from './types';

/**
 * One model call reads the whole transcript and plans the article: what
 * kind of video it is, who speaks, and the outline. For a conversation, a
 * second call works out who says each line. Then every section is written
 * in parallel. See "Tuning article generation" in DESIGN.md.
 *
 * Failures are FatalErrors: section events have reached the client by
 * then, and a step retry would send them again.
 */
export async function generateArticle(
  input: ArticleWorkflowInput,
  { writer, model }: GenerationContext
): Promise<GeneratedArticle> {
  try {
    const blocks = toBlocks(input.segments);
    if (blocks.length === 0) {
      throw new Error('The transcript is empty.');
    }

    const planned = await streamWithGuards({
      label: 'articleWorkflow:plan',
      model,
      prompt: buildPlanPrompt(input, blocks),
      schema: PLAN_SCHEMA,
    });
    const ranges = toRanges(planned.output.sections, blocks.length);
    if (ranges.length === 0) {
      throw new Error('Planning produced no sections.');
    }
    const plan: ArticlePlan = { ...planned.output, sections: ranges.map((r) => r.section) };
    console.info('[articleWorkflow] plan', {
      format: plan.format,
      speakers: plan.speakers.length,
      blocks: blocks.length,
      sections: ranges.length,
    });

    const { named, usages: speakerUsages } = isDialogue(plan)
      ? await findSpeakers(input, plan, blocks, model)
      : { named: blocks, usages: [] };

    await writer.write({ phase: 'planning', sectionsTotal: ranges.length });

    const sections = await runWithConcurrency(
      ranges,
      MAX_PARALLEL_SECTIONS,
      async (range, index) => {
        const { output, usage } = await streamWithGuards({
          label: `articleWorkflow:section[${index}]`,
          model,
          prompt: buildSectionPrompt(input, plan, {
            index,
            blocks: named.slice(range.start, range.end),
            ...contextAround(named, range, ARTICLE_CONTEXT_WORDS),
          }),
          schema: SECTION_SCHEMA,
        });
        const body = normalizeLlmJsonEscapes(output.body);
        const section = {
          topic: normalizeLlmJsonEscapes(range.section.heading).trim(),
          body: isDialogue(plan) ? cleanDialogue(body) : body.trim(),
          hasLatex: output.hasLatex,
        };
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
    const hasLatex = sections.some((s) => s.hasLatex);
    await writer.write({ delta: content });
    await writer.write({ hasLatex });
    return {
      content,
      hasLatex,
      usage: aggregateUsage([planned.usage, ...speakerUsages, ...sections.map((s) => s.usage)]),
    };
  } catch (err) {
    throw new FatalError(err instanceof Error ? err.message : 'Article generation failed.');
  }
}
