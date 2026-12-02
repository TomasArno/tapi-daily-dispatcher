/** The `queries.id` column types the seeder supports. */
export const ID_TYPE = { BIGINT: 'bigint', TEXT: 'text' } as const;

export const DEFAULT_SOURCE_SCHEMA = 'public';

export const SOURCE_TABLE = 'queries';

/** Rows per INSERT statement when the caller does not choose. */
export const DEFAULT_BATCH_SIZE = 5_000;
