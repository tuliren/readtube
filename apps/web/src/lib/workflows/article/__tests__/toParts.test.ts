import { ARTICLE_PART_WORDS } from '@/constants';

import { toParts } from '../generateArticle';
import type { ArticleOverview } from '../plan';

const overview = (...starts: number[]): ArticleOverview => ({
  format: 'explainer',
  speakers: [],
  names: [],
  currency: '',
  parts: starts.map((firstBlock) => ({ firstBlock, topic: `Topic ${firstBlock}` })),
});

describe('toParts', () => {
  // Ten blocks that together hold four times the words of one part.
  const blocks = Array.from({ length: 10 }, () =>
    'word '.repeat((4 * ARTICLE_PART_WORDS) / 10).trim()
  );

  it.each([
    [
      'uses the parts of the overview',
      overview(0, 4),
      ['0-4 Topic 0', '4-7 Topic 4', '7-10 Topic 4'],
    ],
    ['cuts a part that is far too long', overview(0), ['0-5 Topic 0', '5-10 Topic 0']],
    ['covers the video when no part was found', overview(), ['0-5 ', '5-10 ']],
  ])('%s', (_name, given, expected) => {
    expect(toParts(given, blocks).map((p) => `${p.start}-${p.end} ${p.topic}`)).toEqual(expected);
  });
});
