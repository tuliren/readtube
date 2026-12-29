import {
  type FullSummaryOutput,
  buildFullSummarySchema,
  renderFullSummary,
} from '@/lib/workflows/summary/fullSummary';
import { readSummaryOutput, toSummaryObject } from '@/lib/workflows/summary/schema';

const ITEMS = [
  { point: 'Start small.', support: 'The first shop had two tables.' },
  { point: 'Keep records.', support: 'A notebook caught the missing stock.' },
];

const list = (items: { point: string; support?: string }[], text = '') => ({
  kind: 'list',
  text,
  items,
});
const paragraph = (text: string, highlights: string[] = []) => ({
  kind: 'paragraph',
  highlights,
  text,
});

describe('renderFullSummary', () => {
  it.each<{ name: string; blocks: FullSummaryOutput['blocks']; expected: string }>([
    {
      name: 'numbers and bolds list items under their opening',
      blocks: [list(ITEMS, 'Two lessons:')],
      expected:
        'Two lessons:\n\n1. **Start small.** The first shop had two tables.\n\n2. **Keep records.** A notebook caught the missing stock.',
    },
    {
      name: 'writes each paragraph block as one paragraph',
      blocks: [paragraph('First line.\nSecond line.'), paragraph('Next.')],
      expected: 'First line. Second line.\n\nNext.',
    },
    {
      name: 'mixes paragraphs and lists and restarts the numbering',
      blocks: [list([ITEMS[0]], 'One:'), paragraph('In between.'), list([ITEMS[1]], 'Two:')],
      expected:
        'One:\n\n1. **Start small.** The first shop had two tables.\n\nIn between.\n\nTwo:\n\n1. **Keep records.** A notebook caught the missing stock.',
    },
    {
      name: 'puts a Chinese sentence mark outside the bold and adds no space',
      blocks: [list([{ point: '从小处开始。', support: '第一家店只有两张桌子。' }])],
      expected: '1. **从小处开始**。第一家店只有两张桌子。',
    },
    {
      name: 'adds no space between a Chinese point and Latin text',
      blocks: [list([{ point: '从小处开始。', support: 'Acme 只有两张桌子。' }])],
      expected: '1. **从小处开始**。Acme 只有两张桌子。',
    },
    {
      name: 'keeps the space between Korean sentences',
      blocks: [list([{ point: '작게 시작한다.', support: '첫 가게에는 탁자가 두 개뿐이었다.' }])],
      expected: '1. **작게 시작한다.** 첫 가게에는 탁자가 두 개뿐이었다.',
    },
    {
      name: 'joins lines that would break out of the list and drops nested bold',
      blocks: [list([{ point: 'Start **small**.', support: 'One.\n\nTwo.' }])],
      expected: '1. **Start small.** One. Two.',
    },
    {
      name: 'holds a list item back until its support begins',
      blocks: [list([ITEMS[0], { point: 'Keep rec' }])],
      expected: '1. **Start small.** The first shop had two tables.',
    },
    {
      name: 'bolds the highlights in a paragraph once each, in text order',
      blocks: [
        paragraph('Shops start small and keep records. They start small.', [
          'keep records',
          'start small',
        ]),
      ],
      expected: 'Shops **start small** and **keep records**. They start small.',
    },
    {
      name: 'keeps end punctuation out of a highlight',
      blocks: [paragraph('他认为要从小处开始。第一家店很小。', ['要从小处开始。'])],
      expected: '他认为**要从小处开始**。第一家店很小。',
    },
    {
      name: 'ignores highlights the text lacks and ones inside another',
      blocks: [paragraph('Shops start small.', ['grow fast', 'small', 'start small'])],
      expected: 'Shops **start small**.',
    },
    {
      name: 'drops bold the model wrote itself',
      blocks: [paragraph('Shops **start small**.', ['Shops start'])],
      expected: '**Shops start** small.',
    },
    {
      name: 'holds back text that may become a highlight',
      blocks: [paragraph('Shops start sm', ['start small'])],
      expected: 'Shops',
    },
    {
      name: 'releases held text when the paragraph ends',
      blocks: [paragraph('Shops start', ['start small']), paragraph('Next.')],
      expected: 'Shops start\n\nNext.',
    },
    { name: 'renders nothing before the kind is known', blocks: [{}], expected: '' },
    { name: 'renders nothing before the first block', blocks: undefined, expected: '' },
  ])('$name', ({ blocks, expected }) => {
    expect(renderFullSummary({ blocks })).toBe(expected);
  });
});

describe('buildFullSummarySchema', () => {
  it.each([
    { name: 'accepts a paragraph', block: paragraph('Text.', ['Text']), valid: true },
    { name: 'rejects a paragraph without highlights', block: paragraph('Text.'), valid: false },
    { name: 'accepts a list with items', block: list(ITEMS, 'Two lessons:'), valid: true },
    { name: 'rejects a list without items', block: list([], 'Two lessons:'), valid: false },
  ])('$name', ({ block, valid }) => {
    const schema = buildFullSummarySchema('');
    expect(schema.safeParse({ blocks: [block], hasLatex: false }).success).toBe(valid);
  });
});

describe('readSummaryOutput', () => {
  it('only ever appends as output streams in', () => {
    const prose = '第一段有重点。\\n还是第一段的重点，没有结束。 ';
    const highlights = ['第一段的重点', '有重点。', '重点没有'];
    const opening = '两条经验：';
    const items = [
      { point: '从小处开始。', support: ' 第一行\\n第二行。 ' },
      { point: 'Keep records.', support: 'A notebook. ' },
    ];
    const first = paragraph(prose, highlights);
    const states: FullSummaryOutput[] = [{}, { blocks: [] }, { blocks: [{ kind: 'paragraph' }] }];
    for (let i = 0; i <= prose.length; i++) {
      states.push({ blocks: [paragraph(prose.slice(0, i), highlights)] });
    }
    for (let i = 0; i <= opening.length; i++) {
      states.push({ blocks: [first, { kind: 'list', text: opening.slice(0, i) }] });
    }
    items.forEach(({ point, support }, index) => {
      const done = items.slice(0, index);
      for (let i = 0; i <= point.length; i++) {
        states.push({ blocks: [first, list([...done, { point: point.slice(0, i) }], opening)] });
      }
      for (let i = 0; i <= support.length; i++) {
        states.push({
          blocks: [first, list([...done, { point, support: support.slice(0, i) }], opening)],
        });
      }
    });

    let previous = '';
    for (const full of states) {
      const text = readSummaryOutput({ full }).full?.content ?? '';
      expect(text.startsWith(previous)).toBe(true);
      previous = text;
    }
    expect(previous).toContain('第一段**有重点**。 还是**第一段的重点**，没有结束。');
    expect(previous).toContain('第一行 第二行。');
    expect(previous).toContain('A notebook.');
  });

  it('leaves out fields that were not generated', () => {
    expect(toSummaryObject({ short: { content: 'a\\nb', hasLatex: false } })).toEqual({
      headline: undefined,
      full: undefined,
      short: { content: 'a\nb', hasLatex: false },
    });
  });
});
