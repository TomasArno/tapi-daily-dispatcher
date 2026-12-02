import type { BusinessDate, RecordId } from '../../../shared/kernel/index.js';
import { executionIdOf } from '../../../shared/kernel/index.js';
import type { ExecutionSnapshot } from '../../domain/types/execution-snapshot.types.js';
import type { ExecutionStore } from '../ports/execution-store.js';

/** Reads the stored state of one record's execution on one business date, for operators. */
export class GetExecution {
  constructor(private readonly deps: { readonly executions: ExecutionStore }) {}

  /** Returns the execution's snapshot, or null when none exists (never planned, or lost). */
  async execute(date: BusinessDate, recordId: RecordId): Promise<ExecutionSnapshot | null> {
    const execution = await this.deps.executions.find(executionIdOf(recordId, date));

    return execution?.toSnapshot() ?? null;
  }
}
