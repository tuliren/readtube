import { timingSafeEqual } from 'node:crypto';

import { isEmptyString } from '@/lib/string';
import { isLocalDevServer } from '@/lib/vercelEnv';

/**
 * Bearer-token verification for cron-driven API routes.
 *
 * In production / preview every request must carry an
 * `Authorization: Bearer <CRON_SECRET>` header that matches the
 * `CRON_SECRET` env var. The token comparison uses
 * `timingSafeEqual` so a mismatch costs the same time regardless of
 * which character differs — protects against timing attacks against
 * the cron endpoint.
 *
 * On a local dev server we skip the check entirely so a developer can
 * `curl http://localhost:3000/api/cron/refresh-channels` without
 * having to copy the secret out of .env. `isLocalDevServer` fails
 * closed: a production build, or a deployment with an unrecognized
 * `VERCEL_ENV`, always requires the secret.
 *
 * Returns true if the request is authorized to run the cron, false
 * otherwise. Callers map false → 401.
 */
export function verifyCronRequest(request: Request): boolean {
  // Skip verification on a local dev server — testing convenience.
  if (isLocalDevServer()) {
    return true;
  }

  const secret = process.env.CRON_SECRET;
  if (isEmptyString(secret)) {
    return false;
  }

  const authHeader = request.headers.get('authorization');
  if (authHeader == null || !authHeader.startsWith('Bearer ')) {
    return false;
  }

  const token = authHeader.slice(7);
  try {
    const secretBuf = new TextEncoder().encode(secret);
    const tokenBuf = new TextEncoder().encode(token);
    if (secretBuf.length !== tokenBuf.length) {
      return false;
    }
    return timingSafeEqual(secretBuf, tokenBuf);
  } catch {
    return false;
  }
}
