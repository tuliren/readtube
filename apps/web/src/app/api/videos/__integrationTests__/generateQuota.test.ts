import { UserRequestOutcome, UserRequestType } from '@readtube/database';
import '@tests/integration-tests';
import { NextRequest } from 'next/server';

import { POST as generatePost } from '@/app/api/videos/[id]/transcript/generate/route';
import { MONTHLY_GENERATED_TRANSCRIPT_MINUTES_QUOTA } from '@/lib/usage/quota';

/**
 * The AI transcript generate route enforces the monthly allowance of
 * generated video minutes, counting in-flight runs, before it starts a
 * new (paid) workflow run.
 */

// Route handlers import the `prisma` singleton at module load, before
// `beforeAll` swaps in the testcontainer client — resolve it lazily.
const mockGetTestPrisma = () => (global as unknown as { testPrisma: unknown }).testPrisma;
jest.mock('@readtube/database', () => {
  const actual = jest.requireActual('@readtube/database');
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'prisma') {
        return mockGetTestPrisma();
      }
      return Reflect.get(target, prop);
    },
  });
});

const USER_ID = 'generate_quota_user';
jest.mock('@clerk/nextjs/server', () => ({
  auth: () => Promise.resolve({ userId: USER_ID }),
}));

const mockStart = jest.fn();
jest.mock('workflow/api', () => ({
  start: (...args: unknown[]) => mockStart(...args),
  getRun: () => ({ cancel: () => Promise.resolve(), status: Promise.resolve('completed') }),
}));

// franc / iso-639-3 are ESM-only; same stand-ins as keptVideoRoutes.test.ts.
jest.mock('franc', () => ({ __esModule: true, franc: () => 'eng' }));
jest.mock('iso-639-3', () => ({ __esModule: true, iso6393To1: { eng: 'en' } }));

const HOUR = 60 * 60;

interface Seeded {
  target: string;
  history: string;
}

async function seed(): Promise<Seeded> {
  await global.testPrisma.user.create({
    data: { source_id: USER_ID, name: 'Generate Quota', email: 'generate_quota@example.com' },
  });
  const channel = await global.testPrisma.channel.create({
    data: { source_id: 'gq_chan', name: 'Chan', rss_url: 'https://example.com/g.xml' },
  });
  await global.testPrisma.userSubscription.create({
    data: { user_id: USER_ID, channel_id: channel.id },
  });
  const createVideo = (sourceId: string, durationSeconds: number) =>
    global.testPrisma.video.create({
      data: {
        channel_id: channel.id,
        source_id: sourceId,
        title: `Video ${sourceId}`,
        duration_seconds: durationSeconds,
        transcript_unavailable: true,
      },
      select: { id: true },
    });
  const target = await createVideo('gqtarget001', HOUR);
  const history = await createVideo('gqhistory01', HOUR);
  return { target: target.id, history: history.id };
}

/** `count` earlier generations of the one-hour history video this month. */
async function recordHistory(videoId: string, count: number, completed: boolean): Promise<void> {
  for (let i = 0; i < count; i++) {
    await global.testPrisma.userRequest.create({
      data: {
        user_id: USER_ID,
        type: UserRequestType.TRANSCRIPT,
        outcome: UserRequestOutcome.GENERATED,
        video_id: videoId,
        model: 'test-model',
        completed_at: completed ? new Date() : null,
      },
    });
  }
}

beforeEach(async () => {
  mockStart.mockReset();
  mockStart.mockResolvedValue({ runId: 'run_generate_quota' });
  await global.testPrisma.userRequest.deleteMany();
  await global.testPrisma.userSubscription.deleteMany();
  await global.testPrisma.video.deleteMany();
  await global.testPrisma.channel.deleteMany();
  await global.testPrisma.user.deleteMany();
});

function generate(videoId: string) {
  return generatePost(
    new NextRequest(`http://test/api/videos/${videoId}/transcript/generate`, { method: 'POST' }),
    { params: Promise.resolve({ id: videoId }) }
  );
}

// The fixture assumes a whole number of hours, with room for at least one.
const QUOTA_HOURS = MONTHLY_GENERATED_TRANSCRIPT_MINUTES_QUOTA / 60;

describe('POST /api/videos/[id]/transcript/generate quota', () => {
  it('starts a run that fits in the remaining allowance', async () => {
    const seeded = await seed();
    await recordHistory(seeded.history, QUOTA_HOURS - 1, true);

    const res = await generate(seeded.target);

    expect(res.status).toBe(202);
    expect(mockStart).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['completed', true],
    ['in-flight', false],
  ])('refuses a run once %s generations use up the allowance', async (_label, completed) => {
    const seeded = await seed();
    await recordHistory(seeded.history, QUOTA_HOURS, completed);

    const res = await generate(seeded.target);
    const body = (await res.json()) as { code?: string };

    expect(res.status).toBe(429);
    expect(body.code).toBe('quota-exceeded');
    expect(mockStart).not.toHaveBeenCalled();
    const requests = await global.testPrisma.userRequest.count({
      where: { video_id: seeded.target },
    });
    expect(requests).toBe(0);
  });

  it('does not count failed generations', async () => {
    const seeded = await seed();
    await global.testPrisma.userRequest.create({
      data: {
        user_id: USER_ID,
        type: UserRequestType.TRANSCRIPT,
        outcome: UserRequestOutcome.FAILED,
        video_id: seeded.history,
        model: 'test-model',
      },
    });
    await recordHistory(seeded.history, QUOTA_HOURS - 1, true);

    const res = await generate(seeded.target);

    expect(res.status).toBe(202);
  });
});
