import type { Execution } from '../../../dispatch/index.js';
import { EXECUTION_STATUS, SAVE_RESULT_KIND, emptyStatusCounts } from '../../../dispatch/index.js';
import type { PlannerMark } from '../../../planning/index.js';
import { SLOTS_PER_DAY, baseSlotOf } from '../../../planning/index.js';
import { METRIC, MS_PER_DAY } from '../../../shared/kernel/index.js';
import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';
import { completionRate, providerCompletionRate } from '../../domain/day-report.js';
import type { DayReport, ProviderBreakdown } from '../../domain/types/day-report.types.js';
import { MAX_EXPIRE_TRIES, WITHOUT_EXECUTION } from './constants/reconcile-day.constants.js';
import type {
  CatalogTally,
  ReconcileDayDeps,
  WithoutExecutionKind,
} from './types/reconcile-day.types.js';

/** Spec 7.6. Safe to run repeatedly; only expires once the business day is over. */
export class ReconcileDay {
  constructor(private readonly deps: ReconcileDayDeps) {}

  /**
   * Closes the books of a business date: expires what is still open once the day is over, then
   * compares the catalog with the executions to report the records that never ran, split by the
   * planner's mark into never planned (`missing`) and planned but not processed (`unprocessed`).
   *
   * @returns the report; `dayClosed` is false while the day is still running and nothing expired.
   */
  async execute(date: BusinessDate): Promise<DayReport> {
    const now = this.deps.clock.now();
    const dayClosed = now >= this.deps.calendar.deadlineOf(date);
    const expiredNow = dayClosed ? await this.expireOpen(date, now) : 0;
    const tally = await this.tallyCatalog(date);
    const summary = await this.deps.executions.summarize(date);

    const executionsByProvider = new Map(summary.byProvider.map((p) => [p.provider, p.counts]));
    const providers = new Set<ProviderId>([
      ...tally.perProvider.keys(),
      ...executionsByProvider.keys(),
    ]);
    const byProvider: ProviderBreakdown[] = [...providers].sort().map((provider) => ({
      provider,
      records: tally.perProvider.get(provider)?.records ?? 0,
      byStatus: executionsByProvider.get(provider) ?? emptyStatusCounts(),
      missing: tally.perProvider.get(provider)?.missing ?? 0,
      unprocessed: tally.perProvider.get(provider)?.unprocessed ?? 0,
    }));

    const report: DayReport = {
      date,
      generatedAt: now,
      dayClosed,
      expiredNow,
      totalRecords: tally.total,
      invalidRecords: tally.invalid,
      totalExecutions: summary.total,
      byStatus: summary.byStatus,
      missing: { count: tally.missing.count, sampleIds: tally.missing.sample },
      unprocessed: { count: tally.unprocessed.count, sampleIds: tally.unprocessed.sample },
      completionRate: completionRate(
        summary.byStatus,
        summary.total,
        tally.missing.count + tally.unprocessed.count,
      ),
      byProvider,
    };

    this.deps.logger.info('day reconciled', {
      date,
      dayClosed,
      expiredNow,
      totalRecords: report.totalRecords,
      invalidRecords: report.invalidRecords,
      missing: report.missing.count,
      unprocessed: report.unprocessed.count,
      completionRate: report.completionRate,
    });
    if (dayClosed && this.isLatestClosedDay(date, now)) this.reportMetrics(report);

    return report;
  }

  /**
   * True for yesterday's business date: the day the scheduled reconciliation closes. The gauges
   * carry no date, so re-running an older day by hand from the CLI must not overwrite the series
   * the alarms read.
   */
  private isLatestClosedDay(date: BusinessDate, now: number): boolean {
    return date === this.deps.calendar.businessDateOf(now - MS_PER_DAY);
  }

  /**
   * Gauges of a closed day, for the "missing > 0", "unprocessed > 0" and "completion below target"
   * alarms: one series for the day and one per provider. Before the close the numbers are partial,
   * so nothing is sent. A rate is left out when nothing was expected, rather than reported as 1.
   */
  private reportMetrics(report: DayReport): void {
    const { metrics } = this.deps;

    metrics.gauge(METRIC.RECONCILIATION_MISSING, report.missing.count);
    metrics.gauge(METRIC.RECONCILIATION_UNPROCESSED, report.unprocessed.count);
    if (report.completionRate !== null)
      metrics.gauge(METRIC.RECONCILIATION_COMPLETION_RATE, report.completionRate);

    for (const breakdown of report.byProvider) {
      const tags = { provider: breakdown.provider };

      metrics.gauge(METRIC.RECONCILIATION_MISSING, breakdown.missing, tags);
      metrics.gauge(METRIC.RECONCILIATION_UNPROCESSED, breakdown.unprocessed, tags);
      const rate = providerCompletionRate(breakdown);

      if (rate !== null) metrics.gauge(METRIC.RECONCILIATION_COMPLETION_RATE, rate, tags);
    }
  }

