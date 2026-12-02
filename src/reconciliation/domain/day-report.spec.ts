import { describe, expect, it } from 'vitest';
import { emptyStatusCounts } from '../../dispatch/index.js';
import { completedCount, completionRate } from './day-report.js';

describe('DayReport arithmetic', () => {
  const counts = {
    ...emptyStatusCounts(),
    succeeded: 6,
    failed: 1,
    retry_scheduled: 1,
    expired: 1,
  };

  it('counts every terminal status except expired as completed', () => {
    expect(completedCount(counts)).toBe(7);
  });

  it('measures completion against executions plus records without one', () => {
    expect(completionRate(counts, 9, 1)).toBe(0.7);
  });

  it('gives a provider paused all day a rate of zero', () => {
    expect(completionRate({ ...emptyStatusCounts(), expired: 5 }, 5, 0)).toBe(0);
  });

  it('has no completion rate when nothing was expected', () => {
    expect(completionRate(emptyStatusCounts(), 0, 0)).toBeNull();
  });
});
