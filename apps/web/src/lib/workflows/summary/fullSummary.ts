import { z } from 'zod';

import { FULL_LAYOUT_RULE, SECTION_BODIES } from '@/lib/workflows/summary/promptSections';

/**
 * The full summary is generated as a list of key points and rendered to
 * markdown here, not written by the model as one block of text. With a
 * single text field the model can close the field at any paragraph
 * break, and in Chinese and Japanese it stopped after the first key
 * point in about 1 of 20 runs. Rendering in code also keeps the
 * numbering consistent.
 *
 * Property order matters: `layout` and `opening` come before `points`
 * so the text can be rendered while the points are still streaming in.
 */
export function buildFullSummarySchema(hasLatexDescription: string) {
  return z.object({
    layout: z.enum(['numbered', 'paragraphs']).describe(FULL_LAYOUT_RULE),
    opening: z
      .string()
      .describe(
        'For the numbered layout: one sentence that says what the list is. For the paragraphs layout: an empty string.'
      ),
    points: z
      .array(
        z.object({
          point: z
            .string()
            .describe('The key point, stated in one plain sentence without any formatting.'),
          support: z
            .string()
            .describe(
              'One or two sentences with the most valuable material the video attaches to this point. Continues from the point sentence without repeating it.'
            ),
        })
      )
      .describe(SECTION_BODIES.full),
    hasLatex: z.boolean().describe(hasLatexDescription),
  });
}

/** Full summary output, possibly still streaming in. */
export interface FullSummaryOutput {
  layout?: string;
  opening?: string;
  points?: readonly ({ point?: string; support?: string } | undefined)[];
  hasLatex?: boolean;
}

/** Ideographs, kana, and full-width punctuation: scripts written
 *  without spaces between sentences. Korean uses spaces. */
const UNSPACED_SCRIPT = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const CJK_SENTENCE_END = /[。！？]$/;

function toSingleParagraph(text: string): string {
  return text.trim().replace(/\s*\n\s*/g, ' ');
}

/** Bold a point. A CJK sentence mark goes outside the bold: CommonMark
 *  doesn't close `**` between punctuation and a letter, so
 *  `**要点。**说明` would show its asterisks in some renderers. */
function boldPoint(point: string): string {
  const text = point.replaceAll('**', '');
  const mark = text.match(CJK_SENTENCE_END)?.[0] ?? '';
  return `**${text.slice(0, text.length - mark.length)}**${mark}`;
}

function renderPoint(rawPoint: string, rawSupport: string, numbered: boolean): string {
  const point = toSingleParagraph(rawPoint);
  const support = toSingleParagraph(rawSupport);
  const lead = numbered ? boldPoint(point) : point;
  if (support.length === 0) {
    return lead;
  }
  const separator =
    UNSPACED_SCRIPT.test(point.slice(-1)) || UNSPACED_SCRIPT.test(support[0]) ? '' : ' ';
  return `${lead}${separator}${support}`;
}

/**
 * Render the full summary to markdown. Streaming-safe: the text of a
 * partial output is a prefix of the text of any later one. A point is
 * held back until its support begins, because only then is the point
 * sentence known to be complete.
 */
export function renderFullSummary(full: FullSummaryOutput): string {
  const numbered = full.layout === 'numbered';
  const blocks: string[] = [];
  if (numbered && full.opening != null && full.opening.trim().length > 0) {
    blocks.push(toSingleParagraph(full.opening));
  }
  let number = 0;
  for (const entry of full.points ?? []) {
    if (entry?.point == null || entry.support == null || entry.point.trim().length === 0) {
      continue;
    }
    number += 1;
    const text = renderPoint(entry.point, entry.support, numbered);
    blocks.push(numbered ? `${number}. ${text}` : text);
  }
  return blocks.join('\n\n');
}

/**
 * A full summary shorter than this multiple of the short one is
 * "thin": the model stopped after its first key point. Measured ratios
 * are bimodal (below 1.8 or above 2.3), so 2 separates them cleanly.
 */
export const THIN_RATIO = 2;

export function isThinSummary(summary: { short: string; full: string }): boolean {
  return summary.full.length < THIN_RATIO * summary.short.length;
}
