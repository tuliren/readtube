/**
 * @jest-environment node
 */
import { requireDashboardLayoutUserId, requireDashboardUserId } from '@/lib/dashboardUser';

const mockAuth = jest.fn();
const mockEnsureUserExists = jest.fn();
const mockRedirect = jest.fn((url: string) => {
  throw new Error(`redirect:${url}`);
});

// React only exports `cache` under the react-server condition.
jest.mock('react', () => ({ cache: <T>(fn: T) => fn }));
jest.mock('@clerk/nextjs/server', () => ({ auth: () => mockAuth() }));
jest.mock('next/navigation', () => ({ redirect: (url: string) => mockRedirect(url) }));
jest.mock('@/lib/db/user', () => ({
  ensureUserExists: (userId: string) => mockEnsureUserExists(userId),
}));

const originalVercelEnv = process.env.VERCEL_ENV;

function setVercelEnv(value: string | undefined): void {
  if (value == null) {
    delete process.env.VERCEL_ENV;
  } else {
    process.env.VERCEL_ENV = value;
  }
}

describe('dashboard user id helpers', () => {
  let ensured: boolean;

  beforeEach(() => {
    jest.clearAllMocks();
    ensured = false;
    mockEnsureUserExists.mockImplementation(async () => {
      await Promise.resolve();
      ensured = true;
    });
  });

  afterAll(() => {
    setVercelEnv(originalVercelEnv);
  });

  it.each([
    ['layout', 'production', requireDashboardLayoutUserId, true],
    ['layout', 'preview', requireDashboardLayoutUserId, true],
    ['page', 'production', requireDashboardUserId, false],
    ['page', 'preview', requireDashboardUserId, true],
    ['page', undefined, requireDashboardUserId, true],
  ])(
    '%s helper in %s ensures the user row first: %s',
    async (_kind, vercelEnv, helper, expectEnsured) => {
      setVercelEnv(vercelEnv);
      mockAuth.mockResolvedValue({ userId: 'user_1' });

      const userId = await helper();

      expect(userId).toBe('user_1');
      expect(mockEnsureUserExists).toHaveBeenCalledTimes(expectEnsured ? 1 : 0);
      expect(ensured).toBe(expectEnsured);
    }
  );

  it.each([
    ['layout', requireDashboardLayoutUserId],
    ['page', requireDashboardUserId],
  ])(
    '%s helper redirects home without touching the database when signed out',
    async (_kind, helper) => {
      setVercelEnv('preview');
      mockAuth.mockResolvedValue({ userId: null });

      await expect(helper()).rejects.toThrow('redirect:/');
      expect(mockEnsureUserExists).not.toHaveBeenCalled();
    }
  );
});
