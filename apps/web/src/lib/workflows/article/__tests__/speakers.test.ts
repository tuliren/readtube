import { nameSpeakers, toSpeakerLines, toSpeakerParts } from '../speakers';

describe('toSpeakerLines', () => {
  it('joins the sentences between two speaker marks', () => {
    const { lines, isMarked } = toSpeakerLines(['Hello.', 'Welcome.', '>> Thanks.', 'Hi.']);
    expect(isMarked).toBe(true);
    expect(lines).toEqual([
      { firstBlock: 0, text: 'Hello. Welcome.' },
      { firstBlock: 2, text: '>> Thanks. Hi.' },
    ]);
  });

  it.each([
    ['there are no marks', ['Hello.', 'Thanks.']],
    ['marks are too rare to trust', ['>> Hello.', 'word '.repeat(400).trim()]],
  ])('keeps every block when %s', (_name, blocks) => {
    const { lines, isMarked } = toSpeakerLines(blocks);
    expect(isMarked).toBe(false);
    expect(lines.map((line) => line.text)).toEqual(blocks);
  });
});

describe('toSpeakerParts', () => {
  it.each([
    [1, ['0-1']],
    [40, ['0-40']],
    [100, ['0-33', '33-67', '67-100']],
    [1000, ['0-250', '250-500', '500-750', '750-1000']],
  ])('splits %i lines into parts that cover each line once', (count, expected) => {
    expect(toSpeakerParts(count).map(({ start, end }) => `${start}-${end}`)).toEqual(expected);
  });
});

describe('nameSpeakers', () => {
  it('puts names where speakers start and removes the marks', () => {
    const blocks = ['Hello.', 'Welcome.', '>> Thanks.', 'Hi.', '>> So.'];
    const { lines } = toSpeakerLines(blocks);
    const turns = [
      { line: 0, speaker: 'Ann' },
      { line: 1, speaker: 'Ben' },
      { line: 2, speaker: 'Ann' },
      { line: 99, speaker: 'Nobody' },
    ];
    expect(nameSpeakers(blocks, lines, turns)).toEqual([
      'Ann: Hello.',
      'Welcome.',
      'Ben: Thanks.',
      'Hi.',
      'Ann: So.',
    ]);
  });
});
