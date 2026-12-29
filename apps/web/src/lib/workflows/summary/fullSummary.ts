import { z } from 'zod';

import {
  FULL_FORMAT_RULE,
  HIGHLIGHT_RULE,
  SECTION_BODIES,
} from '@/lib/workflows/summary/promptSections';

/**
 * The full summary is generated as a list of blocks, each a paragraph
 * or a list of points, and rendered to markdown here, not written by
 * the model as one block of text. With a single text field the model
 * can close the field at any paragraph break, and in Chinese and
 * Japanese it stopped after the first key point in about 1 of 20 runs.
 * Rendering in code also keeps the numbering consistent.
 *
 * Paragraphs and lists have separate shapes, so a list can't come back
 * without items. With one shape for both, about 2% of summaries had a
 * sentence announcing a list and nothing under it.
 *
 * A paragraph is cut at its highlights, the phrases shown in bold, so
 * none can come back without one. Asked to bold phrases inside the
 * text, the model skipped some paragraphs and bolded whole sentences;
 * asked to name them separately, it rarely repeated the exact words.
 *
 * Property order matters: `kind` comes before the text it formats, and
 * the pieces of a paragraph come in reading order, so a block can be
 * rendered while it is still streaming in.
 */
export function buildFullSummarySchema(hasLatexDescription: string) {
  const paragraph = z.object({
    kind: z.literal('paragraph').describe(FULL_FORMAT_RULE),
    segments: z
      .array(
        z.object({
          text: z
            .string()
            .describe(
              'The paragraph up to the highlight. Usually ends in the middle of a sentence. Empty only if the paragraph opens with the highlight.'
            ),
          highlight: z.string().describe(HIGHLIGHT_RULE),
        })
      )
      .min(1)
      .describe('One segment, or two if the paragraph makes two main points.'),
    rest: z
      .string()
      .describe(
        'The paragraph after the last highlight, starting with the rest of its sentence. Reading the segments and this in order gives one connected paragraph.'
      ),
  });
  const list = z.object({
    kind: z.literal('list').describe(FULL_FORMAT_RULE),
    text: z.string().describe('One sentence that says what the list is.'),
    items: z
      .array(
        z.object({
          point: z
            .string()
            .describe('The item, stated in one plain sentence without any formatting.'),
          support: z
            .string()
            .describe(
              'One or two sentences with the most valuable material the video attaches to this item. Continues from the point sentence without repeating it.'
            ),
        })
      )
      .min(1)
      .describe('Every item of the list.'),
  });
  return z.object({
    blocks: z.array(z.union([paragraph, list])).describe(SECTION_BODIES.full),
    hasLatex: z.boolean().describe(hasLatexDescription),
  });
}

/** Full summary output, possibly still streaming in. */
export interface FullSummaryOutput {
  blocks?: readonly (FullSummaryBlock | undefined)[];
  hasLatex?: boolean;
}

export interface FullSummaryBlock {
  kind?: string;
  /** Paragraphs only. */
  segments?: readonly ({ text?: string; highlight?: string } | undefined)[];
  rest?: string;
  /** Lists only. */
  text?: string;
  items?: readonly ({ point?: string; support?: string } | undefined)[];
}

/** Ideographs, kana, and full-width punctuation: scripts written
 *  without spaces between sentences. Korean uses spaces. */
const UNSPACED_SCRIPT = /[\u3000-\u30ff\u3400-\u9fff\uff00-\uffef]/;
const CJK_SENTENCE_END = /[。！？]$/;

function toSingleParagraph(text: string): string {
  return text.trim().replace(/\s*\n\s*/g, ' ');
}

/** Text without bold of its own. A trailing `*` may be half of a marker
 *  that is still streaming in. */
function stripBold(text: string): string {
  return text.replaceAll('**', '').replace(/\*$/, '');
}

/** Whether two pieces of a sentence need the space the model left out
 *  between them: not before punctuation, nor in scripts without spaces. */
function needsSpace(before: string, after: string): boolean {
  return (
    /[^\s([{$"“'‘/—-]$/.test(before) &&
    /^[^\s.,;:!?)\]}%"”'’/—-]/.test(after) &&
    !UNSPACED_SCRIPT.test(before.slice(-1)) &&
    !UNSPACED_SCRIPT.test(after[0])
  );
}

/**
 * Put a paragraph back together with its highlights in bold. A
 * highlight is held back until the piece after it begins, because only
 * then is it known to be complete.
 */
function renderParagraph({ segments = [], rest }: FullSummaryBlock): string {
  const pieces: { text: string; bold?: boolean }[] = [];
  segments.forEach((segment, index) => {
    pieces.push({ text: stripBold(segment?.text ?? '') });
    if (index < segments.length - 1 || rest != null) {
      // Spaces and end punctuation stay outside the bold.
      const [, open, phrase, close] =
        stripBold(segment?.highlight ?? '').match(/^(\s*)([\s\S]*?)([\s.,;:!?。，、；：！？]*)$/) ??
        [];
      pieces.push({ text: open ?? '' }, { text: phrase ?? '', bold: true }, { text: close ?? '' });
    }
  });
  pieces.push({ text: stripBold(rest ?? '') });

  let paragraph = '';
  let previous: (typeof pieces)[number] = { text: '' };
  for (const piece of pieces) {
    if (piece.text.length === 0) {
      continue;
    }
    const bold = piece.bold === true;
    if (needsSpace(previous.text, piece.text) || (bold && previous.bold === true)) {
      paragraph += ' ';
    }
    paragraph += bold ? `**${piece.text}**` : piece.text;
    previous = piece;
  }
  return toSingleParagraph(paragraph);
}

/** Bold a point. A CJK sentence mark goes outside the bold: CommonMark
 *  doesn't close `**` between punctuation and a letter, so
 *  `**要点。**说明` would show its asterisks in some renderers. */
function boldPoint(point: string): string {
  const text = point.replaceAll('**', '');
  const mark = text.match(CJK_SENTENCE_END)?.[0] ?? '';
  return `**${text.slice(0, text.length - mark.length)}**${mark}`;
}

function renderItem(rawPoint: string, rawSupport: string): string {
  const point = toSingleParagraph(rawPoint);
  const support = toSingleParagraph(rawSupport);
  const lead = boldPoint(point);
  if (support.length === 0) {
    return lead;
  }
  const separator =
    UNSPACED_SCRIPT.test(point.slice(-1)) || UNSPACED_SCRIPT.test(support[0]) ? '' : ' ';
  return `${lead}${separator}${support}`;
}

/**
 * Render the full summary to markdown. Streaming-safe: the text of a
 * partial output is a prefix of the text of any later one. A list item
 * is held back until its support begins, because only then is the point
 * sentence known to be complete.
 */
export function renderFullSummary(full: FullSummaryOutput): string {
  const parts: string[] = [];
  for (const block of full.blocks ?? []) {
    if (block?.kind == null) {
      continue;
    }
    const text =
      block.kind === 'list'
        ? toSingleParagraph(stripBold(block.text ?? ''))
        : renderParagraph(block);
    if (text.length > 0) {
      parts.push(text);
    }
    if (block.kind !== 'list') {
      continue;
    }
    let number = 0;
    for (const item of block.items ?? []) {
      if (item?.point == null || item.support == null || item.point.trim().length === 0) {
        continue;
      }
      number += 1;
      parts.push(`${number}. ${renderItem(item.point, item.support)}`);
    }
  }
  return parts.join('\n\n');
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
