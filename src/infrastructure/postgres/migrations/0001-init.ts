import { sourceTable } from '../slot-expression.js';
import { qualified, quoteLiteral } from '../sql.js';
import { SOURCE_ID_TYPE } from './constants/migration.constants.js';
import type { Migration } from './types/migration.types.js';

/** Creates the system tables and, for local databases, a stand-in for the source table. */
export const migration0001: Migration = {
  version: 1,
  name: 'init',
  statements: ({ schema, sourceSchema, sourceIdType }) => {
    /** Schema-qualified name of one of the system tables. */
    const t = (name: string): string => qualified(schema, name);
    const idType = sourceIdType === SOURCE_ID_TYPE.TEXT ? 'TEXT' : 'BIGINT';
    const source = sourceTable(sourceSchema);

    return [
      // The source table is not ours: this only makes local and test databases usable. The
      // existence check comes first because CREATE TABLE IF NOT EXISTS asks for CREATE on the
      // schema even when the table is there, and the migrator has no such right over a table
      // that belongs to another team. Its primary key already serves keyset listAll. Its slot
      // index is NOT built here: that needs CREATE INDEX CONCURRENTLY, which cannot run in a
      // transaction (see ensureSlotIndex).
      `DO $stand_in$
       BEGIN
         IF to_regclass(${quoteLiteral(source)}) IS NULL THEN
           CREATE TABLE ${source} (
             id ${idType} PRIMARY KEY,
             provider TEXT NOT NULL,
             endpoint TEXT NOT NULL,
             body JSONB NOT NULL
           );
         END IF;
       END
       $stand_in$`,

      // COLLATE "C" so keyset order matches plain string comparison, whatever the database locale.
      `CREATE TABLE ${t('executions')} (
         business_date TEXT NOT NULL,
         record_id TEXT COLLATE "C" NOT NULL,
         provider TEXT COLLATE "C" NOT NULL,
         status TEXT NOT NULL,
         attempts_started INTEGER NOT NULL,
         attempts JSONB NOT NULL,
         next_attempt_at BIGINT,
         retry_enqueued_at BIGINT,
         last_attempt_started_at BIGINT,
         result JSONB,
         created_at BIGINT NOT NULL,
         updated_at BIGINT NOT NULL,
         version INTEGER NOT NULL,
         PRIMARY KEY (business_date, record_id)
       )`,
      `CREATE INDEX executions_due_retries_idx ON ${t('executions')} (next_attempt_at, record_id)
         WHERE status = 'retry_scheduled'`,
      `CREATE INDEX executions_stuck_idx ON ${t('executions')} (last_attempt_started_at, record_id)
         WHERE status = 'in_progress'`,
      `CREATE INDEX executions_open_idx ON ${t('executions')} (business_date, record_id)
         WHERE status IN ('in_progress', 'retry_scheduled')`,

      `CREATE TABLE ${t('provider_leases')} (
         provider TEXT PRIMARY KEY,
         owner TEXT NOT NULL,
         acquired_at BIGINT NOT NULL,
         expires_at BIGINT NOT NULL
       )`,
      `CREATE TABLE ${t('provider_health')} (
         provider TEXT PRIMARY KEY,
         consecutive_failures INTEGER NOT NULL,
         trips INTEGER NOT NULL,
         blocked_until BIGINT,
         block_reason TEXT,
         version INTEGER NOT NULL
       )`,
      `CREATE TABLE ${t('planner_state')} (
         business_date TEXT PRIMARY KEY,
         last_planned_slot INTEGER NOT NULL
       )`,
      `CREATE TABLE ${t('payloads')} (
         key TEXT PRIMARY KEY,
         bytes BYTEA NOT NULL
       )`,
    ];
  },
};
