import '@tests/integration-tests';
import { NextRequest } from 'next/server';

import { POST as playlistVideosPost } from '@/app/api/playlists/[id]/videos/route';

/**
 * Adding a video to a playlist must not widen what the user can read:
 * playlist membership is one of the `videoReachableByUser` arms, so a
 * video the user can't already reach has to be refused here.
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

const USER_ID = 'playlist_videos_user';
jest.mock('@clerk/nextjs/server', () => ({
  auth: () => Promise.resolve({ userId: USER_ID }),
}));

interface Seeded {
  playlistId: string;
  subscribed: string;
  standalone: string;
  unreachable: string;
}

async function seed(): Promise<Seeded> {
  await global.testPrisma.user.create({
    data: { source_id: USER_ID, name: 'Playlist Videos', email: 'playlist_videos@example.com' },
  });
  const followed = await global.testPrisma.channel.create({
    data: { source_id: 'pv_followed', name: 'Followed', rss_url: 'https://example.com/f.xml' },
  });
  const other = await global.testPrisma.channel.create({
    data: { source_id: 'pv_other', name: 'Other', rss_url: 'https://example.com/o.xml' },
  });
  await global.testPrisma.userSubscription.create({
    data: { user_id: USER_ID, channel_id: followed.id },
  });
  const createVideo = (channelId: string, sourceId: string) =>
    global.testPrisma.video.create({
      data: { channel_id: channelId, source_id: sourceId, title: `Video ${sourceId}` },
      select: { id: true },
    });
  const subscribed = await createVideo(followed.id, 'pvsub000001');
  const standalone = await createVideo(other.id, 'pvsta000001');
  const unreachable = await createVideo(other.id, 'pvunr000001');
  await global.testPrisma.standaloneVideo.create({
    data: { user_id: USER_ID, video_id: standalone.id },
  });
  const playlist = await global.testPrisma.playlist.create({
    data: { user_id: USER_ID, source_id: 'PLplaylistvideos', name: 'Mine' },
    select: { id: true },
  });
  return {
    playlistId: playlist.id,
    subscribed: subscribed.id,
    standalone: standalone.id,
    unreachable: unreachable.id,
  };
}

beforeEach(async () => {
  await global.testPrisma.playlistVideo.deleteMany();
  await global.testPrisma.playlist.deleteMany();
  await global.testPrisma.standaloneVideo.deleteMany();
  await global.testPrisma.userSubscription.deleteMany();
  await global.testPrisma.video.deleteMany();
  await global.testPrisma.channel.deleteMany();
  await global.testPrisma.user.deleteMany();
});

function addToPlaylist(playlistId: string, videoId: string) {
  return playlistVideosPost(
    new NextRequest(`http://test/api/playlists/${playlistId}/videos`, {
      method: 'POST',
      body: JSON.stringify({ videoId }),
    }),
    { params: Promise.resolve({ id: playlistId }) }
  );
}

describe('POST /api/playlists/[id]/videos', () => {
  it.each([
    ['a subscribed channel', 'subscribed' as const],
    ['the standalone library', 'standalone' as const],
  ])('adds a video reachable through %s', async (_label, key) => {
    const seeded = await seed();
    const res = await addToPlaylist(seeded.playlistId, seeded[key]);
    expect(res.status).toBe(201);
    const rows = await global.testPrisma.playlistVideo.count({
      where: { playlist_id: seeded.playlistId, video_id: seeded[key] },
    });
    expect(rows).toBe(1);
  });

  it('refuses a video the user cannot reach, without adding it', async () => {
    const seeded = await seed();
    const res = await addToPlaylist(seeded.playlistId, seeded.unreachable);
    expect(res.status).toBe(404);
    const rows = await global.testPrisma.playlistVideo.count({
      where: { playlist_id: seeded.playlistId },
    });
    expect(rows).toBe(0);
  });
});
