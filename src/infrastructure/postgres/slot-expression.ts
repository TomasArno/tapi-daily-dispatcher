import { SLOTS_PER_DAY } from '../../planning/index.js';
import { SLOT_INDEX_NAME } from './constants/slot-expression.constants.js';
import { qualified, quoteIdent } from './sql.js';

/**
 * The slot of a record as SQL. This one definition builds the index (migration) and filters the
 * query (catalog); if they ever differed, the planner would silently fall back to a full scan.
 */
export function slotExpression(idColumn = 'id'): string {
  return `((hashtext(${idColumn}::text) & 2147483647) % ${SLOTS_PER_DAY})`;
}

/** Schema-qualified name of the source table `queries`. */
export function sourceTable(sourceSchema: string): string {
  return qualified(sourceSchema, 'queries');
}

/** Run by `ensureSlotIndex`, outside any transaction: the source table is live and not ours. */
export function slotIndexDdl(sourceSchema: string): string {
  return `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${quoteIdent(SLOT_INDEX_NAME)}
    ON ${sourceTable(sourceSchema)} (${slotExpression()}, id)`;
}