  /** Expires every open execution of the date, page by page; returns how many it expired. */
  private async expireOpen(date: BusinessDate, now: number): Promise<number> {
    let expired = 0;
    let cursor: string | null = null;

    do {
      const page = await this.deps.executions.listOpen(date, cursor, this.deps.options.pageSize);

      for (const execution of page.items) {
        if (await this.expire(execution, now)) expired += 1;
      }

      cursor = page.nextCursor;
    } while (cursor !== null);

    return expired;
  }

  /** A stale save means a worker touched it meanwhile: re-read and try again. */
  private async expire(execution: Execution, now: number): Promise<boolean> {
    let current: Execution | null = execution;

    for (
      let tries = 0;
      tries < MAX_EXPIRE_TRIES && current !== null && this.canExpire(current, now);
      tries++
    ) {
      current.expire(now);
      const saved = await this.deps.executions.save(current);

      if (saved.kind === SAVE_RESULT_KIND.SAVED) return true;

      current = await this.deps.executions.find(execution.id);
    }

    return false;
  }

  /**
   * An open execution can be expired unless its attempt started less than a lease TTL ago. That
   * call may still answer, and expiring it now would make the worker's save stale and lose the
   * result. The next run, or the stuck-execution recovery, closes it.
   */
  private canExpire(execution: Execution, now: number): boolean {
    if (execution.isTerminal) return false;

    const startedAt = execution.lastAttempt?.startedAt;

    return !(
      execution.status === EXECUTION_STATUS.IN_PROGRESS &&
      startedAt !== undefined &&
      now - startedAt < this.deps.options.leaseTtlMs
    );
  }

  /**
   * Scans the catalog slot by slot, counting records per provider and those without an execution.
   * The planner's mark says which slots it reached, so a record without an execution is either
   * missing (never planned) or unprocessed (planned). Each list keeps a bounded sample of ids.
   * Invalid rows count in the total but in neither list.
   */
  private async tallyCatalog(date: BusinessDate): Promise<CatalogTally> {
    const mark = await this.deps.plannerState.get(date);
    const tally: CatalogTally = {
      total: 0,
      invalid: 0,
      missing: { count: 0, sample: [] },
      unprocessed: { count: 0, sample: [] },
      perProvider: new Map(),
    };

    for (let daySlot = 0; daySlot < SLOTS_PER_DAY; daySlot++) {
      const baseSlot = baseSlotOf(daySlot, date);
      const wasPlanned = await this.plannedIn(baseSlot, daySlot, mark);

      await this.tallySlot(date, baseSlot, wasPlanned, tally);
    }

    return tally;
  }

  /**
   * Which records of `daySlot` the planner enqueued, judged by its mark. Slots up to the mark are
   * planned and later ones are not. In the slot the mark stopped inside, the records after its
   * cursor are the ones still to plan.
   */
  private async plannedIn(
    baseSlot: number,
    daySlot: number,
    mark: PlannerMark,
  ): Promise<(id: RecordId) => boolean> {
    if (daySlot <= mark.lastPlannedSlot) return () => true;

    if (daySlot > mark.lastPlannedSlot + 1 || mark.cursor === null) return () => false;

    const notYetPlanned = new Set<RecordId>();
    let cursor: string | null = mark.cursor;

    do {
      const page = await this.deps.catalog.listBySlot(baseSlot, cursor, this.deps.options.pageSize);

      page.items.forEach((ref) => notYetPlanned.add(ref.id));
      cursor = page.nextCursor;
    } while (cursor !== null);

    return (id) => !notYetPlanned.has(id);
  }

  /** Adds one slot of the catalog to the tally, page by page. */
  private async tallySlot(
    date: BusinessDate,
    baseSlot: number,
    wasPlanned: (id: RecordId) => boolean,
    tally: CatalogTally,
  ): Promise<void> {
    const { pageSize, missingSampleSize } = this.deps.options;
    let cursor: string | null = null;

    do {
      const page = await this.deps.catalog.listBySlot(baseSlot, cursor, pageSize);
      const existing = await this.deps.executions.findExistingRecordIds(
        date,
        page.items.map((ref) => ref.id),
      );

      for (const ref of page.items) {
        const perProvider = tally.perProvider.get(ref.provider) ?? {
          records: 0,
          missing: 0,
          unprocessed: 0,
        };

        perProvider.records += 1;
        tally.total += 1;

        if (!existing.has(ref.id)) {
          const kind: WithoutExecutionKind = wasPlanned(ref.id)
            ? WITHOUT_EXECUTION.UNPROCESSED
            : WITHOUT_EXECUTION.MISSING;
          const list = tally[kind];

          perProvider[kind] += 1;
          list.count += 1;
          if (list.sample.length < missingSampleSize) list.sample.push(ref.id);
        }

        tally.perProvider.set(ref.provider, perProvider);
      }

      tally.total += page.invalidRows;
      tally.invalid += page.invalidRows;
      cursor = page.nextCursor;
    } while (cursor !== null);
  }
}
