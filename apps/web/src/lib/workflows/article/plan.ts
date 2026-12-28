import { z } from 'zod';

import { ARTICLE_SECTION_WORDS, MAX_ARTICLE_SECTIONS } from '@/constants';
import { countWords } from '@/lib/format/wordCount';
import { buildLanguageRule } from '@/lib/language/prompt';

import type { ArticleWorkflowInput } from './types';

/** What a video is, which decides how its article is written. */
export const ARTICLE_FORMATS = {
  conversation:
    'interview, podcast, panel, debate: two or more people carry the talk. One presenter with a short remark from the crew, a guest, or the audience is not a conversation',
  tutorial: 'shows how to make, fix, or do something, step by step',
  review: 'judges a product, place, or work',
  story: 'tells events in order: history, biography, plot, travel, true crime',
  news: 'goes through several separate items',
  explainer: 'one person explains or argues something: lecture, essay, analysis, advice, opinion',
} as const;

export type ArticleFormat = keyof typeof ARTICLE_FORMATS;

export const PLAN_SCHEMA = z.object({
  format: z.enum(Object.keys(ARTICLE_FORMATS) as [ArticleFormat, ...ArticleFormat[]]),
  speakers: z
    .array(
      z.object({
        name: z
          .string()
          .describe(
            'The full name if it is known, otherwise a role such as "the host", in the language of the article.'
          ),
        label: z
          .string()
          .describe(
            'The one short name the article uses for them after the first mention and in front of their lines: usually the first name, or the role. Different for every speaker.'
          ),
        pronoun: z
          .string()
          .describe(
            'The pronoun, only if the transcript shows which one is right. Otherwise empty.'
          ),
        role: z.string().describe('Who they are, in a few words.'),
        clues: z
          .string()
          .describe(
            'How to recognize their lines: their job, history, family, and belongings, the opinions they hold, whom they address, and whether they ask or answer. In the language of the transcript. Empty if there is only one speaker.'
          ),
      })
    )
    .describe('Everyone who speaks, the main speaker or guest first.'),
  names: z
    .array(z.string())
    .describe(
      'The exact spelling to use for people, organizations, products, places, and special terms that come up more than once. Correct obvious caption errors.'
    ),
  currency: z
    .string()
    .describe(
      'The currency of the amounts of money, only if the transcript says it in words or with a symbol. Don’t infer it from the country or the accent. Otherwise empty.'
    ),
  sections: z.array(
    z.object({
      firstBlock: z.number().int().describe('Number of the block where this section starts.'),
      heading: z
        .string()
        .describe('What this section is about, specific and short: at most 10 words.'),
      brief: z
        .string()
        .describe(
          'Two or three sentences for the writer: the points this section covers, what it picks up from before, and, with several speakers, who is speaking when it starts and who holds which view.'
        ),
    })
  ),
});

export type ArticlePlan = z.infer<typeof PLAN_SCHEMA>;

export function buildPlanPrompt(input: ArticleWorkflowInput, blocks: readonly string[]): string {
  const words = countWords(blocks.join(' '));
  const sections = Math.min(
    MAX_ARTICLE_SECTIONS,
    Math.max(1, Math.round(words / ARTICLE_SECTION_WORDS))
  );
  return `${buildLanguageRule(input.language, input.sourceLanguage)}

You are the editor of an article that lets someone read a video in full detail instead of watching it. You make the plan. Afterwards, one writer per section writes at the same time as the others and sees only your plan and that section's part of the transcript, so the plan is all that makes their work read as one article.

- format: pick the one that fits the video best.
${Object.entries(ARTICLE_FORMATS)
  .map(([format, meaning]) => `  - ${format}: ${meaning}`)
  .join('\n')}
- speakers: find out who is talking. The transcript has no names on its lines. At most, ">>" marks where the speaker changes. Work it out from introductions, from how people address each other, and from who asks and who answers. Don't guess a name that isn't there. The writers rely on your clues to tell the speakers apart, so collect the facts that only fit one of them.
- sections: divide the transcript where the topic changes, never in the middle of a story, an argument, or an exchange. The first section starts at block 0. Aim for about ${sections} ${sections === 1 ? 'section' : 'sections'}, more or fewer if the topics ask for it. One topic per section: if a heading needs an "and", it is probably two sections. Greetings, sponsor messages, and goodbyes are left out of the article, so give them no section and don't mention them in a heading or brief.
- firstBlock: choose it with care. It is the block that opens the new topic: the question that leads to it, or the sentence that turns to it. The closing thought, the last answer, and the joke that ends a topic belong to the section before.
- brief: if the writer needs something from another part of the transcript, such as a fact that is corrected later or the full list of materials of a tutorial, put it in the brief.
- headings: together they read as an outline of the whole article, and each fits everything in its section. No generic headings such as "Introduction" or "Conclusion", and don't repeat the video title.

Video title: ${input.videoTitle}
Channel: ${input.channelName}

Transcript in numbered blocks:

${blocks.map((text, i) => `[${i}] ${text}`).join('\n')}`;
}
