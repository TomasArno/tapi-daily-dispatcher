import type { CatalogPage, QueryCatalog, QueryRecord, RecordRef } from '../../catalog/index.js';
import { queryRecordOf, recordRefOf } from '../../catalog/index.js';
import { slotOfRecord } from '../../planning/index.js';
import type { Logger, RecordId } from '../../shared/kernel/index.js';
import type { InMemorySourceRow } from './types/in-memory-query-catalog.types.js';

/** Orders record ids lexicographically, as the Postgres adapter does. */
const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Holds raw rows and validates them on read, like the Postgres adapter: an invalid row is
 * skipped and counted by listings and not found by `findById`.
 */
export class InMemoryQueryCatalog implements QueryCatalog {
  private readonly rows = new Map<string, InMemorySourceRow>();
  private readonly slots = new Map<number, Set<string>>();

  constructor(
    records: readonly QueryRecord[] = [],
    private readonly logger?: Logger,
  ) {
    for (const record of records) this.upsert(record);
  }

  /** Adds or replaces a valid record. */
  upsert(record: QueryRecord): void {
    this.upsertRow(record);
  }

  /** Stores a row as it is, invalid or not: the source table is untrusted input. */
  upsertRow(row: InMemorySourceRow): void {
    this.rows.set(row.id, row);
    const slot = slotOfRecord(row.id);
    const ids = this.slots.get(slot) ?? new Set<string>();

    ids.add(row.id);
    this.slots.set(slot, ids);
  }

  /** Deletes a row and its slot entry; unknown ids are ignored. */
  remove(id: RecordId): void {
    this.rows.delete(id);
    this.slots.get(slotOfRecord(id))?.delete(id);
  }

  /** The record when the row exists and validates; invalid rows are logged and read as missing. */
  findById(id: RecordId): Promise<QueryRecord | null> {
    const row = this.rows.get(id);

    if (row === undefined) return Promise.resolve(null);

    const record = queryRecordOf(row);

    if (!record.ok) this.logInvalid(row.id, record.error);

    return Promise.resolve(record.ok ? record.value : null);
  }

  /** One page of the records planned for a slot, after `cursor`. */
  listBySlot(slot: number, cursor: string | null, limit: number): Promise<CatalogPage> {
    return Promise.resolve(this.page([...(this.slots.get(slot) ?? [])], cursor, limit));
  }

  /** One page of every record, after `cursor`. */
  listAll(cursor: string | null, limit: number): Promise<CatalogPage> {
    return Promise.resolve(this.page([...this.rows.keys()], cursor, limit));
  }

  /** Number of stored rows, valid or not. */
  count(): Promise<number> {
    return Promise.resolve(this.rows.size);
  }

  /** Orders and cuts one page, counting rows that fail validation. */
  private page(ids: string[], cursor: string | null, limit: number): CatalogPage {
    const after = ids.filter((id) => cursor === null || id > cursor).sort(byId);
    const window = after.slice(0, limit);
    const parsed = window.flatMap((id) => {
      const row = this.rows.get(id);

      if (row === undefined) return [];

      const bodyBytes = row.body === null ? undefined : Buffer.byteLength(row.body);

      return [{ row, ref: recordRefOf({ ...row, hasBody: row.body !== null, bodyBytes }) }];
    });
    const invalid = parsed.filter(({ ref }) => !ref.ok);

    invalid.forEach(({ row, ref }) => {
      if (!ref.ok) this.logInvalid(row.id, ref.error);
    });
    const items: RecordRef[] = parsed.flatMap(({ ref }) => (ref.ok ? [ref.value] : []));
    const invalidRows = invalid.length;
    const last = window.at(-1);

    return {
      items,
      // The cursor is the last row looked at, valid or not, so paging moves past bad rows.
      nextCursor: after.length > limit && last !== undefined ? last : null,
      invalidRows,
    };
  }

  /** Warns about a skipped row without logging its body. */
  private logInvalid(id: string, reason: string): void {
    this.logger?.warn('skipping invalid catalog row', { recordId: id, reason });
  }
}
