/** Recorded on every generated row. Bump on any prompt or schema change, and
 *  rerun the summary benchmark (`benchmark/summary/README.md`). */
export const SUMMARY_PROMPT_VERSION = 'v12';

export type SummaryField = 'headline' | 'short' | 'full';
// Order matters: it sets both the prompt section order and the JSON
// schema property order, and the model generates fields in schema
// order. `full` deliberately precedes `short` — the model writes the
// rich summary directly from the transcript first, then distills the
// short one from it. The reverse order anchored the full summary on
// the just-written digest and it came out barely longer.
export const SUMMARY_FIELDS: readonly SummaryField[] = ['headline', 'full', 'short'] as const;

/**
 * Per-field generation rules. Single source of truth for the model-facing
 * text: buildSummaryPrompt embeds these as prompt sections, and
 * buildSummarySchema (schema.ts) reuses them as the structured-output field
 * descriptions, so the two can never drift apart.
 */
export const SECTION_BODIES: Record<SummaryField, string> = {
  headline: `HEADLINE — a very short newspaper-style title.
- Title style, not a sentence.
- Under 10 words. Shorter is better.
- Plain text only — no markdown, no surrounding quotes, no "Title:" prefix.`,
  short: `SHORT SUMMARY — a one-paragraph digest of 3-5 sentences.
- First sentence: the essential point.
- The rest: the most important supporting context and arguments.
- Big picture only — leave out specific examples, numbers, and step-by-step details.
- Plain prose. No headings, no lists, no preamble.`,
  full: `FULL SUMMARY — the key points the video makes, each with its support. A reader who finishes it knows what the video says without watching it.
- One entry per key point, NOT per section of the transcript. As many as the video actually has: fold minor points into the key point they support, but never leave out something the video spends real time on.
- For each: state the point in a sentence, then support it in one or two sentences with the most valuable material the video attaches to it, whatever form it takes — reasoning, an example, data, a story, a demonstration, a caveat, a consequence, advice. Choose the one piece that best makes the point clear or convincing; do not list the others.
- Every sentence must tell the reader something new. Do not restate the point, explain what an example shows, or add a closing remark about its significance.
- When several points make the same claim about different cases (age groups, products, examples), write one point that covers them.
- Drop repetition, filler, sponsor reads, and off-topic tangents entirely. If the video is thin, few entries are fine — never pad.
- Write it directly from the transcript — never as an expansion of the short summary.
- No headings. Occasional bold or italics for emphasis are fine.`,
};

/** How the model picks between a numbered list and paragraphs. */
export const FULL_LAYOUT_RULE = `Imagine shuffling the points. "paragraphs" if the result would no longer make sense, because the points tell a story in order or build one argument step by step. "numbered" if each point would still stand on its own (separate lessons, tips, reasons, rankings, news items), or if the points are steps the reader would follow.`;

export const SHORT_FULL_DISTINCTION =
  'The field order is deliberate: write the FULL summary first, directly from the transcript, then distill the SHORT summary from the full. The two differ in altitude, not just length — the full presents each key point with the most valuable material the video attaches to it; the short keeps only the core point and the most important context.';
