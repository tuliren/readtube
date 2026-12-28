import type { ArticlePlan } from '../plan';
import { buildSectionPrompt, cleanBody, cleanDialogue, isDialogue } from '../section';

const speaker = (label: string) => ({
  name: `${label} Example`,
  label,
  pronoun: '',
  role: 'guest',
});

const plan = (format: ArticlePlan['format'], ...labels: string[]): ArticlePlan => ({
  about: '',
  format,
  speakers: labels.map(speaker),
  names: [],
  currency: '',
  sections: [
    { firstBlock: 0, heading: 'First topic', brief: 'First brief.' },
    { firstBlock: 1, heading: 'Second topic', brief: 'Second brief.' },
  ],
});

describe('isDialogue', () => {
  it.each([
    ['a conversation of two', plan('conversation', 'Ann', 'Ben'), true],
    ['a conversation with one voice', plan('conversation', 'Ann'), false],
    ['a tutorial with two people', plan('tutorial', 'Ann', 'Ben'), false],
  ])('is decided for %s', (_name, value, expected) => {
    expect(isDialogue(value)).toBe(expected);
  });
});

describe('cleanDialogue', () => {
  it.each([
    ['uses one kind of colon', '**安：** 你好。\n\n**本:** 好。', '**安:** 你好。\n\n**本:** 好。'],
    [
      'drops an empty turn',
      '**Ann:** Hi.\n\n**Ben:**\n\n**Cy:** So.',
      '**Ann:** Hi.\n\n**Cy:** So.',
    ],
    ['drops an empty last turn', '**Ann:** Hi.\n\n**Ben:**', '**Ann:** Hi.'],
    [
      'joins turns of the same speaker',
      '**Ann:** Hi.\n\n**Ann:** So.\n\nThen.\n\n**Ben:** Yes.',
      '**Ann:** Hi.\n\nSo.\n\nThen.\n\n**Ben:** Yes.',
    ],
    [
      'keeps an opening without a label',
      'Two people talk.\n\n**Ann:** Hi.',
      'Two people talk.\n\n**Ann:** Hi.',
    ],
    ['keeps bold text', 'It is **big:** very.', 'It is **big:** very.'],
  ])('%s', (_name, body, expected) => {
    expect(cleanDialogue(body)).toBe(expected);
  });
});

describe('cleanBody', () => {
  const dialogue = plan('conversation', 'Ann', 'Ben');
  it.each([
    ['a label that has just begun', dialogue, '**Ann:** Hi.\n\n**Be', '**Ann:** Hi.'],
    ['a label with half of its end', dialogue, '**Ann:** Hi.\n\n**Ben:*', '**Ann:** Hi.'],
    ['nothing in a finished turn', dialogue, '**Ann:** Hi.', '**Ann:** Hi.'],
    ['nothing outside a dialogue', plan('explainer', 'Ann'), 'So.\n\n**Be', 'So.\n\n**Be'],
  ])('leaves out %s', (_name, given, body, expected) => {
    expect(cleanBody(given, body)).toBe(expected);
  });
});

describe('buildSectionPrompt', () => {
  const input = {
    videoTitle: 'Title',
    channelName: 'Channel',
    language: null,
    sourceLanguage: 'en',
    segments: [],
  } as unknown as Parameters<typeof buildSectionPrompt>[0];
  const part = { index: 1, blocks: ['Own text.'], before: ['Earlier text.'], after: [] };

  it.each([
    ['conversation', 'edited dialogue'],
    ['tutorial', 'This is a tutorial'],
    ['review', 'This is a review'],
  ] as const)('asks for the voice of a %s', (format, expected) => {
    expect(buildSectionPrompt(input, plan(format, 'Ann', 'Ben'), part)).toContain(expected);
  });

  it.each([
    ['', 'nobody names a currency'],
    ['tessels', 'amounts are in tessels'],
  ])('says which currency amounts are in: "%s"', (currency, expected) => {
    expect(buildSectionPrompt(input, { ...plan('explainer', 'Ann'), currency }, part)).toContain(
      expected
    );
  });

  it('gives the section its own brief, text, and only the context it has', () => {
    const prompt = buildSectionPrompt(input, plan('explainer', 'Ann'), part);
    expect(prompt).toContain('Second brief.');
    expect(prompt).not.toContain('First brief.');
    expect(prompt).toContain('<transcript>\nOwn text.\n</transcript>');
    expect(prompt).toContain('<before>\nEarlier text.\n</before>');
    expect(prompt).not.toContain('<after>');
  });
});
