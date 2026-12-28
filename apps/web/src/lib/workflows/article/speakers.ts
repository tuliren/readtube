import { z } from 'zod';

import { MAX_SPEAKER_PARTS, SPEAKER_CONTEXT_WORDS, SPEAKER_PART_WORDS } from '@/constants';
import { countWords } from '@/lib/format/wordCount';

import { type BlockRange, contextAround, splitByWords } from './blocks';
import { type ArticleOverview, numberedBlocks } from './plan';
import { streamWithGuards } from './streamWithGuards';
import type { ArticleWorkflowInput } from './types';

const SPEAKER_MARK = />>\s*/g;

/** Above this many words per ">>", some changes of speaker have no mark. */
const MAX_WORDS_PER_MARK = 150;

/** A short remark takes as much thought as a long turn, so in a quick
 *  exchange a call gets fewer words. */
const MIN_WORDS_PER_TURN = 40;

export const SPEAKERS_SCHEMA = z.object({
  turns: z.array(
    z.object({
      line: z.number().int().describe('Number of the line where this speaker starts.'),
      speaker: z.string().describe('Their label.'),
    })
  ),
});

export type SpeakerTurn = z.infer<typeof SPEAKERS_SCHEMA>['turns'][number];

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

/**
 * Works out who says lines `part.start` to `part.end`. It sees the lines
 * around them too: the next speaker often gives the last one away.
 *
 * It gets no notes on who said what from the overview. Those credit some
 * stories to the wrong person, and this call then repeats the mistake.
 */
export function buildSpeakersPrompt(
  input: ArticleWorkflowInput,
  overview: ArticleOverview,
  { lines, isMarked }: ReturnType<typeof toSpeakerLines>,
  part: BlockRange
): string {
  const texts = lines.map(({ text }) => text.replace(SPEAKER_MARK, ''));
  const { before, after } = contextAround(texts, part, SPEAKER_CONTEXT_WORDS);
  return `Below is a part of the transcript of a conversation, without names. Work out who says each line.

People:
${overview.speakers.map((s) => `- label "${s.label}": ${s.name}, ${s.role}`).join('\n')}

How to tell:
- A question is usually answered by the person it was put to, and somebody who is addressed or mentioned by name is not the one speaking.
- When someone tells a story, gives their experience, or refers to their job, place, or relatives, check it against who each person is and what they say about themselves elsewhere.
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

${numberedBlocks(texts, { start: before.start, end: after.end })}

Return the speakers of lines ${part.start} to ${part.end - 1}, in order: ${
    isMarked
      ? 'one entry for every line.'
      : `one entry for line ${part.start}, and one for every line where the speaker changes.`
  }`;
}

/** Who speaks in every block of the lines in `part`, or null for blocks
 *  before the first line the model named. */
export function speakersOfBlocks(
  blockCount: number,
  lines: readonly SpeakerLine[],
  part: BlockRange,
  turns: readonly SpeakerTurn[]
): (string | null)[] {
  const named = new Map(turns.map(({ line, speaker }) => [line, speaker]));
  let current: string | null = null;
  return lines.slice(part.start, part.end).flatMap((line, i) => {
    const index = part.start + i;
    current = named.get(index) ?? current;
    const end = lines[index + 1]?.firstBlock ?? blockCount;
    return Array.from({ length: end - line.firstBlock }, () => current);
  });
}

/** The blocks of `range` with "Name: " in front of the first one and
 *  wherever somebody else starts to speak. */
export function nameBlocks(
  blocks: readonly string[],
  speakers: readonly (string | null)[],
  { start, end }: BlockRange
): string[] {
  return blocks.slice(start, end).map((block, i) => {
    const text = block.replace(SPEAKER_MARK, '');
    const speaker = speakers[start + i];
    const isSame = i > 0 && speaker === speakers[start + i - 1];
    return speaker == null || isSame ? text : `${speaker}: ${text}`;
  });
}

export interface SpeakerNaming {
  /** The blocks of `range` with names, as soon as those are known. */
  read: (range: BlockRange) => Promise<string[]>;
  usages: () => Promise<unknown[]>;
}

/**
 * Start naming the speakers of the whole conversation, in parts that run
 * at the same time. A reader waits only for the parts it needs.
 */
export function startNamingSpeakers(
  input: ArticleWorkflowInput,
  overview: ArticleOverview,
  blocks: readonly string[],
  model?: string
): SpeakerNaming {
  const speakerLines = toSpeakerLines(blocks);
  const { lines } = speakerLines;
  const texts = lines.map((line) => line.text);
  // Captions without marks are not turns.
  const minWords = speakerLines.isMarked ? MIN_WORDS_PER_TURN : 0;
  const words = texts.reduce((sum, text) => sum + Math.max(minWords, countWords(text)), 0);
  const partWords = Math.max(SPEAKER_PART_WORDS, Math.ceil(words / MAX_SPEAKER_PARTS));
  const speakers: (string | null)[] = new Array(blocks.length).fill(null);
  const parts = splitByWords(texts, { start: 0, end: lines.length }, partWords, minWords).map(
    (part) => {
      const start = lines[part.start].firstBlock;
      const end = lines[part.end]?.firstBlock ?? blocks.length;
      const usage = streamWithGuards({
        label: `articleWorkflow:speakers[${part.start}]`,
        model,
        prompt: buildSpeakersPrompt(input, overview, speakerLines, part),
        schema: SPEAKERS_SCHEMA,
        reasoning: 'high',
      }).then(({ output, usage }) => {
        const found = speakersOfBlocks(blocks.length, lines, part, output.turns);
        speakers.splice(start, found.length, ...found);
        return usage;
      });
      // A failure reaches whoever waits for this part. Without a handler
      // here it would end the process if nobody does yet.
      usage.catch(() => {});
      return { start, end, usage };
    }
  );
  return {
    read: async (range) => {
      const needed = parts.filter((part) => part.start < range.end && part.end > range.start);
      await Promise.all(needed.map((part) => part.usage));
      return nameBlocks(blocks, speakers, range);
    },
    usages: () => Promise.all(parts.map((part) => part.usage)),
  };
}
