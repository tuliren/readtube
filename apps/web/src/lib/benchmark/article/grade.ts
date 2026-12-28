import { z } from 'zod';

import type { ArticleCase } from '@/lib/benchmark/article/cases';
import { scoreGrade, gradeSchema as summaryGradeSchema } from '@/lib/benchmark/summary/grade';

export const DEFECT_TYPES = {
  speaker:
    'the reader can’t tell whose words, opinion, or experience a passage is, or "I" changes person without notice',
  seam: 'the text starts or breaks off mid-thought, or refers to something the article hasn’t introduced',
  repetition: 'content that an earlier passage already covered',
  heading: 'a heading that doesn’t match what is under it',
  residue:
    'leftovers of speech that carry no content: filler, back-and-forth like "Right." "Exactly.", greetings, requests to subscribe, sponsor reads',
} as const;

export type DefectType = keyof typeof DEFECT_TYPES;
const DEFECT_KEYS = Object.keys(DEFECT_TYPES) as [DefectType, ...DefectType[]];

export const articleGradeSchema = summaryGradeSchema.extend({
  attributions: z.array(
    z.object({ n: z.number(), verdict: z.enum(['right', 'unclear', 'wrong', 'absent']) })
  ),
  defects: z.array(z.object({ type: z.enum(DEFECT_KEYS), where: z.string(), why: z.string() })),
  readability: z.number().int().min(1).max(5),
});

export type RawArticleGrade = z.infer<typeof articleGradeSchema>;

export interface ArticleGrade {
  /** 0..1, a partly covered point counts half. */
  coreCoverage: number;
  allCoverage: number;
  majorErrors: { claim: string; why: string }[];
  minorErrorCount: number;
  missedCorePoints: string[];
  /** Share of the attributed statements present in the article that a
   *  reader would credit to the right person. null when none apply. */
  attributionAccuracy: number | null;
  misattributed: string[];
  defects: RawArticleGrade['defects'];
  readability: number;
}

export function scoreArticleGrade(testCase: ArticleCase, raw: RawArticleGrade): ArticleGrade {
  const { claims: _claims, ...content } = scoreGrade(testCase.points, raw);
  const verdicts = new Map(raw.attributions.map((a) => [a.n, a.verdict]));
  const present = testCase.attributions.flatMap((a, i) => {
    const verdict = verdicts.get(i + 1) ?? 'absent';
    return verdict === 'absent' ? [] : [{ ...a, verdict }];
  });
  return {
    ...content,
    attributionAccuracy:
      present.length === 0
        ? null
        : present.filter((a) => a.verdict === 'right').length / present.length,
    misattributed: present
      .filter((a) => a.verdict !== 'right')
      .map((a) => `${a.statement} (${a.verdict}, was ${a.speaker})`),
    defects: raw.defects,
    readability: raw.readability,
  };
}

export const ARTICLE_GRADING_TASK = `Grade articles written from a video's transcript. The article is for someone who wants the video's content in detail but will read instead of watch, and has nothing but the article. An article may be in another language than the transcript; judge meaning only.

An article may tell the content in any form: retold by a narrator, in the speaker's own voice, or as a labelled dialogue. No form is better in itself. Judge whether the reader can follow it.

1. points: for each numbered point in the answer key, say whether the article conveys it.
   "yes" if a reader would know it, "partly" if it is touched on but the substance is missing, "no" if it is absent.
2. claims and errors: count the article's factual claims roughly, and list those the transcript contradicts or does not support. Crediting something to the wrong person is an error.
   "major" if a reader would come away with a wrong belief about what the video says, "minor" for a small imprecision. Reasonable paraphrase is fine.
3. attributions: for each numbered statement, whether a reader who has only the article would credit it to the right person. "right"; "unclear" if the content is there but the reader can't tell whose it is; "wrong" if the reader would credit somebody else; "absent" if the content isn't there. An unnamed but unmistakable role, such as "the host", is right.
4. defects: list every place that has one of these, one entry per place, quoting a few words in "where":
${DEFECT_KEYS.map((key) => `   - ${key}: ${DEFECT_TYPES[key]}`).join('\n')}
5. readability, as a whole number, for reading the article from start to end:
   5: a pleasure, nothing in the way. 4: reads well, with small snags. 3: readable, but some parts are slow or confusing. 2: often confusing or tiring. 1: most readers would give up.`;
