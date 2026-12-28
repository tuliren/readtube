import { z } from 'zod';

import { countWords } from '@/lib/format/wordCount';

import type { ArticlePlan } from './plan';
import { streamWithGuards } from './streamWithGuards';
import type { ArticleWorkflowInput } from './types';

const SPEAKER_MARK = />>\s*/g;

/** Above this many words per ">>", some changes of speaker have no mark. */
const MAX_WORDS_PER_MARK = 150;

const MIN_LINES_PER_SPEAKER_PART = 40;
const MAX_SPEAKER_PARTS = 4;

export const SPEAKERS_SCHEMA = z.object({
  turns: z.array(
    z.object({
      line: z.number().int().describe('Number of the line where this speaker starts.'),
      speaker: z.string().describe('Their label.'),
    })
  ),
});

export type SpeakerTurn = z.infer<typeof SPEAKERS_SCHEMA>['turns'][number];

export interface LineRange {
  start: number;
  end: number;
}

/** A stretch of blocks that is given one speaker. */
export interface SpeakerLine {
  firstBlock: number;
  text: string;
}

/**
 * The lines the model names a speaker for: everything between two ">>"
 * marks, or every single block when marks are missing or too rare to
 * trust.
 */
export function toSpeakerLines(blocks: readonly string[]): {
  lines: SpeakerLine[];
  isMarked: boolean;
} {
  const marks = blocks.filter((block) => block.startsWith('>>')).length;
  const isMarked = countWords(blocks.join(' ')) <= marks * MAX_WORDS_PER_MARK;
  const lines: SpeakerLine[] = [];
  blocks.forEach((block, firstBlock) => {
    const last = lines.at(-1);
    if (last == null || !isMarked || block.startsWith('>>')) {
      lines.push({ firstBlock, text: block });
    } else {
      last.text += ` ${block}`;
    }
  });
  return { lines, isMarked };
}

/** Split the lines among a few calls that run at the same time, because
 *  one call that reasons about a long conversation takes minutes. */
export function toSpeakerParts(lineCount: number): LineRange[] {
  const parts = Math.min(MAX_SPEAKER_PARTS, Math.ceil(lineCount / MIN_LINES_PER_SPEAKER_PART));
  const start = (part: number) => Math.round((part * lineCount) / parts);
  return Array.from({ length: parts }, (_, i) => ({ start: start(i), end: start(i + 1) }));
}

/** Works out who says each line of `part`. Every part sees the whole
 *  transcript: the line that gives a speaker away is often far from the
 *  one in doubt. The part comes last, so the calls share a cached prompt. */
export function buildSpeakersPrompt(
  input: ArticleWorkflowInput,
  plan: ArticlePlan,
  { lines, isMarked }: ReturnType<typeof toSpeakerLines>,
  { start, end }: LineRange
): string {
  return `Below is the transcript of a conversation, without names. Work out who says each line.

People:
${plan.speakers.map((s) => `- label "${s.label}": ${s.name}, ${s.role}. ${s.clues}`).join('\n')}

How to tell:
- A question is usually answered by the person it was put to, and somebody who is addressed or mentioned by name is not the one speaking.
- When someone tells a story, gives their experience, or refers to their job, place, or relatives, check it against the facts about each person. The clues above were collected in a first reading and can be wrong. The transcript decides.
- "We" in a story about work points to the person who did that work, not to someone who reports or asks about it.
- Read the lines after it too. The next speaker often says who just spoke, by name or with "she", "he", or "you", and people come back later to what they said.
- With more than two people, a short remark is not always the host's. Ask who would say it.
- A person can't answer themselves.

${
  isMarked
    ? 'Each line is one turn, so two lines in a row almost never have the same speaker.'
    : 'Lines are captions, so one person often speaks for many lines in a row, and a change can come at any line.'
}

Video title: ${input.videoTitle}
Channel: ${input.channelName}

Transcript in numbered lines:

${lines.map(({ text }, i) => `[${i}] ${text.replace(SPEAKER_MARK, '')}`).join('\n')}

Return the speakers of lines ${start} to ${end - 1}, in order: ${
    isMarked
      ? 'one entry for every line.'
      : `one entry for line ${start}, and one for every line where the speaker changes.`
  }`;
}

/** Put "Name: " in front of every block where somebody starts to speak. */
export function nameSpeakers(
  blocks: readonly string[],
  lines: readonly SpeakerLine[],
  turns: readonly SpeakerTurn[]
): string[] {
  const speakerAt = new Map(
    turns
      .filter(({ line }) => lines[line] != null)
      .map(({ line, speaker }) => [lines[line].firstBlock, speaker])
  );
  return blocks.map((block, i) => {
    const text = block.replace(SPEAKER_MARK, '');
    const speaker = speakerAt.get(i);
    return speaker == null ? text : `${speaker}: ${text}`;
  });
}

/** The blocks with the speakers' names in them. */
export async function findSpeakers(
  input: ArticleWorkflowInput,
  plan: ArticlePlan,
  blocks: readonly string[],
  model?: string
): Promise<{ named: string[]; usages: unknown[] }> {
  const speakerLines = toSpeakerLines(blocks);
  const parts = await Promise.all(
    toSpeakerParts(speakerLines.lines.length).map(async (part) => {
      const { output, usage } = await streamWithGuards({
        label: `articleWorkflow:speakers[${part.start}]`,
        model,
        prompt: buildSpeakersPrompt(input, plan, speakerLines, part),
        schema: SPEAKERS_SCHEMA,
        reasoning: 'high',
      });
      const turns = output.turns.filter((t) => t.line >= part.start && t.line < part.end);
      return { turns, usage };
    })
  );
  const turns = parts.flatMap((part) => part.turns);
  return {
    named: nameSpeakers(blocks, speakerLines.lines, turns),
    usages: parts.map((part) => part.usage),
  };
}
