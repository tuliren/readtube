import type { Root } from 'hast';

import { headingDomId } from './extractArticleHeadings';

interface Options {
  /** Set when the tree is one section of an article that is still being
   *  written, so its ids can't collide with another section's. */
  section?: number;
}

/**
 * Rehype plugin that gives each `##` / `###` heading the DOM id that
 * `extractArticleHeadings` computes for the same markdown, so
 * `FloatingToc` can scroll to it and observe it. `scroll-mt-20` keeps
 * the target from landing behind the sticky reader header.
 */
export default function rehypeHeadingIds({ section }: Options = {}) {
  return (tree: Root) => {
    for (const node of tree.children) {
      if (node.type !== 'element' || (node.tagName !== 'h2' && node.tagName !== 'h3')) {
        continue;
      }
      const line = node.position?.start.line;
      if (line == null) {
        continue;
      }
      node.properties.id = headingDomId(node.tagName === 'h2' ? 2 : 3, line, section);
      node.properties.className = ['scroll-mt-20'];
    }
  };
}
