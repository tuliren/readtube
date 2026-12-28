import type { TranscriptSegment } from '@/lib/platforms/types';

/** Real captions break every few words, in the middle of sentences. */
const WORDS_PER_LINE = 8;
const CJK_CHARS_PER_LINE = 16;

const CJK = /[\u3400-\u9fff]/;

function splitLine(line: string): string[] {
  if (CJK.test(line)) {
    return line.match(new RegExp(`.{1,${CJK_CHARS_PER_LINE}}`, 'gu')) ?? [];
  }
  const words = line.split(/\s+/);
  const lines: string[] = [];
  for (let i = 0; i < words.length; i += WORDS_PER_LINE) {
    lines.push(words.slice(i, i + WORDS_PER_LINE).join(' '));
  }
  return lines;
}

/** Cut a transcript into caption-sized segments spread evenly over the
 *  video, so the pipeline sees what it gets from a platform. */
export function toCaptionSegments(
  transcript: string,
  durationMinutes: number
): TranscriptSegment[] {
  const texts = transcript
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .flatMap(splitLine);
  const segmentMs = (durationMinutes * 60_000) / texts.length;
  return texts.map((text, i) => ({
    startMs: Math.round(i * segmentMs),
    endMs: Math.round((i + 1) * segmentMs),
    text,
  }));
}
