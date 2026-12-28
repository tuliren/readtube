import { toPreview } from '../generateArticle';

describe('toPreview', () => {
  it.each([
    ['nothing yet', {}, { about: '', speakers: [] }],
    ['a sentence', { about: 'A talk' }, { about: 'A talk', speakers: [] }],
    [
      'a speaker without a role and one without a name',
      { about: 'A talk.', speakers: [{ name: 'Ann' }, {}] },
      { about: 'A talk.', speakers: [{ name: 'Ann', role: '' }] },
    ],
  ])('shows an overview with %s', (_name, overview, expected) => {
    expect(toPreview(overview)).toEqual(expected);
  });
});
