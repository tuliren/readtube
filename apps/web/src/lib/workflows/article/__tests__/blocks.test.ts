import type { TranscriptSegment } from '@/lib/platforms/types';

import {
  contextAround,
  splitByWords,
  toBlocks,
  toRanges,
  withoutRepeatedHeadings,
} from '../blocks';

const segments = (...texts: string[]): TranscriptSegment[] =>
  texts.map((text, i) => ({ startMs: i * 1000, endMs: (i + 1) * 1000, text }));

describe('toBlocks', () => {
  it.each([
    [
      'joins captions into sentences',
      ['So the glue', 'let go. New glue sticks', 'to wood.'],
      ['So the glue let go.', 'New glue sticks to wood.'],
    ],
    [
      'joins Chinese captions into sentences without spaces',
      ['胶水已经', '失效了。新的胶', '水粘木头。'],
      ['胶水已经失效了。', '新的胶水粘木头。'],
    ],
    [
      'starts a new block at a speaker mark, also inside a caption',
      ['What did it cost? >> The number', 'was >> Straight in.'],
      ['What did it cost?', '>> The number was', '>> Straight in.'],
    ],
    [
      'keeps a closing quotation mark with its sentence',
      ['He said, “It works.” Then', 'he left.', '他说：“可以。”然后走了。'],
      ['He said, “It works.”', 'Then he left.', '他说：“可以。”', '然后走了。'],
    ],
    [
      'does not cut inside numbers',
      ['It costs 2.5 million a year.'],
      ['It costs 2.5 million a year.'],
    ],
    ['drops empty captions', ['', '  ', 'One.'], ['One.']],
  ])('%s', (_name, captions, expected) => {
    expect(toBlocks(segments(...captions))).toEqual(expected);
  });

  it('keeps caption lines when there is no punctuation', () => {
    const captions = Array.from({ length: 20 }, (_, i) => `these are the words of line ${i}`);
    expect(toBlocks(segments(...captions))).toEqual(captions);
  });

  it('has no blocks without text', () => {
    expect(toBlocks([])).toEqual([]);
  });
});

describe('toRanges', () => {
  it.each([
    ['ordered starts', [0, 4, 7], ['0-4', '4-7', '7-10']],
    ['a first section that starts late', [2, 5], ['0-5', '5-10']],
    ['unordered and repeated starts', [5, 0, 5], ['0-5', '5-10']],
    ['starts outside the transcript', [-1, 0, 6, 10, 99], ['0-6', '6-10']],
    ['no sections', [], []],
  ])('covers every block once with %s', (_name, starts, expected) => {
    const ranges = toRanges(
      starts.map((firstBlock) => ({ firstBlock })),
      10
    );
    expect(ranges.map(({ start, end }) => `${start}-${end}`)).toEqual(expected);
  });
});

describe('splitByWords', () => {
  const blocks = Array.from({ length: 10 }, () => 'one two');

  it.each([
    ['keeps a short range whole', { start: 0, end: 10 }, 20, ['0-10']],
    ['cuts a long range into even pieces', { start: 0, end: 10 }, 8, ['0-4', '4-7', '7-10']],
    ['stays inside the range', { start: 4, end: 8 }, 4, ['4-6', '6-8']],
    ['never cuts a block', { start: 0, end: 2 }, 1, ['0-1', '1-2']],
  ])('%s', (_name, range, maxWords, expected) => {
    const pieces = splitByWords(blocks, range, maxWords);
    expect(pieces.map(({ start, end }) => `${start}-${end}`)).toEqual(expected);
  });
});

describe('splitByWords with short blocks', () => {
  it('counts each of them as the given minimum', () => {
    const pieces = splitByWords(['yes', 'no', 'one two three four'], { start: 0, end: 3 }, 4, 4);
    expect(pieces).toHaveLength(3);
  });
});

describe('withoutRepeatedHeadings', () => {
  it('keeps the first of several neighbours with the same heading', () => {
    const sections = ['A', 'A', 'B', 'A'].map((heading, firstBlock) => ({ heading, firstBlock }));
    expect(withoutRepeatedHeadings(sections).map((s) => s.firstBlock)).toEqual([0, 2, 3]);
  });
});

describe('contextAround', () => {
  const blocks = ['a a a', 'b b b', 'c c c', 'd d d', 'e e e'];

  it.each([
    ['enough neighbours on both sides', { start: 2, end: 3 }, 4, '0-2', '3-5'],
    ['only the nearest neighbours', { start: 2, end: 3 }, 2, '1-2', '3-4'],
    ['nothing beyond the ends', { start: 0, end: 5 }, 4, '0-0', '5-5'],
  ])('gives %s', (_name, range, words, before, after) => {
    const context = contextAround(blocks, range, words);
    expect(`${context.before.start}-${context.before.end}`).toBe(before);
    expect(`${context.after.start}-${context.after.end}`).toBe(after);
  });
});
