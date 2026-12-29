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
 * A paragraph is written first and then quotes its highlights, the
 * phrases to show in bold. Asked to bold phrases inside the text, the
 * model skipped some paragraphs and bolded whole sentences. Asked for
 * the highlights before the text, it didn't repeat them word for word,
 * and with the text cut at each highlight the pieces didn't fit.
 *
 * Property order matters: `kind` comes before the text it formats so a
 * block can be rendered while it is still streaming in.
 */
export function buildFullSummarySchema(hasLatexDescription: string) {
  const paragraph = z.object({
    kind: z.literal('paragraph').describe(FULL_FORMAT_RULE),
    text: z.string().describe('The whole paragraph, as connected prose without any formatting.'),
    highlights: z.array(z.string()).min(1).describe(HIGHLIGHT_RULE),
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
  text?: string;
  /** Paragraphs only. */
  highlights?: readonly (string | undefined)[];
  /** Lists only. */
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

/** For finding a quote: the same length as the text, so positions
 *  carry over. */
function foldForMatch(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/** Any run of text up to punctuation that ends a clause. A comma or
 *  period inside a number doesn't. */
const CLAUSE = /(?:[^，。；：！？,.;:!?]|[,.;:!?](?=\S))+/g;
/** Share of a highlight's word pairs (character pairs in Chinese) that a
 *  clause must contain. Lower, and clauses with another point match. */
const MIN_CLAUSE_MATCH = 0.3;
/** Longer clauses are most of a sentence, too much to bold. */
const MAX_CLAUSE_LENGTH = { unspaced: 32, spaced: 110 };

function bigrams(text: string): string[] {
  const units = UNSPACED_SCRIPT.test(text)
    ? text.replace(/\s+/g, '').split('')
    : (text.match(/[^\s"',.;:!?()]+/g) ?? []);
  return units.slice(1).map((unit, index) => `${units[index]} ${unit}`);
}

interface Span {
  start: number;
  end: number;
}

/** The clause that shares the most with a highlight, if it shares enough. */
function findClosestClause(folded: string, phrase: string): Span | null {
  const wanted = bigrams(phrase);
  const maxLength = MAX_CLAUSE_LENGTH[UNSPACED_SCRIPT.test(phrase) ? 'unspaced' : 'spaced'];
  let best: Span | null = null;
  let bestScore = MIN_CLAUSE_MATCH;
  CLAUSE.lastIndex = 0;
  for (let match = CLAUSE.exec(folded); match != null; match = CLAUSE.exec(folded)) {
    const clause = match[0].trim();
    const start = match.index + match[0].indexOf(clause);
    const found = new Set(bigrams(clause));
    const score = wanted.filter((pair) => found.has(pair)).length / wanted.length;
    if (clause.length <= maxLength && score > bestScore) {
      best = { start, end: start + clause.length };
      bestScore = score;
    }
  }
  return best;
}

/** Where a highlight is in the text. The model is told to copy it, but
 *  often tightens the wording, mostly in Chinese. */
function findHighlight(folded: string, highlight: string): Span | null {
  // End punctuation stays outside the bold.
  const phrase = foldForMatch(toSingleParagraph(stripBold(highlight))).replace(
    /[\s.,;:!?。，、；：！？]+$/,
    ''
  );
  if (phrase.length === 0) {
    return null;
  }
  const start = folded.indexOf(phrase);
  return start >= 0 ? { start, end: start + phrase.length } : findClosestClause(folded, phrase);
}

/** Bold each highlight where it first occurs in the text. One that isn't
 *  there, or that overlaps an earlier one, is ignored. */
function boldHighlights(text: string, highlights: FullSummaryBlock['highlights']): string {
  const folded = foldForMatch(text);
  const spans = (highlights ?? [])
    .map((highlight) => findHighlight(folded, highlight ?? ''))
    .filter((span): span is Span => span != null)
    .sort((a, b) => a.start - b.start);
  let bolded = '';
  let position = 0;
  for (const { start, end } of spans) {
    if (start < position) {
      continue;
    }
    bolded += `${text.slice(position, start)}**${text.slice(start, end)}**`;
    position = end;
  }
  return bolded + text.slice(position);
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
 * Render the full summary to markdown. The text of a partial output is
 * a prefix of the text of any later one, except that a paragraph gets
 * its bold once the model has moved on from it. A list item is held
 * back until its support begins, because only then is the point
 * sentence known to be complete.
 */
export function renderFullSummary(full: FullSummaryOutput): string {
  const parts: string[] = [];
  const blocks = full.blocks ?? [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    if (block?.kind == null) {
      continue;
    }
    const text = toSingleParagraph(stripBold(block.text ?? ''));
    if (text.length > 0) {
      // `hasLatex` follows the blocks, so it marks the last one's end.
      const finished = index < blocks.length - 1 || full.hasLatex != null;
      parts.push(finished ? boldHighlights(text, block.highlights) : text);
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
