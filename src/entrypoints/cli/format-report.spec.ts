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
  totalRecords: 4,
  invalidRecords: 1,
  totalExecutions: 2,
  byStatus: { ...emptyStatusCounts(), succeeded: 1, failed: 1 },
  missing: { count: 1, sampleIds: [toRecordId('rec-3')] },
  completionRate: 2 / 3,
  byProvider: [
    {
      provider: toProviderId('acme'),
      records: 3,
      byStatus: { ...emptyStatusCounts(), succeeded: 1, failed: 1 },
      missing: 1,
    },
  ],
};

describe('formatDayReport', () => {
  it('prints the summary, the missing sample and one row per provider plus a total', () => {
    const text = formatDayReport(report);

    expect(text).toContain('Reconciliation of 2026-11-30 (day still open');
    expect(text).toContain('completion 66.67%');
    expect(text).toContain('missing sample: rec-3');
    expect(text).toMatch(/acme\s+3\s+/);
    expect(text).toMatch(/TOTAL\s+4\s+/);
    expect(text).toContain('invalid rows 1 (never planned)');
  });

  it('prints n/a when there is no completion rate', () => {
    expect(formatDayReport({ ...report, completionRate: null })).toContain('completion n/a');
  });
});
