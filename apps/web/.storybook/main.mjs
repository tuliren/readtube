import path from 'node:path';

const srcDir = path.resolve(import.meta.dirname, '../src');

export default {
  stories: [
    '../src/**/__stories__/**/*.stories.@(js|jsx|ts|tsx)',
    '../src/**/__stories__/**/*.mdx',
  ],
  addons: [
    '@storybook/addon-links',
    '@chromatic-com/storybook',
    '@storybook/addon-docs',
    '@storybook/addon-vitest',
  ],

  framework: {
    name: '@storybook/nextjs-vite',
    options: {},
  },

  core: {
    disableTelemetry: true,
  },

  docs: {},

  // Next.js resolves the `@/*` tsconfig path alias for the app; Vite needs it
  // spelled out, including for .storybook/preview.mjs, which sits outside the
  // tsconfig include list.
  viteFinal: (config) => ({
    ...config,
    // Match staging restrictions when reviewing deployed UI states. Set via
    // `define` rather than Storybook's `env` so the Vitest addon's story
    // tests see it too.
    define: {
      ...config.define,
      'process.env.NEXT_PUBLIC_VERCEL_ENV': JSON.stringify('preview'),
    },
    resolve: {
      ...config.resolve,
      tsconfigPaths: true,
      alias: { ...config.resolve?.alias, '@': srcDir },
    },
  }),
};
