import type { ArticleStyle } from '@readtube/database';

import type { TranscriptSegment } from '@/lib/platforms/types';

export interface ArticleWorkflowInput {
  transcriptId: string;
  style: ArticleStyle;
  /** Target language; null = original. */
  language: string | null;

  segments: TranscriptSegment[];
  videoTitle: string;
  channelName: string;
  /**
   * Detected source language for "Original" requests; null for
   * explicit target-language requests since those force translation.
   */
  sourceLanguage: string | null;
  /**
   * Optional pointer to the row in `UserRequest` that triggered this
   * workflow. Set by the route's normal-generate path so the persist
   * step can backfill `usage` and `completed_at`; the revert step
   * flips it to FAILED on error. Nullable so force-regen runs and
   * any in-flight workflows that started before this column existed
   * keep working.
   */
  userRequestId?: string | null;
}

export interface GeneratedArticle {
  content: string;
  hasLatex: boolean;
  /** Token usage summed over all model calls. Best-effort. */
  usage: unknown;
}

/** What the reader sees of the overview until there is text to read. */
export interface ArticleOverviewPreview {
  about: string;
  speakers: { name: string; role: string }[];
}

export type ArticleStreamEvent =
  // Emitted once when the generation step begins, before any model
  // call. Lets the client tell "workflow still queued" apart from
  // "model is reading the transcript" in its progress box.
  | { phase: 'generating' }
  // The overview so far. Each one replaces the one before:
  | { overview: ArticleOverviewPreview }
  // The outline is ready and the sections are being written:
  | { phase: 'planning'; sectionsTotal: number; headings: string[] }
  // One per section, in the order they finish. The opening section is
  // also sent while it is being written, marked as partial:
  | { section: number; topic: string; body: string; hasLatex: boolean; isPartial?: true }
  // The whole article, also sent by cache replays:
  | { delta: string }
  | { hasLatex: boolean }
  // Terminal:
  | { type: 'done' }
  | { error: string };

export interface GenerationContext {
  writer: Pick<WritableStreamDefaultWriter<ArticleStreamEvent>, 'write'>;
  /** Default: `DEFAULT_AI_MODEL`. */
  model?: string;
}
