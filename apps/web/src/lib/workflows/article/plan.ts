import { z } from 'zod';

import { ARTICLE_PART_WORDS, ARTICLE_SECTION_WORDS, MAX_ARTICLE_SECTIONS } from '@/constants';
import { countWords } from '@/lib/format/wordCount';
import { buildLanguageRule } from '@/lib/language/prompt';

import type { BlockRange } from './blocks';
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

export const OVERVIEW_SCHEMA = z.object({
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
  parts: z
    .array(
      z.object({
        firstBlock: z.number().int().describe('Number of the block where this part starts.'),
        topic: z.string().describe('What it is about, in at most 10 words.'),
      })
    )
    .describe('The main parts of the video, in order.'),
});

export const OUTLINE_SCHEMA = z.object({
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

export type ArticleOverview = z.infer<typeof OVERVIEW_SCHEMA>;

export type ArticlePlan = Omit<ArticleOverview, 'parts'> & z.infer<typeof OUTLINE_SCHEMA>;

/** A stretch of the video that is outlined on its own. */
export interface ArticlePart extends BlockRange {
  topic: string;
}

const wordsIn = (blocks: readonly string[], { start, end }: BlockRange): number =>
  countWords(blocks.slice(start, end).join(' '));

export const numberedBlocks = (
  blocks: readonly string[],
  { start, end }: BlockRange = { start: 0, end: blocks.length }
): string =>
  blocks
    .slice(start, end)
    .map((text, i) => `[${start + i}] ${text}`)
    .join('\n');

/** The first call, and the only one that reads the whole transcript. Its
 *  answer is short, so it takes about as long for any video. */
export function buildOverviewPrompt(
  input: ArticleWorkflowInput,
  blocks: readonly string[]
): string {
  const words = wordsIn(blocks, { start: 0, end: blocks.length });
  const parts = Math.max(1, Math.round(words / ARTICLE_PART_WORDS));
  return `${buildLanguageRule(input.language, input.sourceLanguage)}

You are the editor of an article that lets someone read a video in full detail instead of watching it. Get an overview of the video. Afterwards, others outline and write its parts at the same time. Each sees your overview and only their own part of the transcript, so the overview is what makes their work fit together.

- format: pick the one that fits the video best.
${Object.entries(ARTICLE_FORMATS)
  .map(([format, meaning]) => `  - ${format}: ${meaning}`)
  .join('\n')}
- speakers: find out who is talking. The transcript has no names on its lines. At most, ">>" marks where the speaker changes. Work it out from introductions, from how people address each other, and from who asks and who answers. Don't guess a name that isn't there.
- parts: ${
    parts === 1
      ? 'the video is short, so return one part that starts at block 0.'
      : `divide the transcript into about ${parts} parts of similar length, where the conversation or talk turns to another subject, never in the middle of a story, an argument, or an exchange. The first part starts at block 0.`
  }

Video title: ${input.videoTitle}
Channel: ${input.channelName}

Transcript in numbered blocks:

${numberedBlocks(blocks)}`;
}

/** Outlines one part. All parts are outlined at the same time. */
export function buildOutlinePrompt(
  input: ArticleWorkflowInput,
  overview: ArticleOverview,
  blocks: readonly string[],
  parts: readonly ArticlePart[],
  index: number
): string {
  const part = parts[index];
  const share = wordsIn(blocks, part) / wordsIn(blocks, { start: 0, end: blocks.length });
  const sections = Math.max(
    1,
    Math.round(
      Math.min(wordsIn(blocks, part) / ARTICLE_SECTION_WORDS, MAX_ARTICLE_SECTIONS * share)
    )
  );
  return `${buildLanguageRule(input.language, input.sourceLanguage)}

You are the editor of an article that lets someone read a video in full detail instead of watching it. You outline ${
    parts.length === 1
      ? 'the article'
      : `part ${index + 1} of ${parts.length}, while others outline the other parts`
  }. Afterwards, one writer per section writes at the same time as the others and sees only the headings, their own brief, and their section's part of the transcript.

- sections: divide ${parts.length === 1 ? 'the transcript' : 'your part'} where the topic changes, never in the middle of a story, an argument, or an exchange. The first section starts at block ${part.start}. Aim for about ${sections} ${sections === 1 ? 'section' : 'sections'}, more or fewer if the topics ask for it. One topic per section: if a heading needs an "and", it is probably two sections. Greetings, sponsor messages, and goodbyes are left out of the article, so give them no section and don't mention them in a heading or brief.
- firstBlock: choose it with care. It is the block that opens the new topic: the question that leads to it, or the sentence that turns to it. The closing thought, the last answer, and the joke that ends a topic belong to the section before.
- brief: if the writer needs something from another section, such as a fact that is corrected later or the full list of materials of a tutorial, put it in the brief.
- headings: together they read as an outline of the whole article, and each fits everything in its section. No generic headings such as "Introduction" or "Conclusion", and don't repeat the video title.

Video title: ${input.videoTitle}
Channel: ${input.channelName}

People:
${overview.speakers.map((s) => `- ${s.name}, called "${s.label}": ${s.role}`).join('\n')}

Spelling to use: ${overview.names.join(', ')}
${
  parts.length === 1
    ? ''
    : `
Parts of the video:
${parts.map((p, i) => `${i + 1}. ${p.topic}${i === index ? '   <-- your part' : ''}`).join('\n')}
`
}
${parts.length === 1 ? 'Transcript' : 'Your part of the transcript'} in numbered blocks:

${numberedBlocks(blocks, part)}`;
}
