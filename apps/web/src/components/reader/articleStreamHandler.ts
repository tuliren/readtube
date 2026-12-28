import type { TocItem } from '@/components/reader/FloatingToc';
import { extractArticleHeadings } from '@/lib/reader/extractArticleHeadings';
import type { ArticleOverviewPreview } from '@/lib/workflows/article/types';

/**
 * Event handler for the NDJSON wire protocol that carries article
 * generation:
 *
 *   - `{ phase: 'generating' }` once the workflow's generation step
 *     starts
 *   - `{ overview }` with what is known about the video so far; each
 *     one replaces the one before
 *   - `{ phase: 'planning', sectionsTotal, headings }` once the outline
 *     is ready
 *   - `{ section, topic, body, hasLatex }` per section, in the order
 *     they finish. With `isPartial`, the section is still being written
 *     and is sent again with more text
 *   - `{ delta }` with the whole article, then `{ hasLatex }`
 *   - `{ type: 'done' }` or `{ error }`
 *
 * Cache replays send only the last three. After a `planning` event the
 * `delta` REPLACES the content built from the sections; without one,
 * deltas append.
 */
export interface SectionState {
  topic: string;
  body: string;
  hasLatex: boolean;
}

/** What the reader can look at before there is any text. */
export interface ArticlePreviewState {
  overview: ArticleOverviewPreview | null;
  headings: string[];
}

export const EMPTY_PREVIEW: ArticlePreviewState = { overview: null, headings: [] };

export interface ArticleStreamSetters {
  setContent: (s: string) => void;
  setHasLatex: (b: boolean) => void;
  setSectionsTotal: (n: number | null) => void;
  setSectionsReady: (n: number) => void;
  /** Lets the UI render sections as they arrive, with skeletons in the
   *  gaps, instead of waiting for the whole article. */
  onSection: (index: number, state: SectionState) => void;
  setPreview: (preview: ArticlePreviewState) => void;
  /** The generation step began. It carries no content, and drives the
   *  progress box shown before any text. */
  onGenerating: () => void;
}

export interface ArticleStreamHandler {
  onEvent: (event: unknown) => void;
  getState: () => { content: string; sawDone: boolean; error: string | null };
}

export function sectionMarkdown({ topic, body }: SectionState): string {
  return topic.trim().length > 0 ? `## ${topic}\n\n${body.trim()}` : body.trim();
}

/** The table of contents for the sections that have arrived so far, with
 *  the ids that `StreamingArticleBody` puts on their headings. */
export function sectionHeadings(sections: Record<number, SectionState>): TocItem[] {
  // Integer keys iterate in ascending order, whatever order they came in.
  return Object.entries(sections).flatMap(([index, section]) =>
    extractArticleHeadings(sectionMarkdown(section), Number(index))
  );
}

export function createArticleStreamHandler(setters: ArticleStreamSetters): ArticleStreamHandler {
  let content = '';
  let isPlanned = false;
  let preview = EMPTY_PREVIEW;
  const sections = new Map<number, SectionState>();
  const finished = new Set<number>();
  let sawDone = false;
  let error: string | null = null;

  const updateContent = (next: string) => {
    content = next;
    setters.setContent(next);
  };

  const updatePreview = (next: Partial<ArticlePreviewState>) => {
    preview = { ...preview, ...next };
    setters.setPreview(preview);
  };

  const onEvent: ArticleStreamHandler['onEvent'] = (raw) => {
    if (typeof raw !== 'object' || raw === null) {
      return;
    }
    const e = raw as Record<string, unknown>;

    if (e.phase === 'generating') {
      setters.onGenerating();
    }
    if (e.phase === 'planning' && typeof e.sectionsTotal === 'number') {
      isPlanned = true;
      setters.setSectionsTotal(e.sectionsTotal);
      setters.setSectionsReady(0);
      if (Array.isArray(e.headings)) {
        updatePreview({ headings: e.headings as string[] });
      }
    }
    if (typeof e.overview === 'object' && e.overview !== null) {
      updatePreview({ overview: e.overview as ArticleOverviewPreview });
    }

    if (
      typeof e.section === 'number' &&
      typeof e.topic === 'string' &&
      typeof e.body === 'string'
    ) {
      const section = { topic: e.topic, body: e.body, hasLatex: e.hasLatex === true };
      sections.set(e.section, section);
      if (e.isPartial !== true) {
        finished.add(e.section);
        setters.setSectionsReady(finished.size);
      }
      setters.onSection(e.section, section);
      updateContent(
        Array.from(sections.entries())
          .sort(([a], [b]) => a - b)
          .map(([, s]) => sectionMarkdown(s))
          .join('\n\n')
      );
    } else if (typeof e.hasLatex === 'boolean') {
      setters.setHasLatex(e.hasLatex);
    }

    if (typeof e.delta === 'string') {
      updateContent(isPlanned ? e.delta : content + e.delta);
    }
    if (typeof e.error === 'string') {
      error = e.error;
    }
    if (e.type === 'done') {
      sawDone = true;
    }
  };

  return { onEvent, getState: () => ({ content, sawDone, error }) };
}
