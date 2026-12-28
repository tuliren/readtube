'use client';

import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { countWords } from '@/lib/format/wordCount';
import { languageQueryFragment } from '@/lib/language/prompt';
import { parseMarkdownDocument } from '@/lib/markdownFrontmatter';
import { consumeNdjsonStream } from '@/lib/reader/consumeNdjsonStream';
import { extractArticleHeadings } from '@/lib/reader/extractArticleHeadings';
import type { GenerationStage } from '@/lib/reader/generationProgress';
import {
  type TranscriptOutcome,
  prepareTranscript,
  transcriptOutcomeFromResponse,
} from '@/lib/reader/prepareTranscript';
import { useFollowBottom } from '@/lib/reader/useFollowBottom';
import { isDevelopment } from '@/lib/vercelEnv';

import ArticleMarkdown from './ArticleMarkdown';
import ArticlePreview from './ArticlePreview';
import ExportMarkdownButtons from './ExportMarkdownButtons';
import FloatingToc from './FloatingToc';
import GenerationProgressBox from './GenerationProgressBox';
import LanguagePicker from './LanguagePicker';
import RegenerateButton from './RegenerateButton';
import StreamingArticleBody from './StreamingArticleBody';
import TranscriptFallbackStep from './TranscriptFallbackStep';
import type { TranscriptStatus } from './VideoReader';
import {
  type ArticlePreviewState,
  EMPTY_PREVIEW,
  type SectionState,
  createArticleStreamHandler,
  sectionHeadings,
} from './articleStreamHandler';

interface Props {
  videoDbId: string;
  /** Used as the slug for the exported markdown file's name. */
  videoTitle: string;
  /** Shared transcript availability lifted from VideoReader. See the
   *  matching prop on SummaryReader for the longer explanation. */
  transcriptStatus: TranscriptStatus;
  onTranscriptStatusChange: (next: TranscriptStatus) => void;
  /** Reports per-language article availability up to VideoReader.
   *  Fires once per fetch resolution: `available=true` on the GET
   *  cache hit and after a successful generation, `available=false`
   *  on the 404 / fetch-error path. VideoReader uses this both to
   *  flip the Article tab dot blue (any language available) and to
   *  gate the Share link on whether the *currently selected*
   *  language has content. */
  onArticleAvailability: (language: string | null, available: boolean) => void;
  /** Reports the article word count up to VideoReader so the Article
   *  tab header can render the reading time badge. Fires on every
   *  markdown change, so the badge updates live as content streams. */
  onArticleWordsChange: (words: number) => void;
  /** Reports whether a generation is currently writing into this
   *  tab. VideoReader uses it to swap the reading-time badge for a
   *  spinner so the badge doesn't tick up dishonestly as partial
   *  deltas land. Covers both the POST-driven `'streaming'` state
   *  and the GET-tap-in path that lands in the same state. */
  onArticleGeneratingChange: (generating: boolean) => void;
  /** When true, fetch from the unauthenticated public endpoint and
   *  render a read-only view — no generate affordance. */
  publicMode?: boolean;
  /** Controlled picker selection lifted to VideoReader so Summary and
   *  Article stay in sync and the Share link can append the same
   *  `?language=`. null = Original. */
  selectedLanguage: string | null;
  onLanguageChange: (next: string | null) => void;
}

// 'needs-transcript': a Generate click found no captions; the tab
// shows the AI-transcription choice until the user decides.
type Status = 'checking' | 'idle' | 'streaming' | 'needs-transcript' | 'done' | 'error';

const STYLE = 'NARRATIVE';

