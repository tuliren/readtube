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

/**
 * Turn the planner's section starts into block ranges that cover the
 * whole transcript exactly once, whatever the model returned: starts are
 * sorted, duplicates and impossible ones dropped, and the first section
 * always begins at block 0.
 */
export function toRanges<T extends { firstBlock: number }>(
  sections: readonly T[],
  blockCount: number
): { section: T; start: number; end: number }[] {
  const sorted = sections
    .filter((s) => s.firstBlock >= 0 && s.firstBlock < blockCount)
    .sort((a, b) => a.firstBlock - b.firstBlock)
    .filter((s, i, all) => i === 0 || s.firstBlock !== all[i - 1].firstBlock);
  return sorted.map((section, i) => ({
    section,
    start: i === 0 ? 0 : section.firstBlock,
    end: i === sorted.length - 1 ? blockCount : sorted[i + 1].firstBlock,
  }));
}

/** Blocks next to a section that hold at least `words` words, or all. */
export function contextAround(
  blocks: readonly string[],
  { start, end }: { start: number; end: number },
  words: number
): { before: string[]; after: string[] } {
  const take = (candidates: string[]): string[] => {
    let sum = 0;
    const count = candidates.findIndex((block) => (sum += countWords(block)) >= words);
    return count === -1 ? candidates : candidates.slice(0, count + 1);
  };
  return {
    before: take(blocks.slice(0, start).reverse()).reverse(),
    after: take(blocks.slice(end)),
  };
}
