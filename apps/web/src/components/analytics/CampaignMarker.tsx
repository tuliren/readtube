'use client';

import { useEffect } from 'react';

import { storeUtmParams } from '@/lib/analytics/utmParams';

/**
 * Labels the visitor's signup attribution with an on-site campaign when
 * they see the page that renders this. First touch wins in
 * `storeUtmParams`, so it only fills an empty `utm_campaign`: the original
 * referrer, landing page, and any ad campaign stay as they were.
 */
export function CampaignMarker({ campaign }: { campaign: string }) {
  useEffect(() => {
    storeUtmParams({ utm_campaign: campaign });
  }, [campaign]);

  return null;
}
