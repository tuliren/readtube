import { aggregateUsage } from '@/lib/ai/aggregateUsage';

describe('aggregateUsage', () => {
  it.each([
    {
      name: 'sums calls and skips missing counts',
      usages: [
        { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
        null,
        { inputTokens: 5, outputTokens: undefined },
      ],
      expected: { inputTokens: 15, outputTokens: 2, totalTokens: 12 },
    },
    { name: 'is null when nothing was reported', usages: [null, {}], expected: null },
  ])('$name', ({ usages, expected }) => {
    expect(aggregateUsage(usages)).toEqual(expected);
  });
});
