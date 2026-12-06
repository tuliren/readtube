import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { cache } from 'react';

import { ensureUserExists } from '@/lib/db/user';
import { VercelEnv, getVercelEnv } from '@/lib/vercelEnv';

/**
 * One `ensureUserExists` per request, shared by the dashboard layout,
 * the page, and `generateMetadata`.
 */
const ensureUserExistsOnce = cache(ensureUserExists);

async function signedInUserId(): Promise<string> {
  const { userId } = await auth();
  if (userId == null) {
    redirect('/');
  }
  return userId;
}

/**
 * The signed-in Clerk user id for the dashboard layout, once the user's
 * row is in place. Redirects home when signed out.
 */
export async function requireDashboardLayoutUserId(): Promise<string> {
  const userId = await signedInUserId();
  await ensureUserExistsOnce(userId);
  return userId;
}

/**
 * The signed-in Clerk user id for a dashboard page or `generateMetadata`.
 * Redirects home when signed out.
 *
 * Next renders a layout and its page in parallel, so a page can't rely
 * on the layout's `ensureUserExists` having finished. Outside production
 * that call can rewrite `User.source_id` (adopting a row forked from
 * production data), and a page that queried before the rewrite landed
 * would see an account with nothing in it: the inbox would show the
 * new-user onboarding to a user who follows plenty of channels. So
 * outside production the page waits for it.
 *
 * In production `ensureUserExists` never changes an existing user's
 * rows; it only creates a missing row, whose user has no data yet. A
 * page reading before it finishes sees the same thing it would after,
 * so production pages skip the wait and keep their queries in parallel
 * with the layout's.
 */
export async function requireDashboardUserId(): Promise<string> {
  const userId = await signedInUserId();
  if (getVercelEnv(process.env.VERCEL_ENV) !== VercelEnv.PRODUCTION) {
    await ensureUserExistsOnce(userId);
  }
  return userId;
}
