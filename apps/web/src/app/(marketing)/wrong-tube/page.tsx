import type { Metadata } from 'next';

import { Button } from '@/components/Button';
import { PREVIEW_VIDEOS } from '@/components/Hero';
import PreviewDropdown from '@/components/PreviewDropdown';
import { CampaignMarker } from '@/components/analytics/CampaignMarker';
import { TITLE } from '@/constants';
import { ctaHref } from '@/lib/analytics/ctaLinks';
import { WRONG_TUBE_CAMPAIGN, WRONG_TUBE_PATH } from '@/lib/marketing/wrongTube';
import { pageSocialMetadata } from '@/lib/seo/openGraph';

const PAGE_TITLE = 'Wrong tube?';
const DESCRIPTION = 'The one tube people really do visit for the articles.';

// noindex, and left out of the sitemap: this page is reached from the
// homepage, not meant to rank for anyone's typo.
export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: DESCRIPTION,
  ...pageSocialMetadata({ path: WRONG_TUBE_PATH, title: PAGE_TITLE, description: DESCRIPTION }),
  robots: { index: false, follow: true },
};

const REASONS = [
  {
    title: 'Safe to open at work',
    description: 'It’s all text. Anyone looking over your shoulder will assume it’s research.',
  },
  {
    title: 'Done in five minutes',
    description:
      'A 20-minute video becomes a five-minute read, with a short summary if you’re in a hurry.',
  },
  {
    title: 'A tab you can leave open',
    description: 'Star it, take notes, come back tomorrow. Nothing starts playing on its own.',
  },
];

export default function WrongTubePage() {
  return (
    <main className="px-6 pb-24 pt-[10vh] text-center sm:px-8">
      <CampaignMarker campaign={WRONG_TUBE_CAMPAIGN} />
      <p className="text-lg text-slate-500 dark:text-slate-400">Looking for a different tube?</p>
      <h1 className="mx-auto mt-4 max-w-4xl text-balance font-display text-4xl font-medium leading-tight tracking-tight text-slate-700 sm:text-6xl sm:leading-tight dark:text-slate-100">
        People really do come to this one for the articles.
      </h1>
      <p className="mx-auto mt-8 max-w-2xl text-pretty text-xl tracking-tight text-slate-500 dark:text-slate-400">
        You may be one letter off, but you’re welcome to stay. {TITLE} turns the YouTube channels
        you follow into summaries and articles. Watch less, read more.
      </p>

      <div className="mt-12 flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
        <Button
          href={ctaHref('/sign-up', { source: 'wrong_tube', content: 'start_reading' })}
          variant="solid"
          color="slate"
        >
          Start reading instead
        </Button>
        <PreviewDropdown items={PREVIEW_VIDEOS} />
      </div>
      <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">Free during the beta.</p>

      <dl className="mx-auto mt-20 grid max-w-5xl gap-10 text-left sm:grid-cols-3">
        {REASONS.map((reason) => (
          <div key={reason.title}>
            <dt className="font-display text-lg font-medium text-slate-700 dark:text-slate-100">
              {reason.title}
            </dt>
            <dd className="mt-2 text-slate-500 dark:text-slate-400">{reason.description}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
