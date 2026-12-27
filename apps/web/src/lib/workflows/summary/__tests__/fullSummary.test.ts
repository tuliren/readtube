import { type FullSummaryOutput, renderFullSummary } from '@/lib/workflows/summary/fullSummary';
import { readSummaryOutput, toSummaryObject } from '@/lib/workflows/summary/schema';

const POINTS = [
  { point: 'Start small.', support: 'The first shop had two tables.' },
  { point: 'Keep records.', support: 'A notebook caught the missing stock.' },
];

describe('renderFullSummary', () => {
  it.each<{ name: string; full: FullSummaryOutput; expected: string }>([
    {
      name: 'numbers and bolds the points under the opening',
      full: { layout: 'numbered', opening: 'Two lessons:', points: POINTS },
      expected:
        'Two lessons:\n\n1. **Start small.** The first shop had two tables.\n\n2. **Keep records.** A notebook caught the missing stock.',
    },
    {
      name: 'writes one plain paragraph per point and ignores the opening',
      full: { layout: 'paragraphs', opening: 'Unused.', points: POINTS },
      expected:
        'Start small. The first shop had two tables.\n\nKeep records. A notebook caught the missing stock.',
    },
    {
      name: 'puts a Chinese sentence mark outside the bold and adds no space',
      full: {
        layout: 'numbered',
        opening: '',
        points: [{ point: '从小处开始。', support: '第一家店只有两张桌子。' }],
      },
      expected: '1. **从小处开始**。第一家店只有两张桌子。',
    },
    {
      name: 'keeps a space before Latin text after a Chinese point',
      full: {
        layout: 'paragraphs',
        points: [{ point: '从小处开始。', support: 'Acme 只有两张桌子。' }],
      },
      expected: '从小处开始。 Acme 只有两张桌子。',
    },
    {
      name: 'keeps the space between Korean sentences',
      full: {
        layout: 'paragraphs',
        points: [{ point: '작게 시작한다.', support: '첫 가게에는 탁자가 두 개뿐이었다.' }],
      },
      expected: '작게 시작한다. 첫 가게에는 탁자가 두 개뿐이었다.',
    },
    {
      name: 'joins lines that would break out of the list and drops nested bold',
      full: {
        layout: 'numbered',
        points: [{ point: 'Start **small**.', support: 'One.\n\nTwo.' }],
      },
      expected: '1. **Start small.** One. Two.',
    },
    { name: 'renders nothing before the first point', full: { layout: 'numbered' }, expected: '' },
  ])('$name', ({ full, expected }) => {
    expect(renderFullSummary(full)).toBe(expected);
  });

  it('holds a point back until its support begins', () => {
    const points = [POINTS[0], { point: 'Keep rec' }];
    expect(renderFullSummary({ layout: 'paragraphs', points })).toBe(
      'Start small. The first shop had two tables.'
    );
  });
});

describe('readSummaryOutput', () => {
  it.each(['numbered', 'paragraphs'])('only ever appends as %s output streams in', (layout) => {
    const opening = '两条经验：';
    const points = [
      { point: '从小处开始。', support: ' 第一行\\n第二行。 ' },
      { point: 'Keep records.', support: 'A notebook. ' },
    ];
    const states: FullSummaryOutput[] = [{}, { layout }];
    for (let i = 0; i <= opening.length; i++) {
      states.push({ layout, opening: opening.slice(0, i) });
    }
    points.forEach(({ point, support }, index) => {
      const done = points.slice(0, index);
      for (let i = 0; i <= point.length; i++) {
        states.push({ layout, opening, points: [...done, { point: point.slice(0, i) }] });
      }
      for (let i = 0; i <= support.length; i++) {
        states.push({
          layout,
          opening,
          points: [...done, { point, support: support.slice(0, i) }],
        });
      }
    });

    let previous = '';
    for (const full of states) {
      const text = readSummaryOutput({ full }).full?.content ?? '';
      expect(text.startsWith(previous)).toBe(true);
      previous = text;
    }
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
