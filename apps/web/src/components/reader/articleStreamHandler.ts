/**
 * Event handler for the NDJSON wire protocol that carries article
 * generation:
 *
 *   - `{ phase: 'generating' }` once the workflow's generation step
 *     starts
 *   - `{ phase: 'planning', sectionsTotal }` once the outline is ready
 *   - `{ section, topic, body, hasLatex }` per section, in the order
 *     they finish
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

export interface ArticleStreamSetters {
  setContent: (s: string) => void;
  setHasLatex: (b: boolean) => void;
  setSectionsTotal: (n: number | null) => void;
  setSectionsReady: (n: number) => void;
  /** Lets the UI render sections as they arrive, with skeletons in the
   *  gaps, instead of waiting for the whole article. */
  onSection: (index: number, state: SectionState) => void;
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

export function createArticleStreamHandler(setters: ArticleStreamSetters): ArticleStreamHandler {
  let content = '';
  let isPlanned = false;
  const sections = new Map<number, SectionState>();
  let sawDone = false;
  let error: string | null = null;

  const updateContent = (next: string) => {
    content = next;
    setters.setContent(next);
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
    }

    if (
      typeof e.section === 'number' &&
      typeof e.topic === 'string' &&
      typeof e.body === 'string'
    ) {
      const section = { topic: e.topic, body: e.body, hasLatex: e.hasLatex === true };
      sections.set(e.section, section);
      setters.setSectionsReady(sections.size);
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
