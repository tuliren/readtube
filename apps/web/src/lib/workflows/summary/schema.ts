import { z } from 'zod';

import { normalizeLlmJsonEscapes } from '@/lib/ai/normalizeJsonEscapes';
import {
  type FullSummaryOutput,
  buildFullSummarySchema,
  renderFullSummary,
} from '@/lib/workflows/summary/fullSummary';
import { SECTION_BODIES, type SummaryField } from '@/lib/workflows/summary/promptSections';

const HAS_LATEX_DESCRIPTION =
  'True if this field\'s content contains at least one LaTeX math formula wrapped in single or double dollar signs (e.g. $E = mc^2$ or $$\\int_0^1 x\\,dx$$). False otherwise. Dollar amounts like "$5 million" are not math and must not set this flag to true.';

// Field descriptions reuse the prompt section bodies verbatim (single
// source of truth in promptSections.ts), plus schema-only rules.
const SHORT_CONTENT_DESCRIPTION = `${SECTION_BODIES.short}\nDo not include any YAML frontmatter.`;

export function buildSummarySchema(fields: readonly SummaryField[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  if (fields.includes('headline')) {
    shape.headline = z.string().describe(SECTION_BODIES.headline);
  }
  // The model generates fields in schema property order, so this must
  // match SUMMARY_FIELDS in promptSections.ts.
  if (fields.includes('short')) {
    shape.short = z.object({
      content: z.string().describe(SHORT_CONTENT_DESCRIPTION),
      hasLatex: z.boolean().describe(HAS_LATEX_DESCRIPTION),
    });
  }
  if (fields.includes('full')) {
    shape.full = buildFullSummarySchema(HAS_LATEX_DESCRIPTION);
  }
  return z.object(shape);
}

/** What the model returns for {@link buildSummarySchema}, possibly
 *  still streaming in. */
export interface SummaryOutput {
  headline?: string;
  full?: FullSummaryOutput;
  short?: { content?: string; hasLatex?: boolean };
}

interface StructuredField {
  content: string;
  hasLatex: boolean;
}

/** A summary as readers see it; only the requested fields are present. */
export interface SummaryObject {
  headline?: string;
  full?: StructuredField;
  short?: StructuredField;
}

/**
 * Turn model output into display text: un-escape the literal `\n`
 * sequences some models emit in JSON mode, and render the full
 * summary's blocks to markdown. Works on partial output, and the
 * text for a partial is a prefix of the text for any later one.
 */
export function readSummaryOutput(output: SummaryOutput): {
  headline?: string;
  full?: { content: string; hasLatex?: boolean };
  short?: { content: string; hasLatex?: boolean };
} {
  const { headline, full, short } = output;
  return {
    headline: headline == null ? undefined : normalizeLlmJsonEscapes(headline),
    full:
      full == null
        ? undefined
        : {
            content: renderFullSummary({
              blocks: full.blocks?.map((block) => ({
                kind: block?.kind,
                segments: block?.segments?.map((segment) => ({
                  text: normalizeOptional(segment?.text),
                  highlight: normalizeOptional(segment?.highlight),
                })),
                rest: normalizeOptional(block?.rest),
                text: normalizeOptional(block?.text),
                items: block?.items?.map((item) => ({
                  point: normalizeOptional(item?.point),
                  support: normalizeOptional(item?.support),
                })),
              })),
            }),
            hasLatex: full.hasLatex,
          },
    short:
      short == null
        ? undefined
        : { content: normalizeOptional(short.content) ?? '', hasLatex: short.hasLatex },
  };
}

/** {@link readSummaryOutput} for output that has finished generating. */
export function toSummaryObject(output: SummaryOutput): SummaryObject {
  const { headline, full, short } = readSummaryOutput(output);
  return {
    headline,
    full: full == null ? undefined : { ...full, hasLatex: full.hasLatex === true },
    short: short == null ? undefined : { ...short, hasLatex: short.hasLatex === true },
  };
}

function normalizeOptional(text: string | undefined): string | undefined {
  return text == null ? undefined : normalizeLlmJsonEscapes(text);
}
