/** A row as stored in the source table, before any validation. */
export interface InMemorySourceRow {
  readonly id: string;
  readonly provider: string;
  readonly endpoint: string;
  readonly body: string | null;
}