export default function ArticleReader({
  videoDbId,
  videoTitle,
  transcriptStatus,
  onTranscriptStatusChange,
  onArticleAvailability,
  onArticleWordsChange,
  onArticleGeneratingChange,
  publicMode = false,
  selectedLanguage,
  onLanguageChange,
}: Props) {
  const apiBase = publicMode ? '/api/public/videos' : '/api/videos';
  const [status, setStatus] = useState<Status>('checking');
  const [content, setContent] = useState('');
  const [hasLatex, setHasLatex] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Null / 0 until the outline is ready, and in cache replays.
  const [sectionsTotal, setSectionsTotal] = useState<number | null>(null);
  const [sectionsReady, setSectionsReady] = useState(0);
  // Per-section state used to render section bodies + skeletons in the
  // gaps while the article is still streaming. Populated by the stream
  // handler's `onSection` callback.
  const [sectionStates, setSectionStates] = useState<Record<number, SectionState>>({});
  // Shown below the progress box until the first text arrives.
  const [preview, setPreview] = useState<ArticlePreviewState>(EMPTY_PREVIEW);
  // What the progress box says before sections are planned. After that,
  // the box counts the sections instead.
  const [stage, setStage] = useState<GenerationStage>({ kind: 'starting' });

  // Auto-scroll the reader to the bottom while content streams in,
  // unless the user has scrolled away — the hook tracks that on its
  // own and resumes following if the user scrolls back near the end.
  const followBottomRef = useFollowBottom(status === 'streaming', [content]);

  useEffect(() => {
    let cancelled = false;
    setStatus('checking');
    setContent('');
    setHasLatex(false);
    setErrorMessage(null);
    setSectionsTotal(null);
    setSectionsReady(0);
    setSectionStates({});
    setPreview(EMPTY_PREVIEW);

    const langFragment = languageQueryFragment(selectedLanguage);
    const url = `${apiBase}/${videoDbId}/article?style=${STYLE}&${langFragment}`;

    (async () => {
      let res: Response;
      try {
        res = await fetch(url);
      } catch {
        if (!cancelled) {
          setStatus('idle');
          onArticleAvailability(selectedLanguage, false);
        }
        return;
      }
      if (cancelled) {
        return;
      }
      if (res.status === 404 || !res.ok) {
        setStatus('idle');
        onArticleAvailability(selectedLanguage, false);
        return;
      }

      // Server signals "active workflow streaming" via the NDJSON
      // content-type. Tap into the stream so a refresh mid-generation
      // sees live progress instead of bouncing back to the Generate
      // button — see runRegistry on the server side.
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('application/x-ndjson')) {
        if (res.body == null) {
          setErrorMessage('No response body from server.');
          setStatus('error');
          return;
        }

        // Switch into streaming UX. Mirrors handleGenerate's setup so
        // the rendered article markdown grows live as events arrive.
        setStatus('streaming');
        setStage({ kind: 'resuming' });
        setContent('');
        setHasLatex(false);
        setSectionsTotal(null);
        setSectionsReady(0);
        setSectionStates({});
        setPreview(EMPTY_PREVIEW);

        const handler = createArticleStreamHandler({
          setContent,
          setHasLatex,
          setSectionsTotal,
          setSectionsReady,
          onSection: (i, state) => setSectionStates((prev) => ({ ...prev, [i]: state })),
          setPreview,
          onGenerating: () => setStage({ kind: 'drafting' }),
        });
        await consumeNdjsonStream(res.body, handler.onEvent);

        const finalState = handler.getState();
        if (cancelled) {
          return;
        }
        if (finalState.error != null) {
          setErrorMessage(finalState.error);
          setStatus('error');
          return;
        }
        if (!finalState.sawDone) {
          setErrorMessage(
            'Generation ended unexpectedly. Please refresh in a moment, or try again.'
          );
          setStatus('error');
          return;
        }
        if (!finalState.content.trim()) {
          setErrorMessage('No content was generated. Please try again.');
          setStatus('error');
          return;
        }
        setStatus('done');
        onArticleAvailability(selectedLanguage, true);
        return;
      }

      // application/json — cached Article row.
      const data = (await res.json()) as { content: string };
      if (cancelled) {
        return;
      }
      // Stored content carries a YAML frontmatter with hasLatex.
      // If the stored body happens to start with `---\n` but lacks
      // a closing fence (malformed / pre-migration), fall back to
      // the raw string so the user sees *something* rather than a
      // blank panel.
      const parsed = parseMarkdownDocument(data.content);
      setContent(parsed.frontmatterPending ? data.content : parsed.content);
      setHasLatex(parsed.properties.hasLatex === true);
      setStatus('done');
      // Cache hit — flip the parent's Article tab dot to blue
      // immediately, regardless of which tab the user is on. Also
      // marks this language as available so VideoReader can show
      // the Share button.
      onArticleAvailability(selectedLanguage, true);
    })();

    return () => {
      cancelled = true;
    };
  }, [videoDbId, onArticleAvailability, apiBase, selectedLanguage]);

  // Mirror the local streaming status up to VideoReader so the tab
  // header can swap the (mid-stream-misleading) reading-time badge
  // for a spinner. `'streaming'` covers both the POST-driven path
  // and the GET-tap-in path that flips into the same status when
  // the mount fetch sees NDJSON.
  useEffect(() => {
    onArticleGeneratingChange(status === 'streaming');
  }, [status, onArticleGeneratingChange]);

  // Stream the article word count up to VideoReader so the Article
  // tab header can render the reading-time badge. Fires on every
  // content change, including incremental streaming updates.
  useEffect(() => {
    onArticleWordsChange(countWords(content));
  }, [content, onArticleWordsChange]);

  // Recomputed on every content change so the TOC keeps up while the
  // article streams in. Cheap — one regex pass per line. Declared up
  // here with the other hooks so it stays above the status-specific
  // early returns below; moving it lower would trip rules-of-hooks.
  // The ids must match the body on screen: section by section while the
  // article is being written, one document after that.
  const isStreaming = status === 'streaming';
  const showsSections = isStreaming && sectionsTotal != null;
  const tocItems = useMemo(
    () => (showsSections ? sectionHeadings(sectionStates) : extractArticleHeadings(content)),
    [showsSections, sectionStates, content]
  );

  // Route a transcript-related outcome into the tab's state. Returns
  // true only when the transcript is ready and generation can go on.
  // See SummaryReader for the per-outcome rationale.
  function applyTranscriptOutcome(outcome: TranscriptOutcome): boolean {
    if (outcome.kind === 'ready') {
      return true;
    }
    if (outcome.kind === 'no-captions') {
      setStatus('needs-transcript');
      return false;
    }
    if (outcome.kind === 'scheduled') {
      toast.warning(outcome.message);
      setStatus('idle');
      return false;
    }
    setErrorMessage(outcome.message);
    setStatus('error');
    return false;
  }

  async function handleGenerate(opts: { force?: boolean; transcriptReady?: boolean } = {}) {
    setStatus('streaming');
    setContent('');
    setHasLatex(false);
    setErrorMessage(null);
    setSectionsTotal(null);
    setSectionsReady(0);
    setSectionStates({});
    setPreview(EMPTY_PREVIEW);

    try {
      // Fetch the transcript as its own step so the progress box can
      // say so; the generate POST would otherwise fold the upstream
      // caption lookup into one long silent wait.
      if (transcriptStatus !== 'present' && opts.transcriptReady !== true) {
        setStage({ kind: 'transcript' });
        if (!applyTranscriptOutcome(await prepareTranscript(videoDbId))) {
          return;
        }
        // Broadcast 'present' so the Transcript tab loads it the
        // moment the user switches over.
        onTranscriptStatusChange('present');
      }

      setStage({ kind: 'starting' });
      const langFragment = languageQueryFragment(selectedLanguage);
      const res = await fetch(
        `/api/videos/${videoDbId}/article${langFragment ? `?${langFragment}` : ''}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ style: STYLE, force: opts.force === true }),
        }
      );

      if (!res.ok) {
        // The route runs ensureTranscript too; it only fails here if
        // the transcript vanished between the two calls.
        const outcome = await transcriptOutcomeFromResponse(res);
        if (outcome != null) {
          applyTranscriptOutcome(outcome);
          return;
        }
        const body = await res.json().catch(() => ({ error: 'Failed to generate article.' }));
        setErrorMessage(body.error ?? 'Failed to generate article.');
        setStatus('error');
        return;
      }

      if (!res.body) {
        setErrorMessage('No response body from server.');
        setStatus('error');
        return;
      }

      // Stream is open; the workflow may still be queued until it
      // emits `phase: 'generating'`. Cache replays skip straight to
      // deltas.
      setStage({ kind: 'queued' });

      // See articleStreamHandler.ts for the event vocabulary.
      const handler = createArticleStreamHandler({
        setContent,
        setHasLatex,
        setSectionsTotal,
        setSectionsReady,
        onSection: (i, state) => setSectionStates((prev) => ({ ...prev, [i]: state })),
        setPreview,
        onGenerating: () => setStage({ kind: 'drafting' }),
      });
      await consumeNdjsonStream(res.body, handler.onEvent);
      const finalState = handler.getState();

      if (finalState.error != null) {
        setErrorMessage(finalState.error);
        setStatus('error');
        return;
      }
      if (!finalState.sawDone) {
        // Stream closed without an explicit terminator. Could be a
        // workflow-runtime hiccup, a function timeout that bypassed
        // the terminal step, or a network drop. Don't trust the
        // accumulated content as a finished article — the workflow
        // may still be running and persisting in the background, and
        // a refresh will pick it up via the existing-article GET if
        // it does land.
        setErrorMessage('Generation ended unexpectedly. Please refresh in a moment, or try again.');
        setStatus('error');
        return;
      }
      if (!finalState.content.trim()) {
        setErrorMessage('No content was generated. Please try again.');
        setStatus('error');
        return;
      }

      setStatus('done');
      // Tell the parent the Article tab now has content for the
      // current language so its tab dot can flip from red → blue
      // and the Share button can appear, without waiting for a
      // refresh.
      onArticleAvailability(selectedLanguage, true);
    } catch (err) {
      console.error('[ArticleReader] stream error:', err);
      setErrorMessage(err instanceof Error ? err.message : 'Failed to generate article.');
      setStatus('error');
    }
  }

  // Picker bar is rendered above any actionable state (skipped while
  // checking, never in public mode where the route always returns
  // Original). Disabled during streaming. Styling matches
  // SummaryReader's pickerBar so the empty / loaded state of both tabs
  // looks identical.
  const pickerBar =
    !publicMode && status !== 'checking' ? (
      <div className="mb-4 flex items-center justify-end">
        <LanguagePicker
          value={selectedLanguage}
          onChange={onLanguageChange}
          disabled={status === 'streaming'}
        />
      </div>
    ) : null;

  if (status === 'checking') {
    return (
      <div className="animate-pulse space-y-4 py-4">
        {[100, 80, 95, 70, 85].map((w, i) => (
          <div key={i} className="h-4 rounded bg-muted" style={{ width: `${w}%` }} />
        ))}
      </div>
    );
  }

  if (status === 'idle') {
    if (publicMode) {
      return (
        <div className="py-8 text-center text-sm text-muted-foreground">No article available.</div>
      );
    }
    if (transcriptStatus === 'unavailable') {
      return (
        <div className="py-8 text-center text-sm text-muted-foreground">
          No transcript is available for this video, so an article can&rsquo;t be generated.
        </div>
      );
    }
    return (
      <div>
        {pickerBar}
        <div className="py-8 text-center">
          <p className="mb-4 text-sm text-muted-foreground">
            Generate a clean, readable article from the transcript.
          </p>
          <button
            onClick={() => handleGenerate()}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Generate article
          </button>
        </div>
      </div>
    );
  }

  if (status === 'needs-transcript') {
    return (
      <div>
        {pickerBar}
        <TranscriptFallbackStep
          videoDbId={videoDbId}
          subject="article"
          onReady={() => {
            onTranscriptStatusChange('present');
            void handleGenerate({ transcriptReady: true });
          }}
          onCancel={() => setStatus('idle')}
        />
      </div>
    );
  }

  if (status === 'error') {
    if (publicMode) {
      return (
        <div className="py-8 text-center text-sm text-muted-foreground">
          {errorMessage ?? 'Article is not available.'}
        </div>
      );
    }
    return (
      <div>
        {pickerBar}
        <div className="py-8 text-center">
          <p className="mb-4 text-sm text-muted-foreground">{errorMessage}</p>
          <button
            onClick={() => handleGenerate()}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  // Regenerate is a dev-only escape hatch — costs tokens, can produce
  // different output every time, not a user-facing affordance. Gated
  // on non-prod AND non-public so it never renders on app.readtube
  // deploys or public-share pages.
  const showRegenerate = isDevelopment() && !publicMode;

  const trimmedContent = content.trim();
  const hasText = trimmedContent.length > 0;
  // The progress box covers the wait before any text, then stays (with
  // real section counts) below the sections as they land, since those
  // arrive in whole-section jumps.
  const showProgressBox = isStreaming && (sectionsTotal != null || !hasText);
  const progressStage: GenerationStage =
    sectionsTotal != null ? { kind: 'writing', sectionsReady, sectionsTotal } : stage;

  return (
    <div ref={followBottomRef}>
      <div className="mb-4 flex items-center justify-end gap-3">
        {!publicMode && (
          <LanguagePicker
            value={selectedLanguage}
            onChange={onLanguageChange}
            disabled={isStreaming}
          />
        )}
        {showRegenerate && (
          <RegenerateButton
            onClick={() => handleGenerate({ force: true })}
            disabled={isStreaming}
            title="Regenerate article"
          />
        )}
        <ExportMarkdownButtons
          getContent={() => trimmedContent}
          filename={`${videoTitle}-article`}
          disabled={!hasText || isStreaming}
        />
      </div>
      {showsSections ? (
        // Skeletons for every planned section would just repeat the
        // box's message; wait for the first real one.
        hasText && <StreamingArticleBody sectionsTotal={sectionsTotal} sections={sectionStates} />
      ) : (
        <ArticleMarkdown hasLatex={hasLatex} enableHeadingIds>
          {content}
        </ArticleMarkdown>
      )}
      {/* Below the body so auto-follow keeps it in view as sections
          land above it; before any text the body is empty
          and it sits right under the toolbar. */}
      {showProgressBox && (
        <div className={hasText ? 'mt-6' : undefined}>
          <GenerationProgressBox stage={progressStage} subject="article" />
        </div>
      )}
      {isStreaming && !hasText && <ArticlePreview {...preview} />}
      {isStreaming && !showProgressBox && (
        <div className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
          Generating…
        </div>
      )}
      <FloatingToc items={tocItems} variant="headings" />
    </div>
  );
}
