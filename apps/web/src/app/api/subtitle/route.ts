import { NextRequest, NextResponse } from 'next/server';

import {
  fetchSubtitleViaHtmlScraping,
  fetchSubtitleViaYoutubei,
} from '@/lib/platforms/youtube/subtitles';
import { isLocalDevServer } from '@/lib/vercelEnv';

/**
 * Debug endpoint for comparing the subtitle fetch methods by hand.
 * Nothing in the app calls it, and it takes no auth, so it is served
 * only by a local dev server: on a deployment it would be an open
 * proxy that makes our servers fetch YouTube for anyone who asks.
 */
export async function GET(request: NextRequest) {
  if (!isLocalDevServer()) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const videoId = request.nextUrl.searchParams.get('v');
  if (videoId == null) {
    console.error('[subtitle/GET] Missing query parameter v');
    return NextResponse.json({ error: 'Missing query parameter' }, { status: 400 });
  }

  const method = request.nextUrl.searchParams.get('method') ?? 'youtubei';
  if (method !== 'youtubei' && method !== 'scraping') {
    console.error(`[subtitle/GET] Invalid method: ${method}`);
    return NextResponse.json({ error: 'Invalid query parameter' }, { status: 400 });
  }

  console.info(`[subtitle/GET] Fetching subtitle for video ${videoId} via ${method}`);

  try {
    const result =
      method === 'youtubei'
        ? await fetchSubtitleViaYoutubei(videoId)
        : await fetchSubtitleViaHtmlScraping(videoId);
    return NextResponse.json(result);
  } catch (err) {
    console.error(`[subtitle/GET] Failed to fetch subtitle for video ${videoId}:`, err);
    return NextResponse.json(
      { error: (err as Error).message ?? 'Failed to fetch subtitle' },
      { status: 500 }
    );
  }
}
