import type { Pool, QueryConfig } from 'pg';

/** Options shared by every Postgres adapter. */
export interface PostgresOptions {
  /** Schema that holds every table this system owns. Tests pass a throwaway one. */
  readonly schema?: string;
}

/** Lets a mapper accept either a pool or a checked-out client. */
export type Queryable = Pick<Pool, 'query'>;

/** One result row with columns of unknown type; mappers check each column on read. */
export type Row = Record<string, unknown>;

/**
 * A query with its own client-side timeout. `pg` honours `query_timeout` per query, over the
 * pool's, but its type definitions leave the field out.
 */
export interface TimedQueryConfig extends QueryConfig<unknown[]> {
  readonly query_timeout: number;
}
