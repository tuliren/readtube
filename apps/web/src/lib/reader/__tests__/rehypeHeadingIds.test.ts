import type { Element, Root } from 'hast';

import { extractArticleHeadings } from '../extractArticleHeadings';
import rehypeHeadingIds from '../rehypeHeadingIds';

// Hand-built hast trees, because Jest can't load the ESM-only parser.
// The StreamingArticleBody stories cover the full render.

function element(tagName: string, line?: number): Element {
  const point = { line: line ?? 0, column: 1 };
  return {
    type: 'element',
    tagName,
    properties: {},
    children: [],
    ...(line != null && { position: { start: point, end: point } }),
  };
}

function idsAfter(plugin: ReturnType<typeof rehypeHeadingIds>, ...children: Element[]) {
  const tree: Root = { type: 'root', children };
  plugin(tree);
  return children.map((child) => child.properties.id);
}

describe('rehypeHeadingIds', () => {
  const markdown = '## Intro\n\nText\n\n### Details';

  it.each([
    ['a whole article', undefined],
    ['the first section', 0],
    ['a later section', 7],
  ])('matches the ids in the table of contents for %s', (_name, section) => {
    const ids = idsAfter(
      rehypeHeadingIds({ section }),
      element('h2', 1),
      element('p', 3),
      element('h3', 5)
    );
    const [intro, details] = extractArticleHeadings(markdown, section);
    expect(ids).toEqual([intro.id, undefined, details.id]);
  });

  it.each([
    ['h1', element('h1', 1)],
    ['h4', element('h4', 1)],
    ['a heading without a position', element('h2')],
  ])('leaves %s alone', (_name, node) => {
    expect(idsAfter(rehypeHeadingIds(), node)).toEqual([undefined]);
    expect(node.properties).toEqual({});
  });
});
