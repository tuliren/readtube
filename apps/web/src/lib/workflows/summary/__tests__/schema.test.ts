import { SUMMARY_FIELDS } from '@/lib/workflows/summary/promptSections';
import { buildSummarySchema } from '@/lib/workflows/summary/schema';

describe('buildSummarySchema', () => {
  // The model writes fields in schema order, which the reader relies on
  // to fill in from top to bottom.
  it('orders its properties like SUMMARY_FIELDS', () => {
    expect(Object.keys(buildSummarySchema(SUMMARY_FIELDS).shape)).toEqual([...SUMMARY_FIELDS]);
  });
});
