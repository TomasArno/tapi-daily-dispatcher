import type { ProviderId, RecordId } from '../../../shared/kernel/index.js';

/** A row of the source table. `body` is opaque request text and must never be logged. */
export interface QueryRecord {
  readonly id: RecordId;
  readonly provider: ProviderId;
  readonly endpoint: string;
  readonly body: string;
}

/** The part of a record the planner and reconciliation need. */
export interface RecordRef {
  readonly id: RecordId;
  readonly provider: ProviderId;
}

/** A source row before validation: columns as read, which may be anything. */
export interface SourceRow {
  readonly id: unknown;
  readonly provider: unknown;
  readonly endpoint: unknown;
}
