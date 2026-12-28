/** Shared by the benchmark scripts. */
import { InvalidArgumentError } from 'commander';

const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 3_000;

export function parseList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function parseCount(min: number) {
  return (value: string): number => {
    const count = Number(value);
    if (!Number.isInteger(count) || count < min) {
      throw new InvalidArgumentError(`Use a whole number, ${min} or more.`);
    }
    return count;
  };
}

export async function withRetries<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      if (attempt === MAX_ATTEMPTS) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS * attempt));
    }
  }
}

export async function forEachConcurrently<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      await fn(items[next++]);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
}
