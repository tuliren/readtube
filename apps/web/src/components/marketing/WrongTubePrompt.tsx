'use client';

import { useAuth } from '@clerk/nextjs';
import { track } from '@vercel/analytics';
import Link from 'next/link';
import { useEffect, useState } from 'react';

import { ctaHref } from '@/lib/analytics/ctaLinks';
import { isOrganicGoogleVisit } from '@/lib/analytics/googleSearch';
import { WRONG_TUBE_PATH } from '@/lib/marketing/wrongTube';

// Module-level so coming back to the homepage within one visit doesn't
// count as another impression.
let impressionTracked = false;

/**
 * One line at the top of the homepage that points signed-out visitors from
 * Google Search to the wrong-tube page. It is a link rather than a redirect
 * on purpose; see "Wrong-tube page" in DESIGN.md. The check runs in the
 * browser, so the homepage stays static and the same for everyone.
 */
export default function WrongTubePrompt() {
  const { isLoaded, isSignedIn } = useAuth();
  const [fromGoogle, setFromGoogle] = useState(false);

  useEffect(() => {
    setFromGoogle(isOrganicGoogleVisit(window.location.search, document.referrer));
  }, []);

  const visible = fromGoogle && isLoaded && !isSignedIn;

  useEffect(() => {
    if (visible && !impressionTracked) {
      impressionTracked = true;
      track('wrong_tube_prompt_shown');
    }
  }, [visible]);

  if (!visible) {
    return null;
  }

  // Absolutely positioned in the hero's top padding, so appearing after
  // load doesn't push the page down.
  return (
    <div className="absolute inset-x-0 top-4 flex justify-center px-6">
      <Link
        href={ctaHref(WRONG_TUBE_PATH, { source: 'landing_prompt', content: 'wrong_tube' })}
        className="rounded-full bg-slate-100 px-4 py-2 text-sm text-slate-700 hover:bg-slate-200 hover:text-slate-900 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-slate-50"
      >
        Looking for a different tube? <span aria-hidden="true">&rarr;</span>
      </Link>
    </div>
  );
}
