import type {
  DueRetriesQuery,
  ExecutionSnapshot,
  ExecutionStore,
  ExecutionSummary,
  SaveExecutionResult,
  StatusCounts,
  StuckQuery,
} from '../../dispatch/index.js';
import {
  EXECUTION_STATUS,
  Execution,
  SAVE_RESULT_KIND,
  emptyStatusCounts,
  isTerminalStatus,
} from '../../dispatch/index.js';
import type {
  BusinessDate,
  ExecutionId,
  Page,
  ProviderId,
  RecordId,
} from '../../shared/kernel/index.js';

/** Orders snapshots by record id, the stable tie-break for every listing. */
const byRecordId = (a: ExecutionSnapshot, b: ExecutionSnapshot): number =>
  a.recordId < b.recordId ? -1 : a.recordId > b.recordId ? 1 : 0;

/** ExecutionStore over a Map; `save` honours the same version check as the Postgres adapter. */
export class InMemoryExecutionStore implements ExecutionStore {
  private readonly rows = new Map<ExecutionId, ExecutionSnapshot>();

  /** Rebuilds the execution from its stored snapshot. */
  find(id: ExecutionId): Promise<Execution | null> {
    const row = this.rows.get(id);

    return Promise.resolve(row ? Execution.fromSnapshot(row) : null);
  }

  /** Saves only when the version matches the stored one, then bumps it. */
  save(execution: Execution): Promise<SaveExecutionResult> {
    const snapshot = execution.toSnapshot();
    const storedVersion = this.rows.get(execution.id)?.version ?? 0;

    if (snapshot.version !== storedVersion)
      return Promise.resolve({ kind: SAVE_RESULT_KIND.STALE });

    const row: ExecutionSnapshot = structuredClone({ ...snapshot, version: storedVersion + 1 });

    this.rows.set(execution.id, row);

    return Promise.resolve({
      kind: SAVE_RESULT_KIND.SAVED,
      execution: Execution.fromSnapshot(row),
    });
  }

  /** Scheduled retries due by `query.now` and not enqueued recently, oldest first. */
  listDueRetries(query: DueRetriesQuery): Promise<readonly Execution[]> {
    const due = this.all()
      .filter(
        (row) =>
          row.status === EXECUTION_STATUS.RETRY_SCHEDULED &&
          row.nextAttemptAt !== null &&
          row.nextAttemptAt <= query.now &&
          (row.retryEnqueuedAt === null || row.retryEnqueuedAt <= query.enqueuedBefore),
      )
      .sort((a, b) => (a.nextAttemptAt ?? 0) - (b.nextAttemptAt ?? 0) || byRecordId(a, b));

    return Promise.resolve(due.slice(0, query.limit).map((row) => Execution.fromSnapshot(row)));
  }

  /** In-progress executions whose last attempt started before the cut-off. */
  listStuck(query: StuckQuery): Promise<readonly Execution[]> {
    const stuck = this.all()
      .filter((row) => {
        const last = row.attempts.at(-1);

        return (
          row.status === EXECUTION_STATUS.IN_PROGRESS &&
          last !== undefined &&
          last.startedAt < query.startedBefore
        );
      })
      .sort(byRecordId);

    return Promise.resolve(stuck.slice(0, query.limit).map((row) => Execution.fromSnapshot(row)));
  }

  /** One page of the non-terminal executions of a day, ordered by record id after `cursor`. */
  listOpen(date: BusinessDate, cursor: string | null, limit: number): Promise<Page<Execution>> {
    const open = this.all()
      .filter(
        (row) =>
          row.businessDate === date &&
          !isTerminalStatus(row.status) &&
          (cursor === null || row.recordId > cursor),
      )
      .sort(byRecordId);
    const page = open.slice(0, limit);
    const last = page.at(-1);

    return Promise.resolve({
      items: page.map((row) => Execution.fromSnapshot(row)),
      nextCursor: open.length > limit && last ? last.recordId : null,
    });
  }

  /** Counts the executions of a day by status, overall and per provider. */
  summarize(date: BusinessDate): Promise<ExecutionSummary> {
    const byStatus = emptyStatusCounts();
    const byProvider = new Map<ProviderId, ReturnType<typeof emptyStatusCounts>>();
    let total = 0;

    for (const row of this.all()) {
      if (row.businessDate !== date) continue;

      total += 1;
      byStatus[row.status] += 1;
      const counts = byProvider.get(row.provider) ?? emptyStatusCounts();

      counts[row.status] += 1;
      byProvider.set(row.provider, counts);
    }

    return Promise.resolve({
      total,
      byStatus,
      byProvider: [...byProvider.entries()]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([provider, counts]): { provider: ProviderId; counts: StatusCounts } => ({
          provider,
          counts,
        })),
    });
  }

  /** Which of the given records already have an execution on that day. */
  findExistingRecordIds(
    date: BusinessDate,
    recordIds: readonly RecordId[],
  ): Promise<ReadonlySet<RecordId>> {
    const existing = this.all()
      .filter((row) => row.businessDate === date && recordIds.includes(row.recordId))
      .map((row) => row.recordId);

    return Promise.resolve(new Set(existing));
  }

  /** Every stored snapshot. */
  private all(): ExecutionSnapshot[] {
    return [...this.rows.values()];
  }
}
