'use client';

import ReactMarkdown from 'react-markdown';

import rehypeHeadingIds from '@/lib/reader/rehypeHeadingIds';

import { buildMarkdownPlugins } from './articleMarkdownPlugins';
import { type SectionState, sectionMarkdown } from './articleStreamHandler';

interface Props {
  sectionsTotal: number;
  sections: Record<number, SectionState>;
}

// Match ArticleMarkdown so the streaming-mode rendering and the final
// rendering are visually identical — only the body composition differs.
const BASE_CLASS =
  'prose prose-gray dark:prose-invert max-w-none font-sans text-[17px] leading-[1.8]';

/** A single animated skeleton paragraph used to fill gaps where one or
 *  more contiguous sections haven't streamed in yet. Consecutive
 *  missing sections collapse into one skeleton — see {@link buildItems}. */
function SkeletonParagraph() {
  return (
    <div className="my-6 animate-pulse space-y-3" aria-hidden>
      {[100, 92, 96, 70].map((w, i) => (
        <div key={i} className="h-4 rounded bg-muted" style={{ width: `${w}%` }} />
      ))}
    </div>
  );
}

/**
 * Per-section rendering used while sections are still streaming.
 * Renders one ReactMarkdown call per arrived section
 * (so each section's `hasLatex` flag is honoured locally) and collapses
 * each contiguous run of missing sections into a single animated
 * skeleton paragraph. Headings get the ids from `sectionHeadings`, so the
 * table of contents works before the article is complete.
 *
 * Once the workflow finishes, ArticleReader switches back to the
 * canonical `ArticleMarkdown` render of the assembled `content`.
 */
export default function StreamingArticleBody({ sectionsTotal, sections }: Props) {
  const items: React.ReactNode[] = [];
  let inGap = false;
  let gapKey = 0;

  for (let i = 0; i < sectionsTotal; i++) {
    const sec = sections[i];
    if (sec == null) {
      if (!inGap) {
        items.push(<SkeletonParagraph key={`gap-${gapKey++}`} />);
        inGap = true;
      }
      continue;
    }
    inGap = false;
    const { remarkPlugins, rehypePlugins } = buildMarkdownPlugins(sec.hasLatex);
    items.push(
      <ReactMarkdown
        key={`sec-${i}`}
        remarkPlugins={remarkPlugins}
        rehypePlugins={[...rehypePlugins, [rehypeHeadingIds, { section: i }]]}
      >
        {sectionMarkdown(sec)}
      </ReactMarkdown>
    );
  }

  // No sections yet (planning fired but nothing has completed) — keep
  // the reader on a single placeholder rather than an empty article.
  if (items.length === 0) {
    items.push(<SkeletonParagraph key="empty" />);
  }

  return <article className={BASE_CLASS}>{items}</article>;
}
