import { track } from '@vercel/analytics';

import { trackWrongTubeSignup } from '@/lib/analytics/wrongTubeEvents';
import { WRONG_TUBE_CAMPAIGN } from '@/lib/marketing/wrongTube';

jest.mock('@vercel/analytics', () => ({ track: jest.fn() }));

describe('trackWrongTubeSignup', () => {
  beforeEach(() => {
    jest.mocked(track).mockClear();
  });

  it('counts a signup from someone who saw the page', () => {
    trackWrongTubeSignup({ utm_campaign: WRONG_TUBE_CAMPAIGN, landing_page: '/' });

    expect(track).toHaveBeenCalledTimes(1);
    expect(track).toHaveBeenCalledWith('wrong_tube', { step: 'signed_up' });
  });

  it.each([
    ['no campaign', { landing_page: '/' }],
    ['another campaign', { utm_campaign: '202601-google-exp1' }],
  ])('ignores a signup with %s', (_name, attribution) => {
    trackWrongTubeSignup(attribution);

    expect(track).not.toHaveBeenCalled();
  });
});
