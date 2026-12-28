import { z } from 'zod';

import { normalizeLlmJsonEscapes } from '@/lib/ai/normalizeJsonEscapes';
import { buildLanguageRule } from '@/lib/language/prompt';

import type { ArticleFormat, ArticlePlan } from './plan';
import type { ArticleWorkflowInput } from './types';

export const SECTION_SCHEMA = z.object({
  body: z.string().describe('The section in Markdown, without its heading.'),
  hasLatex: z
    .boolean()
    .describe('True only if the body has a math formula in $...$ or $$...$$. Prices are not math.'),
});

const NARRATOR_VOICE = `Voice:
- Write in the third person, as a narrator telling the reader what was said. The speaker's own "I", "we", and "my" appear only inside quotation marks.
- Write in the present tense about what is said, explained, and claimed, and in the past tense about events that are over.
- Refer to people as the plan says, and write naturally: never repeat a name within a sentence. If the plan gives no pronoun, never write "he" or "she" for them: vary with the role ("the reviewer"), use a neutral pronoun, or build the sentence without one.
- Tell the content itself. The subject of most sentences is the thing being talked about, not the person talking: "The oven heats up in six minutes", not "The host finds that the oven heats up in six minutes". Explanations and facts stand on their own. Name the person for opinions, experiences, predictions, and claims others may dispute, and then only once per paragraph where possible. When something is theirs or happened to them, say so: "they lost their passport", not "a passport was lost".
- Quote a line when its wording is worth keeping, above all when it is funny, sharp, or personal. Quote whole sentences, sparingly, and not scattered words. Inside quotation marks, keep the speaker's words, cleaned of filler, or a faithful translation of them.
- Don't explain a joke, describe someone's tone, or comment on what they do.
- Never write "the video", "the transcript", "in this section", or "the speaker" when there is a name.`;

const DIALOGUE_VOICE = `Who says what:
- A name in front of a line says who speaks from there until the next name. The names were worked out with more of the conversation in view, so keep them, even when a line would also fit someone else.

Voice:
- Write an edited dialogue, the way a magazine prints an interview. Start every turn with the speaker's label in bold and a colon, exactly like **Label:**, and keep their first person, contractions, and way of talking, in clean written sentences.
- The first turn always has a label, and two turns in a row never have the same one. A long turn can run over several paragraphs.
- Let each turn say something. Drop turns that only repeat or confirm what was just said ("On a Sunday?" "On a Sunday."), reactions ("Right.", "Wow.", "Really?", laughter), and talk about the show itself. If a reaction asks for more, go on with the answer.
- Keep every real question, objection, disagreement, and joke that a reader can follow. Don't merge two questions that got separate answers.`;

const FORMAT_GUIDANCE: Record<Exclude<ArticleFormat, 'conversation'>, string> = {
  tutorial: `This is a tutorial:
- Address the reader as "you" and give instructions in the imperative.
- Explain causes and reasons in paragraphs. Use a numbered list only for actions the reader takes, in the order they are done, starting at 1 in each section. Each step is one action with what to watch out for and how to tell it worked, in three sentences at most.
- Diagnosis, background, alternatives, and when the method doesn't apply are not steps. Put them in paragraphs before or after the list.
- Only the first section lists materials, tools, amounts, and costs, for the whole job, as one bulleted list. In any other section, mention an item where it is used.
- Keep the maker's own mistakes and tips where they help, under their name.`,
  review: `This is a review:
- Keep every measurement, comparison, and condition of the test. Use a table when three or more things are compared on the same values.
- Lead each paragraph with the finding about the product, then the experience behind it.
- Separate what was measured from what the reviewer thinks of it, and say who the product is and isn't for when the reviewer does.`,
  story: `This is a story:
- Tell events in order, with dates, places, causes, and consequences. Keep scenes and telling details.
- When someone enters the story, say who they are. Say so when something is a theory and not established.`,
  news: `This is a roundup:
- Keep items apart. For each, say what happened, who is involved, the numbers, and what the presenter makes of it.`,
  explainer: `This is an explanation or argument:
- Follow the line of reasoning: the question, the evidence, each step, the objections, and the conclusion. Explain terms where they first come up.
- Use a list for real enumerations and a table for comparisons. Keep connected reasoning in paragraphs.`,
};

export interface SectionPart {
  index: number;
  blocks: readonly string[];
  before: readonly string[];
  after: readonly string[];
}

export const isDialogue = (plan: Pick<ArticlePlan, 'format' | 'speakers'>): boolean =>
  plan.format === 'conversation' && plan.speakers.length > 1;

const TURN = /^\*\*([^*\n]{1,60})[:：]\*\*\s*/;

/** Fix small slips of the model in a dialogue: a full-width colon after
 *  some labels, a turn that holds nothing but its label, and a label
 *  repeated while the same person goes on. */
