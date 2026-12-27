/** Sum the token counts of several model calls. Null when none of them
 *  reported any. */
export function aggregateUsage(usages: readonly unknown[]): unknown {
  const totals = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  let any = false;
  for (const usage of usages) {
    if (usage == null || typeof usage !== 'object') {
      continue;
    }
    for (const key of ['inputTokens', 'outputTokens', 'totalTokens'] as const) {
      const value = (usage as Record<string, unknown>)[key];
      if (typeof value === 'number') {
        totals[key] += value;
        any = true;
      }
    }
  }
  return any ? totals : null;
}
