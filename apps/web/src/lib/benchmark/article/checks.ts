/**
 * Checks that need no judge, so they run on every generated article.
 */
import type { ArticleCase } from '@/lib/benchmark/article/cases';
import { countWords } from '@/lib/format/wordCount';

export interface ArticleChecks {
  /** Share of paragraphs where an "I" outside quotes belongs to nobody:
   *  the paragraph is not part of a labelled speaker's turn. */
  unattributedFirstPerson: number;
  /** Article words per transcript word. null for translations, whose
   *  word counts aren't comparable. */
  lengthRatio: number | null;
  words: number;
  sections: number;
}

const QUOTED = /"[^"]*"|“[^”]*”|「[^」]*」|『[^』]*』|«[^»]*»/g;
const FIRST_PERSON = /\b(?:I|I'm|I’m|my|My|me|mine|myself)\b|我/;
/** "**Name:** …", "**Name**: …", or "Name: …" at the start of a turn. */
const SPEAKER_LABEL =
  /^(?:\*\*[^*\n]{1,40}[:：]\*\*|\*\*[^*\n]{1,40}\*\*\s*[:：]|[^\s:：][^:：\n.。!?！？,，]{0,24}[:：]\s)/;

export function countUnattributedFirstPerson(article: string): {
  unattributed: number;
  paragraphs: number;
} {
  let inLabelledTurn = false;
  let unattributed = 0;
  let paragraphs = 0;
  for (const block of article.split(/\n\s*\n/).map((b) => b.trim())) {
    if (block.length === 0) {
      continue;
    }
    if (block.startsWith('#')) {
      // A new section has to say again who is speaking.
      inLabelledTurn = false;
      continue;
    }
    paragraphs++;
    if (SPEAKER_LABEL.test(block)) {
      inLabelledTurn = true;
    }
    if (inLabelledTurn || block.startsWith('>')) {
      continue;
    }
    if (FIRST_PERSON.test(block.replace(QUOTED, ''))) {
      unattributed++;
    }
  }
  return { unattributed, paragraphs };
}

export function checkArticle(
  testCase: Pick<ArticleCase, 'transcript'>,
  target: string | null,
  article: string
): ArticleChecks {
  const { unattributed, paragraphs } = countUnattributedFirstPerson(article);
  const words = countWords(article);
  return {
    unattributedFirstPerson: paragraphs === 0 ? 0 : unattributed / paragraphs,
    lengthRatio: target == null ? words / countWords(testCase.transcript) : null,
    words,
    sections: article.match(/^##\s/gm)?.length ?? 0,
  };
}
