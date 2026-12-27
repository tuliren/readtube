import { NextRequest } from 'next/server';

import { GET } from '@/app/api/cron/refresh-channels/route';

const mockStart = jest.fn();

jest.mock('workflow/api', () => ({
  start: (...args: unknown[]) => mockStart(...args),
}));

jest.mock('@/lib/workflows/refresh-channels', () => ({
  refreshChannelsWorkflow: jest.fn(),
}));

const mockVerifyCronRequest = jest.fn<boolean, []>();

jest.mock('@/lib/cron', () => ({
  verifyCronRequest: () => mockVerifyCronRequest(),
}));

const request = () => new NextRequest('http://localhost/api/cron/refresh-channels');

describe('GET /api/cron/refresh-channels', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the run id without reading the run status', async () => {
    mockVerifyCronRequest.mockReturnValue(true);
    // In the SDK, `status` is a getter that sends a request.
    const readStatus = jest.fn(() => Promise.resolve('running'));
    mockStart.mockResolvedValue({
      runId: 'wrun_test',
      get status() {
        return readStatus();
      },
    });

    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ runId: 'wrun_test' });
    expect(readStatus).not.toHaveBeenCalled();
  });

  it('rejects an unauthorized request without starting a workflow', async () => {
    mockVerifyCronRequest.mockReturnValue(false);

    const response = await GET(request());

    expect(response.status).toBe(401);
    expect(mockStart).not.toHaveBeenCalled();
  });
});
