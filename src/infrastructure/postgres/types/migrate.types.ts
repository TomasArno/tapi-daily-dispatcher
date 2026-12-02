import type { SourceIdType } from '../migrations/types/migration.types.js';
import type { SlotIndexOutcome } from './slot-index.types.js';

/** Where the system schema and the source table live. */
export interface MigrateOptions {
  readonly schema?: string;
  /** Schema of the source table `queries`; a table we do not own lives in `public`. */
  readonly sourceSchema?: string;
  /** Type of `queries.id` when the dev copy of the table is created. */
  readonly sourceIdType?: SourceIdType;
}

/** What a run did: the versions it applied and what happened to the slot index. */
export interface MigrateResult {
  readonly applied: readonly number[];
  readonly slotIndex: SlotIndexOutcome;
}

/** A migration as recorded in `schema_migrations` or shipped by this release. */
export interface RecordedMigration {
  readonly version: number;
  readonly name: string;
}
