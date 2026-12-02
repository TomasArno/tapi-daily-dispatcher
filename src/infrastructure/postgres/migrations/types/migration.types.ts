import type { SOURCE_ID_TYPE } from '../constants/migration.constants.js';

/** Type of the source table's id column. */
export type SourceIdType = (typeof SOURCE_ID_TYPE)[keyof typeof SOURCE_ID_TYPE];

/** Names and types a migration needs to build its statements. */
export interface MigrationContext {
  readonly schema: string;
  readonly sourceSchema: string;
  readonly sourceIdType: SourceIdType;
}

/** Versions only ever grow; a shipped migration is never edited, a new one is added. */
export interface Migration {
  readonly version: number;
  readonly name: string;
  /** SQL statements of this migration, in order, for the given schema names; run in one transaction. */
  statements(context: MigrationContext): readonly string[];
}
