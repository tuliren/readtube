import { isLocalDevServer } from '@/lib/vercelEnv';

describe('isLocalDevServer', () => {
  it.each([
    [undefined, 'development', true],
    ['', 'development', true],
    ['development', 'development', true],
    [undefined, 'test', true],
    ['preview', 'development', false],
    ['production', 'development', false],
    ['staging', 'development', false],
    [undefined, 'production', false],
    ['', 'production', false],
    ['development', 'production', false],
  ])('VERCEL_ENV=%p NODE_ENV=%p returns %p', (vercelEnv, nodeEnv, expected) => {
    expect(isLocalDevServer(vercelEnv, nodeEnv)).toBe(expected);
  });
});
