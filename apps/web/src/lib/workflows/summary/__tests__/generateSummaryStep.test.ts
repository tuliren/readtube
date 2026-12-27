import { generateText, streamText } from 'ai';

import type { SummaryOutput } from '@/lib/workflows/summary/schema';
import {
  type SummaryStreamEvent,
  type SummaryWorkflowInput,
  generateSummaryStep,
} from '@/lib/workflows/summary/steps';

const written: SummaryStreamEvent[] = [];

jest.mock('workflow', () => ({
  FatalError: class FatalError extends Error {},
  getWorkflowMetadata: jest.fn(),
  getWritable: () => ({
    getWriter: () => ({
      write: async (event: SummaryStreamEvent) => {
        written.push(event);
      },
      releaseLock: () => {},
    }),
  }),
}));
jest.mock('workflow/api', () => ({ getRun: jest.fn(), start: jest.fn() }));
jest.mock('ai', () => ({
  Output: { object: (options: unknown) => options },
  generateText: jest.fn(),
  streamText: jest.fn(),
}));

const SHORT = 'A short summary of the video.';
const INPUT: SummaryWorkflowInput = {
  fieldsToGenerate: ['headline', 'full', 'short'],
  prompt: 'prompt',
  transcriptId: 'transcript',
  language: null,
};

function output(pointCount: number): SummaryOutput {
  return {
    headline: 'Headline',
    full: {
      layout: 'paragraphs',
      opening: '',
      points: Array.from({ length: pointCount }, (_, i) => ({
        point: `Point ${i + 1}.`,
        support: 'With its support.',
      })),
      hasLatex: false,
    },
    short: { content: SHORT, hasLatex: false },
  };
}

function mockStream(final: SummaryOutput) {
  jest.mocked(streamText).mockReturnValue({
    partialOutputStream: (async function* () {
      yield { headline: 'Head' };
      yield { headline: final.headline, full: { ...final.full, hasLatex: undefined } };
      yield final;
    })(),
    output: Promise.resolve(final),
    usage: Promise.resolve({ inputTokens: 100, outputTokens: 10, totalTokens: 110 }),
  } as unknown as ReturnType<typeof streamText>);
}

function mockRetry(result: SummaryOutput) {
  jest.mocked(generateText).mockResolvedValue({
    output: result,
    usage: { inputTokens: 100, outputTokens: 40, totalTokens: 140 },
  } as unknown as Awaited<ReturnType<typeof generateText>>);
}

/** What a client that follows the stream ends up showing. */
function shownFull(): string {
  let text = '';
  for (const event of written) {
    if ('field' in event && event.field === 'full') {
      if ('delta' in event) {
        text += event.delta;
      } else if ('content' in event) {
        text = event.content;
      }
    }
  }
  return text;
}

describe('generateSummaryStep', () => {
  beforeEach(() => {
    written.length = 0;
    jest.clearAllMocks();
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('streams the rendered points and does not retry a complete summary', async () => {
    mockStream(output(4));
    const { results } = await generateSummaryStep(INPUT);
    const full = results.find((r) => r.field === 'full')?.content;
    expect(full?.split('\n\n')).toHaveLength(4);
    expect(shownFull()).toBe(full);
    expect(generateText).not.toHaveBeenCalled();
  });

  it('replaces a thin full summary and counts both calls', async () => {
    mockStream(output(1));
    mockRetry({ ...output(4), headline: 'Other headline' });
    const { results, usage } = await generateSummaryStep(INPUT);
    const byField = Object.fromEntries(results.map((r) => [r.field, r.content]));
    expect(byField.full.split('\n\n')).toHaveLength(4);
    expect(byField.headline).toBe('Headline');
    expect(byField.short).toBe(SHORT);
    expect(shownFull()).toBe(byField.full);
    expect(usage).toEqual({ inputTokens: 200, outputTokens: 50, totalTokens: 250 });
  });

  it.each([
    ['is no longer', () => mockRetry(output(1))],
    ['fails', () => jest.mocked(generateText).mockRejectedValue(new Error('timeout'))],
  ])('keeps the first full summary when the retry %s', async (_name, setUpRetry) => {
    mockStream(output(1));
    setUpRetry();
    const { results } = await generateSummaryStep(INPUT);
    expect(results.find((r) => r.field === 'full')?.content).toBe('Point 1. With its support.');
    expect(shownFull()).toBe('Point 1. With its support.');
    expect(generateText).toHaveBeenCalledTimes(1);
  });

  it('does not retry when only the full summary is regenerated', async () => {
    mockStream({ full: output(1).full });
    await generateSummaryStep({ ...INPUT, fieldsToGenerate: ['full'] });
    expect(generateText).not.toHaveBeenCalled();
  });
});
