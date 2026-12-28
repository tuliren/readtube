import { countWords } from '@/lib/format/wordCount';
import type { TranscriptSegment } from '@/lib/platforms/types';

/** Before a ">>" speaker mark, and after the end of a sentence. */
const BREAKS = /(?=>>)|(?<=[.!?…]["”’)]?)\s+|(?<=[。！？][”’」』）]?)(?![”’」』）])/;
const SENTENCE_END = /[.!?…。！？]["”’)」』）]?$/;
const CJK_EDGE = /[\u3400-\u9fff，、；：]/;

/** Transcripts with fewer sentence ends than this have no real punctuation. */
const MAX_WORDS_PER_SENTENCE = 60;

function join(a: string, b: string): string {
  return CJK_EDGE.test(a.slice(-1)) && CJK_EDGE.test(b[0]) ? a + b : `${a} ${b}`;
}

/**
 * Cut the transcript into the small numbered pieces that the planner and
 * the writers point at: whole sentences where it has punctuation, caption
 * lines where it doesn't. A ">>" speaker mark always starts a new one.
 */
export function toBlocks(segments: readonly TranscriptSegment[]): string[] {
  const pieces = segments
    .flatMap((segment) => segment.text.split(BREAKS))
    .map((piece) => piece.trim())
    .filter((piece) => piece.length > 0);
  const sentences = pieces.filter((piece) => SENTENCE_END.test(piece)).length;
  const isPunctuated = countWords(pieces.join(' ')) <= sentences * MAX_WORDS_PER_SENTENCE;

  const blocks: string[] = [];
  for (const piece of pieces) {
    const last = blocks.at(-1);
    if (last == null || !isPunctuated || SENTENCE_END.test(last) || piece.startsWith('>>')) {
      blocks.push(piece);
    } else {
      blocks[blocks.length - 1] = join(last, piece);
    }
  }
  return blocks;
}

/** Blocks from `start` up to, but not including, `end`. */
export interface BlockRange {
  start: number;
  end: number;
}

/**
 * Turn the starts a model returned into block ranges that cover the
 * whole transcript exactly once, whatever it returned: starts are
 * sorted, duplicates and impossible ones dropped, and the first range
 * always begins at block 0.
 */
export function toRanges<T extends { firstBlock: number }>(
  items: readonly T[],
  blockCount: number
): (BlockRange & { item: T })[] {
  const sorted = items
    .filter((s) => s.firstBlock >= 0 && s.firstBlock < blockCount)
    .sort((a, b) => a.firstBlock - b.firstBlock)
    .filter((s, i, all) => i === 0 || s.firstBlock !== all[i - 1].firstBlock);
  return sorted.map((item, i) => ({
    item,
    start: i === 0 ? 0 : item.firstBlock,
    end: i === sorted.length - 1 ? blockCount : sorted[i + 1].firstBlock,
  }));
}

/** Join neighbouring sections that were given the same heading. */
export const withoutRepeatedHeadings = <T extends { heading: string }>(
  sections: readonly T[]
): T[] => sections.filter((s, i) => s.heading !== sections[i - 1]?.heading);

/**
 * Cut `range` into pieces of about the same number of words, as few as
 * keep each one near `maxWords`. A block counts as at least
 * `minBlockWords`.
 */
export function splitByWords(
  blocks: readonly string[],
  range: BlockRange,
  maxWords: number,
  minBlockWords = 0
): BlockRange[] {
  const counts = blocks
    .slice(range.start, range.end)
    .map((block) => Math.max(minBlockWords, countWords(block)));
  const total = counts.reduce((sum, count) => sum + count, 0);
  const pieces = Math.max(1, Math.ceil(total / maxWords));
  const starts = [range.start];
  let sum = 0;
  counts.forEach((count, i) => {
    if (i > 0 && sum >= (starts.length * total) / pieces) {
      starts.push(range.start + i);
    }
    sum += count;
  });
  return starts.map((start, i) => ({ start, end: starts[i + 1] ?? range.end }));
}

/** The blocks next to `range` that hold at least `words` words, or all. */
export function contextAround(
  blocks: readonly string[],
  { start, end }: BlockRange,
  words: number
): { before: BlockRange; after: BlockRange } {
  const reach = (from: number, step: 1 | -1): number => {
    let sum = 0;
    let i = from;
    while (blocks[i] != null && sum < words) {
      sum += countWords(blocks[i]);
      i += step;
    }
    return i;
  };
  return {
    before: { start: reach(start - 1, -1) + 1, end: start },
    after: { start: end, end: reach(end, 1) },
  };
}
