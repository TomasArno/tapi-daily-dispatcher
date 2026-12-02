import type { Pool } from 'pg';

/** Options shared by every Postgres adapter. */
export interface PostgresOptions {
  /** Schema that holds every table this system owns. Tests pass a throwaway one. */
  readonly schema?: string;
}

/** Lets a mapper accept either a pool or a checked-out client. */
export type Queryable = Pick<Pool, 'query'>;

/** One result row with columns of unknown type; mappers check each column on read. */
export type Row = Record<string, unknown>;