export function cleanDialogue(body: string): string {
  let current: string | null = null;
  const paragraphs: string[] = [];
  for (const paragraph of body.trim().split(/\n{2,}/)) {
    const label = TURN.exec(paragraph)?.[1];
    const text = paragraph.replace(TURN, '');
    if (label != null && text === '') {
      continue;
    }
    paragraphs.push(label == null || label === current ? text : `**${label}:** ${text}`);
    current = label ?? current;
  }
  return paragraphs.join('\n\n');
}

/** A label that is still being written, with its bold not closed yet. */
const OPEN_LABEL = /(^|\n)\*\*[^*\n]*\*?$/;

/** The body as a section shows it, finished or still being written. */
export function cleanBody(plan: Pick<ArticlePlan, 'format' | 'speakers'>, body: string): string {
  const text = normalizeLlmJsonEscapes(body);
  return isDialogue(plan) ? cleanDialogue(text.replace(OPEN_LABEL, '')) : text.trim();
}

function describeSpeaker(speaker: ArticlePlan['speakers'][number]): string {
  const { name, label, pronoun, role } = speaker;
  return [
    `- ${name}: ${role}`,
    `label "${label}"`,
    ...(pronoun === '' ? [] : [`pronoun "${pronoun}"`]),
  ].join('; ');
}

function describeOpening(dialogue: boolean, index: number): string {
  if (index > 0) {
    return 'The reader has read the sections before yours. Continue from there: don’t introduce people or topics again, don’t open with a recap, and don’t open with a reply to something that was said there.';
  }
  return dialogue
    ? 'Open the article with one or two sentences in the third person, before the first turn, that give everyone’s full name and role and say what the conversation is about. Skip the welcome and introductions, and start with the first question or statement that has content.'
    : 'Open the article: in one or two sentences, say who is speaking and what it is about, then go into the content.';
}

function formatInstructions(plan: ArticlePlan): string {
  if (isDialogue(plan)) {
    return DIALOGUE_VOICE;
  }
  return plan.format === 'conversation'
    ? NARRATOR_VOICE
    : `${NARRATOR_VOICE}\n\n${FORMAT_GUIDANCE[plan.format]}`;
}

export function buildSectionPrompt(
  input: ArticleWorkflowInput,
  plan: ArticlePlan,
  { index, blocks, before, after }: SectionPart
): string {
  const dialogue = isDialogue(plan);
  return `${buildLanguageRule(input.language, input.sourceLanguage)}

You are writing section ${index + 1} of ${plan.sections.length} of an article that lets someone read a video in full detail instead of watching it. Other writers are writing the other sections right now from the same plan.

Detail:
- This is not a summary. Keep every idea, reason, example, story, number, name, caveat, and disagreement in your part of the transcript. Someone who reads the article should not miss anything by not watching.
- Leave out only what carries no content: filler, false starts, repetition, greetings, goodbyes, sponsor messages, requests to like or subscribe, remarks about recording or captions, sound notes such as [laughter], and asides that have nothing to do with the topic. Leave out jokes and callbacks that depend on something you left out, too, and say who a person is when they first come up. Don't mention that you left something out, not even a sponsor by name.
- When a speaker corrects a slip, give only the corrected version.
- Your brief says what to look for, but only your part of the transcript says what happened. If the brief mentions something that isn't in your part, leave it out.
- Don't add anything that isn't in the transcript: no facts, nothing a speaker didn't say, no reading of what a remark means, and no lesson at the end of a paragraph.
- Write years, prices, measurements, percentages, and numbers of 10 or more in digits, and smaller counts in words: "three cats", "85 seats".

${formatInstructions(plan)}

Shape:
- ${describeOpening(dialogue, index)}
- Write only what your part of the transcript covers. The text before and after it is written by others, so nothing from there may appear in yours, with one exception: a question belongs to the section that answers it. If your part opens with the answer to a question just before it, open with that question. If it ends with a question that is answered just after it, leave that question out.
- Don't write the section heading; it is added for you. Use ### subheadings only if your part has clearly separate topics, and never as the first line.
- Write GitHub Flavored Markdown with short paragraphs. No closing summary, and nothing before or after the article text.

Video title: ${input.videoTitle}
Channel: ${input.channelName}

People:
${plan.speakers.map(describeSpeaker).join('\n')}

Spelling to use: ${plan.names.join(', ')}

Money: ${plan.currency === '' ? 'nobody names a currency, so write amounts as bare numbers, without a symbol or a currency.' : `amounts are in ${plan.currency} unless your part says otherwise.`}

Outline:
${plan.sections.map((s, i) => `${i + 1}. ${s.heading}${i === index ? '   <-- your section' : ''}`).join('\n')}

Brief for your section: ${plan.sections[index].brief}

${before.length === 0 ? '' : `Just before your part, for context only:\n<before>\n${before.join('\n')}\n</before>\n\n`}Your part of the transcript:
<transcript>
${blocks.join('\n')}
</transcript>${after.length === 0 ? '' : `\n\nJust after your part, for context only:\n<after>\n${after.join('\n')}\n</after>`}`;
}
