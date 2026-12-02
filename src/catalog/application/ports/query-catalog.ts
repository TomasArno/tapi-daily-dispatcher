import type { Page, RecordId } from '../../../shared/kernel/index.js';
import type { QueryRecord, RecordRef } from '../../domain/types/query-record.types.js';

/**
 * A keyset page of valid records. Rows of the source table that do not make a valid record are
 * left out and only counted in `invalidRows`; the cursor still moves past them, so one bad row
 * never stops a listing.
 */
export interface CatalogPage extends Page<RecordRef> {
  readonly invalidRows: number;
}

/**
 * Read-only access to the source table. Slots partition the catalog: every record belongs to
 * exactly one slot in 0..SLOTS_PER_DAY-1 and always to the same one. Listings page by key.
 * The table is untrusted input: an invalid row is skipped (listings) or not found (`findById`),
 * never an exception.
 */
export interface QueryCatalog {
  /** The record with this id, or null when it is missing or not a valid record. */
  findById(id: RecordId): Promise<QueryRecord | null>;
  /** One page of the valid records of a slot, after `cursor` (null for the first page). */
  listBySlot(slot: number, cursor: string | null, limit: number): Promise<CatalogPage>;
  /** One page of every valid record, after `cursor` (null for the first page). */
  listAll(cursor: string | null, limit: number): Promise<CatalogPage>;
  /** Every row of the table, valid or not. */
  count(): Promise<number>;
}
