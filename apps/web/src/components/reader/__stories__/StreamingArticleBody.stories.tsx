import { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import FloatingToc from '@/components/reader/FloatingToc';
import StreamingArticleBody from '@/components/reader/StreamingArticleBody';
import { sectionHeadings } from '@/components/reader/articleStreamHandler';

const SCROLLER_HEIGHT = 480;

const section = (topic: string) => ({
  topic,
  body: Array(8)
    .fill('The crew measured every cable twice before anyone was allowed back on the bridge.')
    .join('\n\n'),
  hasLatex: false,
});

const meta = {
  title: 'Reader/StreamingArticleBody',
  component: StreamingArticleBody,
  tags: ['autodocs'],
  // Section 1 hasn't arrived, so a skeleton stands in for it.
  args: {
    sectionsTotal: 4,
    sections: {
      0: section('The call in the night'),
      2: section('Two years of repairs'),
      3: section('What the town learned'),
    },
  },
  decorators: [
    (Story, { args }) => (
      <div
        data-testid="scroller"
        style={{ height: SCROLLER_HEIGHT, overflowY: 'auto', paddingRight: 96 }}
      >
        <Story />
        <FloatingToc items={sectionHeadings(args.sections)} variant="headings" />
      </div>
    ),
  ],
} satisfies Meta<typeof StreamingArticleBody>;

export default meta;
type Story = StoryObj<typeof meta>;

export const TableOfContentsWhileWriting: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const scroller = canvas.getByTestId('scroller');
    const heading = canvas.getByRole('heading', { name: 'Two years of repairs' });
    const topInScroller = () =>
      heading.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    await expect(topInScroller()).toBeGreaterThan(SCROLLER_HEIGHT);

    await userEvent.click(canvas.getByRole('button', { name: 'Jump to Two years of repairs' }));
    await waitFor(() => expect(Math.abs(topInScroller())).toBeLessThan(100), { timeout: 3000 });
  },
};
