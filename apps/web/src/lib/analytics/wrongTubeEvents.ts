import { track } from '@vercel/analytics';

import type { UtmParams } from '@/lib/analytics/utmParams';
import { WRONG_TUBE_CAMPAIGN } from '@/lib/marketing/wrongTube';

/** The funnel, in order. */
export type WrongTubeStep = 'prompt_shown' | 'prompt_clicked' | 'signup_clicked' | 'signed_up';

/**
 * Client-side Vercel event for the wrong-tube funnel: one event name, with
 * the step as its property, so the steps can be compared in one breakdown.
 */
export function trackWrongTube(step: WrongTubeStep): void {
  track('wrong_tube', { step });
}

/** Counts a recorded signup when the visitor had seen the wrong-tube page. */
export function trackWrongTubeSignup(attribution: UtmParams): void {
  if (attribution.utm_campaign === WRONG_TUBE_CAMPAIGN) {
    trackWrongTube('signed_up');
  }
}
