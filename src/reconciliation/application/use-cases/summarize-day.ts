import { completedCount, rateOf } from '../../domain/day-report.js';
import type { DaySummary } from '../../domain/types/day-report.types.js';
import type { BusinessDate } from '../../../shared/kernel/index.js';
import type { SummarizeDayDeps } from './types/summarize-day.types.js';

/** Orders items by provider id, ascending, so the summary is stable between calls. */
function byProviderId(a: { readonly provider: string }, b: { readonly provider: string }): number {
  if (a.provider < b.provider) return -1;

  return a.provider > b.provider ? 1 : 0;
}

/**
 * Read-only counterpart of ReconcileDay for frequent polling, such as the demo waiting for its
 * day to finish: two aggregate queries, never a catalog scan, never a write. Expiring and the
 * exact missing list stay in ReconcileDay.
 */
export class SummarizeDay {
  constructor(private readonly deps: SummarizeDayDeps) {}

  /** Counts records and executions of the date from two aggregate queries. */
  async execute(date: BusinessDate): Promise<DaySummary> {
    const now = this.deps.clock.now();
    const [totalRecords, summary] = await Promise.all([
      this.deps.catalog.count(),
      this.deps.executions.summarize(date),
    ]);
    const expected = Math.max(totalRecords, summary.total);

    return {
      date,
      generatedAt: now,
      dayClosed: now >= this.deps.calendar.deadlineOf(date),
      totalRecords,
      totalExecutions: summary.total,
      withoutExecution: Math.max(0, totalRecords - summary.total),
      byStatus: summary.byStatus,
      completionRate: rateOf(completedCount(summary.byStatus), expected),
      byProvider: [...summary.byProvider]
        .sort(byProviderId)
        .map((p) => ({ provider: p.provider, byStatus: p.counts })),
    };
  }
}
