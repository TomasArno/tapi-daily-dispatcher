import { SAVE_RESULT_KIND } from '../../src/dispatch/index.js';
import type {
  Execution,
  ExecutionSnapshot,
  ExecutionStatus,
  ExecutionStore,
  SaveExecutionResult,
} from '../../src/dispatch/index.js';
import type { BusinessDate, Clock, ExecutionId, RecordId } from '../../src/shared/kernel/index.js';
import type { ApiCall, ReconcileObservation, SaveEvent } from './types/observe.types.js';
import { DelegatingExecutionStore } from './sabotage.js';

/** Everything the checkers look at, recorded from outside the use cases. */
export class Observations {
  readonly calls: ApiCall[] = [];
  readonly saves: SaveEvent[] = [];
  readonly reconciles: ReconcileObservation[] = [];
  readonly latest = new Map<ExecutionId, ExecutionSnapshot>();
  staleSaves = 0;

  /** Appends a save to the log, remembering `next` as the latest state of the execution. */
  recordSave(at: number, readVersion: number, next: ExecutionSnapshot, id: ExecutionId): void {
    const previous = this.latest.get(id) ?? null;

    this.saves.push({ at, id, previous, readVersion, next });
    this.latest.set(id, next);
  }

  /** Latest observed status of every execution of the date, keyed by record. */
  statusesOf(date: BusinessDate): Map<RecordId, ExecutionStatus> {
    return new Map(
      [...this.latest.values()]
        .filter((snapshot) => snapshot.businessDate === date)
        .map((snapshot) => [snapshot.recordId, snapshot.status]),
    );
  }
}

/**
 * Pass-through ExecutionStore that records every successful save with the state it replaced.
 * It never trusts what the store says about the past: `previous` comes from its own log.
 */
export class ObservedExecutionStore extends DelegatingExecutionStore {
  constructor(
    inner: ExecutionStore,
    private readonly observations: Observations,
    private readonly clock: Clock,
  ) {
    super(inner);
  }

  /** Saves through the inner store and logs the save, or counts it as stale when it lost. */
  override async save(execution: Execution): Promise<SaveExecutionResult> {
    const readVersion = execution.version;
    const result = await this.inner.save(execution);

    if (result.kind === SAVE_RESULT_KIND.SAVED) {
      this.observations.recordSave(
        this.clock.now(),
        readVersion,
        result.execution.toSnapshot(),
        execution.id,
      );
    } else {
      this.observations.staleSaves += 1;
    }

    return result;
  }
}
