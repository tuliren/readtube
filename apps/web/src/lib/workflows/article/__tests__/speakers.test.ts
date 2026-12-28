import { nameBlocks, speakersOfBlocks, toSpeakerLines } from '../speakers';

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

describe('speakersOfBlocks', () => {
  // Lines: block 0 to 1, block 2 to 3, and block 4.
  const { lines } = toSpeakerLines(['Hello.', 'Welcome.', '>> Thanks.', 'Hi.', '>> So.']);

  it.each([
    [
      'every block of the whole conversation',
      { start: 0, end: 3 },
      [
        { line: 0, speaker: 'Ann' },
        { line: 1, speaker: 'Ben' },
        { line: 2, speaker: 'Ann' },
      ],
      ['Ann', 'Ann', 'Ben', 'Ben', 'Ann'],
    ],
    [
      'only its own part, and ignores lines outside it',
      { start: 1, end: 3 },
      [
        { line: 0, speaker: 'Ann' },
        { line: 1, speaker: 'Ben' },
        { line: 99, speaker: 'Nobody' },
      ],
      ['Ben', 'Ben', 'Ben'],
    ],
    [
      'nobody until the first line that was named',
      { start: 0, end: 2 },
      [{ line: 1, speaker: 'Ben' }],
      [null, null, 'Ben', 'Ben'],
    ],
  ])('names %s', (_name, part, turns, expected) => {
    expect(speakersOfBlocks(5, lines, part, turns)).toEqual(expected);
  });
});

describe('nameBlocks', () => {
  const blocks = ['Hello.', 'Welcome.', '>> Thanks.', 'Hi.', '>> So.'];
  const speakers = ['Ann', 'Ann', 'Ben', 'Ben', null];

  it.each([
    [
      'where somebody else starts to speak',
      { start: 0, end: 5 },
      ['Ann: Hello.', 'Welcome.', 'Ben: Thanks.', 'Hi.', 'So.'],
    ],
    ['in front of a range that starts inside a turn', { start: 3, end: 5 }, ['Ben: Hi.', 'So.']],
    ['nowhere in an empty range', { start: 2, end: 2 }, []],
  ])('puts names %s', (_name, range, expected) => {
    expect(nameBlocks(blocks, speakers, range)).toEqual(expected);
  });
});
