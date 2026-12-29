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
const paragraph = (text: string, ...highlights: string[]) => ({
  kind: 'paragraph',
  text,
  highlights,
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
      name: 'writes each paragraph block as one paragraph with its highlights in bold',
      blocks: [
        paragraph('Shops start small.\nThey keep records.', 'keep records', 'start small'),
        paragraph('Next.', 'Next'),
      ],
      expected: 'Shops **start small**. They **keep records**.\n\n**Next**.',
    },
    {
      name: 'keeps end punctuation out of the bold',
      blocks: [paragraph('他认为要从小处开始。第一家店很小。', '要从小处开始。')],
      expected: '他认为**要从小处开始**。第一家店很小。',
    },
    {
      name: 'finds a highlight whose capitals and quotes differ from the text',
      blocks: [paragraph('The owner’s first shop was small.', "the owner's first shop")],
      expected: '**The owner’s first shop** was small.',
    },
    {
      name: 'bolds the closest clause when a highlight rewords the text',
      blocks: [
        paragraph(
          'He tried it, but a big launch does not prove that people want it, he says.',
          'a launch does not prove that people want it'
        ),
        paragraph('他试过，但大规模发布并不能证明用户真的需要它，他说。', '发布不能证明用户需要它'),
      ],
      expected:
        'He tried it, **but a big launch does not prove that people want it**, he says.\n\n他试过，**但大规模发布并不能证明用户真的需要它**，他说。',
    },
    {
      name: 'ignores a highlight the text lacks or that overlaps another',
      blocks: [paragraph('Shops start small.', 'grow fast', 'Shops start', 'start small')],
      expected: '**Shops start** small.',
    },
    {
      name: 'drops bold the model wrote itself',
      blocks: [paragraph('**Shops** start **small**.', 'start **small**')],
      expected: 'Shops **start small**.',
    },
    {
      name: 'mixes paragraphs and lists and restarts the numbering',
      blocks: [
        list([ITEMS[0]], 'One:'),
        paragraph('In between.', 'between'),
        list([ITEMS[1]], 'Two:'),
      ],
      expected:
        'One:\n\n1. **Start small.** The first shop had two tables.\n\nIn **between**.\n\nTwo:\n\n1. **Keep records.** A notebook caught the missing stock.',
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
    { name: 'renders nothing before the kind is known', blocks: [{}], expected: '' },
    { name: 'renders nothing before the first block', blocks: undefined, expected: '' },
  ])('$name', ({ blocks, expected }) => {
    expect(renderFullSummary({ blocks, hasLatex: false })).toBe(expected);
  });

  it('adds the bold of a paragraph once the model has moved on from it', () => {
    const block = paragraph('Shops start small.', 'start small');
    expect(renderFullSummary({ blocks: [block] })).toBe('Shops start small.');
    expect(renderFullSummary({ blocks: [block, {}] })).toBe('Shops **start small**.');
  });
});

describe('buildFullSummarySchema', () => {
  it.each([
    { name: 'accepts a paragraph', block: paragraph('Some text.', 'text'), valid: true },
    { name: 'rejects a paragraph without a highlight', block: paragraph('Text.'), valid: false },
    { name: 'accepts a list with items', block: list(ITEMS, 'Two lessons:'), valid: true },
    { name: 'rejects a list without items', block: list([], 'Two lessons:'), valid: false },
  ])('$name', ({ block, valid }) => {
    const schema = buildFullSummarySchema('');
    expect(schema.safeParse({ blocks: [block], hasLatex: false }).success).toBe(valid);
  });
});

describe('readSummaryOutput', () => {
  it('only ever appends as output streams in, apart from bold', () => {
    const prose = '第一段**有重点。**\\n还是第一段。 ';
    const highlight = '有重点。';
    const opening = '两条经验：';
    const items = [
      { point: '从小处开始。', support: ' 第一行\\n第二行。 ' },
      { point: 'Keep records.', support: 'A notebook. ' },
    ];
    const first = paragraph(prose, highlight);
    const states: FullSummaryOutput[] = [{}, { blocks: [] }, { blocks: [{ kind: 'paragraph' }] }];
    for (let i = 0; i <= prose.length; i++) {
      states.push({ blocks: [{ kind: 'paragraph', text: prose.slice(0, i) }] });
    }
    for (let i = 0; i <= highlight.length; i++) {
      states.push({ blocks: [paragraph(prose, highlight.slice(0, i))] });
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

    const plain = (text: string) => text.replace('**有重点**', '有重点');
    let previous = '';
    for (const full of states) {
      const text = readSummaryOutput({ full }).full?.content ?? '';
      expect(plain(text).startsWith(plain(previous))).toBe(true);
      previous = text;
    }
    expect(previous).toContain('第一段**有重点**。 还是第一段。');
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
