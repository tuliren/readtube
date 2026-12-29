'use client';

import { Button } from '@/components/Button';
import { ctaHref } from '@/lib/analytics/ctaLinks';
import { trackWrongTube } from '@/lib/analytics/wrongTubeEvents';

/** Sign-up button of the wrong-tube page. A client component so it can
 *  report the click. */
export default function WrongTubeSignUpButton() {
  return (
    <Button
      href={ctaHref('/sign-up', { source: 'wrong_tube', content: 'start_reading' })}
      variant="solid"
      color="slate"
      onClick={() => trackWrongTube('signup_clicked')}
    >
      Start reading instead
    </Button>
  );
}
