import type { QueryCatalog, QueryRecord } from '../../../src/catalog/index.js';
import type { RecordId } from '../../../src/shared/kernel/index.js';

/** A source row exactly as stored: the table is not ours, so nothing about it is guaranteed. */
export interface SourceRowInput {
  readonly id: string;
  readonly provider: string;
  readonly endpoint: string;
  readonly body: string;
}

export interface QueryCatalogHarness {
  readonly catalog: QueryCatalog;
  /**
   * The id of the n-th record (n >= 1) in this adapter's id type. A BIGINT table can only hold
   * digits; ids are not zero-padded, so text order and numeric order differ (1, 10, 100, 2...).
   */
  idFor(n: number): RecordId;
  /** Inserts rows into the source table, which starts empty for every test. */
  seed(records: readonly QueryRecord[]): Promise<void>;
  /** Inserts rows as they are, invalid ones included. */
  seedRows(rows: readonly SourceRowInput[]): Promise<void>;
  /** Releases the catalog's resources and removes what the test seeded. */
  dispose(): Promise<void>;
}
