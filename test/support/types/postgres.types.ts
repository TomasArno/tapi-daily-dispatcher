export interface TestSchema {
  /** Name of the throwaway schema holding the test's tables. */
  readonly schema: string;
  /** Empties every table, keeping the schema and its migrations. */
  reset(): Promise<void>;
  /** Drops the whole schema, tables included. */
  drop(): Promise<void>;
}
