import { describe, expect, it } from 'vitest';
import { emptyStatusCounts } from '../../dispatch/index.js';
import type { DayReport } from '../../reconciliation/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { formatDayReport } from './format-report.js';

const report: DayReport = {
  date: toBusinessDate('2026-11-30'),
  generatedAt: 0,
  dayClosed: false,
  expiredNow: 0,
  totalRecords: 5,
  invalidRecords: 1,
  totalExecutions: 2,
  byStatus: { ...emptyStatusCounts(), succeeded: 1, failed: 1 },
  missing: { count: 1, sampleIds: [toRecordId('rec-3')] },
  unprocessed: { count: 1, sampleIds: [toRecordId('rec-4')] },
  completionRate: 2 / 4,
  byProvider: [
    {
      provider: toProviderId('acme'),
      records: 4,
      byStatus: { ...emptyStatusCounts(), succeeded: 1, failed: 1 },
      missing: 1,
      unprocessed: 1,
    },
  ],
};

describe('formatDayReport', () => {
  it('prints the summary, both samples and one row per provider plus a total', () => {
    const text = formatDayReport(report);

    expect(text).toContain('Reconciliation of 2026-11-30 (day still open');
    expect(text).toContain('missing 1   unprocessed 1   completion 50.00%');
    expect(text).toContain('missing sample (never planned): rec-3');
    expect(text).toContain('unprocessed sample (planned, no execution): rec-4');
    expect(text).toMatch(/acme\s+4\s+(\d+\s+){7}1\s+1$/m);
    expect(text).toMatch(/TOTAL\s+5\s+/);
    expect(text).toContain('invalid rows 1 (never planned)');
  });

  it('prints n/a when there is no completion rate', () => {
    expect(formatDayReport({ ...report, completionRate: null })).toContain('completion n/a');
  });
});
