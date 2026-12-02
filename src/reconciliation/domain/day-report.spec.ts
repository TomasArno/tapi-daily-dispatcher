import { describe, expect, it } from 'vitest';
import { emptyStatusCounts } from '../../dispatch/index.js';
import { completionRate, terminalCount } from './day-report.js';

describe('DayReport arithmetic', () => {
  const counts = {
    ...emptyStatusCounts(),
    succeeded: 6,
    failed: 1,
    retry_scheduled: 1,
    expired: 1,
  };

  it('counts every terminal status', () => {
    expect(terminalCount(counts)).toBe(8);
  });

  it('measures completion against executions plus missing records', () => {
    expect(completionRate(counts, 9, 1)).toBe(0.8);
  });

  it('has no completion rate when nothing was expected', () => {
    expect(completionRate(emptyStatusCounts(), 0, 0)).toBeNull();
  });
});
