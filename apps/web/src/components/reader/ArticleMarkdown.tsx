'use client';

import ReactMarkdown from 'react-markdown';

import rehypeHeadingIds from '@/lib/reader/rehypeHeadingIds';
import remarkBulletsToParagraphs from '@/lib/reader/remarkBulletsToParagraphs';

import { buildMarkdownPlugins } from './articleMarkdownPlugins';

interface Props {
  children: string;
  /** Extra classes appended to the default article styling. Used for
   *  per-caller tweaks like the muted color on short summaries. */
  className?: string;
  /** When true, enable remark-math + rehype-katex so `$…$` / `$$…$$`
   *  render as LaTeX. When false/undefined, those plugins are skipped
   *  entirely — every dollar sign stays literal, which is the correct
   *  behaviour for plain prose containing money amounts etc. */
  hasLatex?: boolean;
  /** When true, a document that consists entirely of unordered lists
   *  is rendered as plain paragraphs — one per bullet — instead of a
   *  bulleted list. Fallback for summaries the model wrote entirely as
   *  bullets, mostly full summaries from before prompt v12. Mixed
   *  documents (prose + list) are left untouched, so legitimate lists
   *  keep their bullets. Off by default; only summaries opt in — the
   *  Article tab renders lists as authored. */
  bulletsToParagraphs?: boolean;
  /** When true, tag `##` / `###` headings with line-based DOM ids so
   *  `FloatingToc` can jump to them. Off by default: the Summary and
   *  Article tabs share this renderer but sit in the DOM at the same
   *  time (toggled via CSS `hidden`, not unmounted), so if every
   *  instance stamped ids a `toc-h2-1` in the Summary tab would shadow
   *  `toc-h2-1` in the Article tab and `document.getElementById` would
   *  return a hidden heading. Only the Article tab opts in. */
  enableHeadingIds?: boolean;
}

const BASE_CLASS =
  'prose prose-gray dark:prose-invert max-w-none font-sans text-[17px] leading-[1.8]';

/**
 * Shared Markdown renderer for AI-generated reader content (summaries,
 * articles). The remark/rehype plugin set lives in
 * `articleMarkdownPlugins` so this and the streaming renderer stay in
 * lockstep; see that module for the LaTeX-gating and CJK-emphasis
 * rationale.
 *
 * Safety: react-markdown does not parse raw HTML by default, so
 * `<script>alert(1)</script>` in the source becomes a text node,
 * never an element. No sanitizer needed.
 */
export default function ArticleMarkdown({
  children,
  className,
  hasLatex,
  bulletsToParagraphs,
  enableHeadingIds,
}: Props) {
  const { remarkPlugins, rehypePlugins } = buildMarkdownPlugins(hasLatex === true);
  return (
    <article className={className != null ? `${BASE_CLASS} ${className}` : BASE_CLASS}>
      <ReactMarkdown
        remarkPlugins={
          bulletsToParagraphs === true
            ? [...remarkPlugins, remarkBulletsToParagraphs]
            : remarkPlugins
        }
        rehypePlugins={
          enableHeadingIds === true ? [...rehypePlugins, rehypeHeadingIds] : rehypePlugins
        }
      >
        {children}
      </ReactMarkdown>
    </article>
  );
}
