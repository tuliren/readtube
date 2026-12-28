import { NextRequest, NextResponse } from 'next/server';
import { start } from 'workflow/api';

import { verifyCronRequest } from '@/lib/cron';
import { refreshChannelsWorkflow } from '@/lib/workflows/refresh-channels';

export async function GET(request: NextRequest) {
  if (!verifyCronRequest(request)) {
    console.error('[cron/refresh-channels/GET] Unauthorized cron request');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  console.info('[cron/refresh-channels/GET] Starting refresh-channels workflow');

  const run = await start(refreshChannelsWorkflow);

  // Return only the run id. `run.status` is not a plain field: reading it
  // sends a request and returns a promise. An unawaited one outlives this
  // response, and if it then rejects, the unhandled rejection kills the
  // process along with whatever request the instance is serving by then.
  return NextResponse.json({ runId: run.runId });
}
