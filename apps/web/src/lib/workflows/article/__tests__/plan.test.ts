import { ARTICLE_SECTION_WORDS } from '@/constants';

import { buildOutlinePrompt, joinOutlines } from '../plan';
import type { ArticleWorkflowInput } from '../types';

const input = {
  videoTitle: 'Title',
  channelName: 'Channel',
  language: 'en',
} as ArticleWorkflowInput;
const blocks = ['Block zero.', 'Block one.', 'Block two.'];

const FIRST = 'The first section starts at block';
const OPENS_LATER = 'leave the rest of that to the section before';
const NOT_AFTER = 'The text after your part belongs to others';

describe('buildOutlinePrompt', () => {
  const parts = [0, 1, 2].map((start) => ({ start, end: start + 1 }));

  it.each([
    ['the only part', [{ start: 0, end: 3 }], 0, [FIRST], [OPENS_LATER, NOT_AFTER, 'context only']],
    ['the first part', parts, 0, [FIRST, NOT_AFTER, 'Just after'], [OPENS_LATER, 'Just before']],
    ['a middle part', parts, 1, [OPENS_LATER, NOT_AFTER, 'Just before', 'Just after'], [FIRST]],
    ['the last part', parts, 2, [OPENS_LATER, 'Just before'], [FIRST, NOT_AFTER, 'Just after']],
  ])('tells %s where its sections begin and end', (_name, given, index, present, absent) => {
    const prompt = buildOutlinePrompt(input, blocks, given, index);
    present.forEach((text) => expect(prompt).toContain(text));
    absent.forEach((text) => expect(prompt).not.toContain(text));
  });
});

describe('joinOutlines', () => {
  // Two parts of four blocks, each block a third of a section.
  const text = Array.from({ length: 8 }, () => 'word '.repeat(ARTICLE_SECTION_WORDS / 3).trim());
  const parts = [
    { start: 0, end: 4 },
    { start: 4, end: 8 },
  ];
  const outline = (...sections: [number, string][]) => ({
    sections: sections.map(([firstBlock, heading]) => ({ firstBlock, heading, brief: '' })),
  });
  const short = text.with(3, 'A few words.');

  it.each([
    [
      'keeps sections of a fair length',
      text,
      [
        [0, 'A'],
        [3, 'B'],
      ],
      [[4, 'C']],
      ['0 A', '3 B', '4 C'],
    ],
    [
      'gives a short last section to the next one',
      short,
      [
        [0, 'A'],
        [3, 'B'],
      ],
      [[4, 'C']],
      ['0 A', '3 C'],
    ],
    [
      'keeps a last section that runs on',
      short,
      [
        [0, 'A'],
        [3, 'B'],
      ],
      [[6, 'C']],
      ['0 A', '3 B', '6 C'],
    ],
    [
      'keeps a last section when nothing new follows',
      short,
      [
        [0, 'A'],
        [3, 'B'],
      ],
      [],
      ['0 A', '3 B'],
    ],
    [
      'drops a section that starts in another part',
      text,
      [
        [0, 'A'],
        [5, 'B'],
      ],
      [[4, 'C']],
      ['0 A', '4 C'],
    ],
  ] as [string, string[], [number, string][], [number, string][], string[]][])(
    '%s',
    (_name, given, first, second, expected) => {
      const joined = joinOutlines(given, parts, [outline(...first), outline(...second)]);
      expect(joined.map((s) => `${s.firstBlock} ${s.heading}`)).toEqual(expected);
    }
  );
});
