/**
 * @jest-environment node
 */
import { verifyCronRequest } from '@/lib/cron';

const SECRET = 'test-cron-secret';
const originalEnv = { ...process.env };

function setEnv(name: string, value: string | undefined): void {
  if (value == null) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}

function request(authorization?: string): Request {
  const headers = new Headers();
  if (authorization != null) {
    headers.set('authorization', authorization);
  }
  return new Request('https://example.test/api/cron/refresh-channels', { headers });
}

describe('verifyCronRequest', () => {
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it.each([
    ['production', 'production'],
    ['preview', 'production'],
    [undefined, 'production'],
    ['staging', 'development'],
  ])('requires the secret when VERCEL_ENV=%p and NODE_ENV=%p', (vercelEnv, nodeEnv) => {
    setEnv('VERCEL_ENV', vercelEnv);
    setEnv('NODE_ENV', nodeEnv);
    setEnv('CRON_SECRET', SECRET);

    expect(verifyCronRequest(request())).toBe(false);
    expect(verifyCronRequest(request('Bearer wrong-secret-value'))).toBe(false);
    expect(verifyCronRequest(request(`Bearer ${SECRET}`))).toBe(true);
  });

  it('rejects every request on a deployment without CRON_SECRET', () => {
    setEnv('VERCEL_ENV', 'production');
    setEnv('NODE_ENV', 'production');
    setEnv('CRON_SECRET', undefined);

    expect(verifyCronRequest(request('Bearer '))).toBe(false);
  });

  it('skips the check on a local dev server', () => {
    setEnv('VERCEL_ENV', undefined);
    setEnv('NODE_ENV', 'development');
    setEnv('CRON_SECRET', SECRET);

    expect(verifyCronRequest(request())).toBe(true);
  });
});
