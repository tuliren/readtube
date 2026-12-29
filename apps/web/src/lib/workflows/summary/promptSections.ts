/** Recorded on every generated row. Bump on any prompt or schema change, and
 *  rerun the summary benchmark (`benchmark/summary/README.md`). */
export const SUMMARY_PROMPT_VERSION = 'v14';

export type SummaryField = 'headline' | 'short' | 'full';
// Order matters: it sets both the prompt section order and the JSON
// schema property order, and the model generates fields in schema
// order. It matches the reader, so a summary fills in from top to
// bottom. Writing `short` first can anchor the full summary on the
// digest; SHORT_FULL_DISTINCTION and the list of blocks
// (fullSummary.ts) guard against that. Benchmark any change here.
export const SUMMARY_FIELDS: readonly SummaryField[] = ['headline', 'short', 'full'] as const;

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
- Start by finding every key point in the transcript, from beginning to end. As many as the video actually has: fold minor points into the key point they support, but never leave out something the video spends real time on.
- State each key point, then support it in one sentence, or two if it needs them, with the most valuable material the video attaches to it, whatever form it takes — reasoning, an example, data, a story, a demonstration, a caveat, a consequence, advice. Choose the one piece that best makes the point clear or convincing; do not list the others.
- Write paragraphs by default. A paragraph is three to five sentences. It takes the two or three key points that belong together and connects them, so the reader sees how one leads to, explains, qualifies, or contradicts the next. Combining key points must not drop any of them: write another paragraph instead. It reads like a good magazine article, not like bullet points with the bullets removed: vary how sentences open, and don't make every one a standalone claim.
- Use a list only for a part of the video that is a list itself.
- Every sentence must tell the reader something new. Do not restate the point, explain what an example shows, or add a closing remark about its significance.
- When several points make the same claim about different cases (age groups, products, examples), write one point that covers them.
- Drop repetition, filler, sponsor reads, and off-topic tangents entirely. If the video is thin, a short summary is fine — never pad.
- Write it directly from the transcript — never as an expansion of the short summary.
- No headings, and no bold or other formatting in the text.`,
};

/** What the model marks for bold in each paragraph. */
export const HIGHLIGHT_RULE =
  "The words of the paragraph to show in bold, so that a reader who only skims the bold words of the summary gets the gist. Usually one entry, for the paragraph's main point, and two only if it makes two separate points. Each entry is a claim that makes sense read alone, with its subject and its ending: never a name or a topic, never cut off before the claim is complete, and never only the 'not X' half of 'not X but Y'. It is a clause or phrase inside a sentence, not a long sentence: about 5 to 15 words, or 10 to 25 characters in Chinese or Japanese. The main point is often not in the first sentence. Copy each entry character for character from the paragraph you just wrote; never reword it, shorten it, or join separate parts.";

/** How the model picks between a paragraph and a list for each block. */
export const FULL_FORMAT_RULE = `"list" only when the video itself goes through separate items one by one, and a reader might want to look up a single item: tips, steps, a ranking, products, news stories, questions answered in turn. "paragraph" for everything else, such as a story, an explanation, an argument, an opinion, or a conversation that moves from topic to topic. Making many points does not make a video a list. A summary can be all paragraphs, one list, or paragraphs with a list where the video has one.`;

export const SHORT_FULL_DISTINCTION =
  'Write the SHORT and the FULL summary each directly from the transcript. The FULL summary comes second but is not an expansion of the SHORT one: go back to the transcript and cover every key point in it, including those the short leaves out. The two differ in altitude, not just length — the full presents each key point with the most valuable material the video attaches to it; the short keeps only the core point and the most important context.';
