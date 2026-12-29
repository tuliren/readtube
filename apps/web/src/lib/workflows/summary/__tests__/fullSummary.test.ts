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
/** Cut at its `[highlights]`. */
const paragraph = (marked: string) => {
  const parts = marked.split(/[[\]]/);
  const rest = parts.pop();
  const segments = [];
  for (let i = 0; i < parts.length; i += 2) {
    segments.push({ text: parts[i], highlight: parts[i + 1] });
  }
  return { kind: 'paragraph', segments, rest };
};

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
      blocks: [paragraph('Shops [start small] and\n[keep records] early.'), paragraph('[Next].')],
      expected: 'Shops **start small** and **keep records** early.\n\n**Next**.',
    },
    {
      name: 'adds spaces the model left out around a highlight, except before punctuation',
      blocks: [paragraph('Shops[start small]and[keep records], early.')],
      expected: 'Shops **start small** and **keep records**, early.',
    },
    {
      name: 'keeps spaces and end punctuation out of the bold',
      blocks: [paragraph('Shops[ start small.]Then they grow.')],
      expected: 'Shops **start small**. Then they grow.',
    },
    {
      name: 'joins Chinese pieces without spaces',
      blocks: [paragraph('他认为[要从小处开始。]第一家店很小。')],
      expected: '他认为**要从小处开始**。第一家店很小。',
    },
    {
      name: 'drops bold the model wrote itself',
      blocks: [paragraph('**Shops** [**start small**] first.')],
      expected: 'Shops **start small** first.',
    },
    {
      name: 'holds a highlight back until the text after it begins',
      blocks: [{ kind: 'paragraph', segments: [{ text: 'Shops ', highlight: 'start sm' }] }],
      expected: 'Shops',
    },
    {
      name: 'mixes paragraphs and lists and restarts the numbering',
      blocks: [list([ITEMS[0]], 'One:'), paragraph('In [between].'), list([ITEMS[1]], 'Two:')],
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
    expect(renderFullSummary({ blocks })).toBe(expected);
  });
});

describe('buildFullSummarySchema', () => {
  it.each([
    { name: 'accepts a paragraph', block: paragraph('Some [text].'), valid: true },
    { name: 'rejects a paragraph without a highlight', block: paragraph('Text.'), valid: false },
    { name: 'accepts a list with items', block: list(ITEMS, 'Two lessons:'), valid: true },
    { name: 'rejects a list without items', block: list([], 'Two lessons:'), valid: false },
  ])('$name', ({ block, valid }) => {
    const schema = buildFullSummarySchema('');
    expect(schema.safeParse({ blocks: [block], hasLatex: false }).success).toBe(valid);
  });
});

describe('readSummaryOutput', () => {
  it('only ever appends as output streams in', () => {
    const segments = [
      { text: '第一段\\n', highlight: '有重点。' },
      { text: 'It has', highlight: 'two **points**, ' },
    ];
    const rest = 'and an end. ';
    const opening = '两条经验：';
    const items = [
      { point: '从小处开始。', support: ' 第一行\\n第二行。 ' },
      { point: 'Keep records.', support: 'A notebook. ' },
    ];
    const first = { kind: 'paragraph', segments, rest };
    const states: FullSummaryOutput[] = [{}, { blocks: [] }, { blocks: [{ kind: 'paragraph' }] }];
    segments.forEach(({ text, highlight }, index) => {
      const pushPartial = (segment: { text: string; highlight?: string }) =>
        states.push({
          blocks: [{ kind: 'paragraph', segments: [...segments.slice(0, index), segment] }],
        });
      for (let i = 0; i <= text.length; i++) {
        pushPartial({ text: text.slice(0, i) });
      }
      for (let i = 0; i <= highlight.length; i++) {
        pushPartial({ text, highlight: highlight.slice(0, i) });
      }
    });
    for (let i = 0; i <= rest.length; i++) {
      states.push({ blocks: [{ kind: 'paragraph', segments, rest: rest.slice(0, i) }] });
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
    expect(previous).toContain('第一段 **有重点**。It has **two points**, and an end.');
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
