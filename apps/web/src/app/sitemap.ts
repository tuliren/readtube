import { prisma } from '@readtube/database';
import type { MetadataRoute } from 'next';

import { FULL_WEBSITE_URL } from '@/constants';
import { buildVideoSitemapEntries, querySitemapVideos } from '@/lib/sitemap/publicVideoSitemap';

// Generated at build time, then regenerated in the background (ISR) at
// most once per `revalidate` window: the first request after the window
// is served the cached sitemap while a fresh one is built, so crawlers
// never wait on the DB query. New videos therefore appear within a day
// without a redeploy. force-static keeps the route statically cached
// and guards against a future edit accidentally introducing a dynamic
// API and moving the DB query onto every request.
export const dynamic = 'force-static';
export const revalidate = 86400; // 1 day, in seconds

/**
 * Static marketing/legal/info pages plus the public video reader pages
 * (/p/videos/[videoId]) that actually resolve — i.e. videos whose
 * latest transcript has READY AI content. Video entries are
 * newest-first and capped; see lib/sitemap/publicVideoSitemap.ts.
 *
 * The static entries carry no lastModified on purpose: the only
 * deterministic timestamp available at build time would be "now",
 * which would churn the sitemap on every deploy.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const start = performance.now();
  const videos = await querySitemapVideos(prisma);
  const videoEntries = buildVideoSitemapEntries(videos);
  // This route renders during `next build` and again on each daily
  // revalidation, so this line lands in the Vercel build log and in the
  // runtime logs. Watch it to catch the sitemap query becoming slow as
  // the library grows.
  console.log(
    `[sitemap] ${videoEntries.length} video entries (${videos.length} candidates) in ${Math.round(
      performance.now() - start
    )}ms`
  );
  return [
    { url: FULL_WEBSITE_URL },
    { url: `${FULL_WEBSITE_URL}/about` },
    { url: `${FULL_WEBSITE_URL}/contact` },
    { url: `${FULL_WEBSITE_URL}/terms` },
    { url: `${FULL_WEBSITE_URL}/privacy` },
    ...videoEntries,
  ];
}
