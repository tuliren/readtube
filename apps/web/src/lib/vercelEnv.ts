/**
 * Tiny helper around Vercel's `VERCEL_ENV` env var. Mirrors the same
 * shape used in github.com/lirentu/timeplot so we have one canonical
 * way to ask "are we running in production right now" across both
 * server and client code paths.
 *
 * To make this work on the client we expose `NEXT_PUBLIC_VERCEL_ENV`
 * via next.config.js (or by reading `process.env.VERCEL_ENV` in
 * server code only). Untrusted to hide secrets — purely for UX
 * gating.
 */
export enum VercelEnv {
  PRODUCTION = 'production',
  PREVIEW = 'preview',
  DEVELOPMENT = 'development',
}

export function getVercelEnv(envVar: string | undefined): VercelEnv {
  for (const env of Object.values(VercelEnv)) {
    if (envVar === env) {
      return env;
    }
  }
  return VercelEnv.DEVELOPMENT;
}

/**
 * Server-side "is this a local dev server" gate, for affordances that
 * must never be reachable on a deployment: skipping cron auth, debug
 * endpoints, and dev-only content regeneration.
 *
 * Unlike `getVercelEnv`, this fails closed. `getVercelEnv` maps a
 * missing or unrecognized `VERCEL_ENV` to DEVELOPMENT, which is the
 * right default for UX gating but would silently open these paths on
 * any deployment that lacks the variable. Here a production build
 * (`NODE_ENV=production`, which `next build` / `next start` always
 * set) is never treated as local, and neither is an unrecognized
 * `VERCEL_ENV` value.
 */
export function isLocalDevServer(
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  if (nodeEnv === 'production') {
    return false;
  }
  return vercelEnv == null || vercelEnv.trim() === '' || vercelEnv === VercelEnv.DEVELOPMENT;
}

/**
 * Convenience for client-side gating. Reads `NEXT_PUBLIC_VERCEL_ENV`
 * which Next.js inlines at build time, so this is safe in client
 * components ("use client").
 */
export function isProduction(): boolean {
  return getVercelEnv(process.env.NEXT_PUBLIC_VERCEL_ENV) === VercelEnv.PRODUCTION;
}

/**
 * Client-side "are we on a local dev server" gate. Reads
 * `NEXT_PUBLIC_VERCEL_ENV`, which Vercel sets to `preview`/`production`
 * on deployments and leaves unset locally (defaulting to DEVELOPMENT).
 * Used to expose dev-only affordances (e.g. the transcript Regenerate
 * button) that must never ship to preview or production.
 */
export function isDevelopment(): boolean {
  return getVercelEnv(process.env.NEXT_PUBLIC_VERCEL_ENV) === VercelEnv.DEVELOPMENT;
}
