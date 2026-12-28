import { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';

import ArticlePreview from '@/components/reader/ArticlePreview';
import GenerationProgressBox from '@/components/reader/GenerationProgressBox';

const overview = {
  about:
    'A bridge engineer explains why a crossing was closed overnight, and what the repair taught the town.',
  speakers: [
    { name: 'Ann Example', role: 'the engineer who ordered the closure' },
    { name: 'Ben Example', role: 'the host' },
  ],
};

const meta = {
  title: 'Reader/ArticlePreview',
  component: ArticlePreview,
  tags: ['autodocs'],
  args: { overview, headings: [] },
  decorators: [
    (Story, { args }) => (
      <div style={{ maxWidth: 720 }}>
        <GenerationProgressBox
          subject="article"
          stage={
            args.headings.length === 0
              ? { kind: 'drafting' }
              : { kind: 'writing', sectionsReady: 0, sectionsTotal: args.headings.length }
          }
        />
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArticlePreview>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NothingYet: Story = { args: { overview: null } };

export const FirstWords: Story = {
  args: { overview: { about: 'A bridge engineer explains why', speakers: [] } },
};

export const Overview: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Ann Example')).toBeInTheDocument();
    await expect(canvas.queryByText('Sections')).not.toBeInTheDocument();
  },
};

export const OverviewAndOutline: Story = {
  args: {
    headings: ['The call in the night', 'What the inspection found', 'Two years of repairs'],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('Who speaks')).toBeInTheDocument();
    await expect(canvas.getByText('What the inspection found')).toBeInTheDocument();
  },
};
