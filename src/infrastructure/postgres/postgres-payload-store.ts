import type { Pool } from 'pg';
import type { PayloadStore } from '../../dispatch/index.js';
import { PREFIX } from './constants/postgres-payload-store.constants.js';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { COLUMN_TYPE, DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, run } from './sql.js';
import type { PostgresOptions } from './types/sql.types.js';

/** Blobs in a BYTEA column: fine for local runs; the AWS adapter would be S3 behind the same port. */
export class PostgresPayloadStore implements PayloadStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'payloads');
  }

  /** Upserts the blob under its key and returns the reference to read it back. */
  async put(key: string, bytes: Uint8Array): Promise<string> {
    await run(
      this.pool,
      `INSERT INTO ${this.table} (key, bytes) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET bytes = EXCLUDED.bytes`,
      [key, Buffer.from(bytes)],
    );

    return `${PREFIX}${key}`;
  }

  /** Reads a blob by reference; null for a foreign scheme or a missing key. */
  async get(ref: string): Promise<Uint8Array | null> {
    if (!ref.startsWith(PREFIX)) return null;

    const { rows } = await run(this.pool, `SELECT bytes FROM ${this.table} WHERE key = $1`, [
      ref.slice(PREFIX.length),
    ]);
    const row = rows[0];

    if (!row) return null;
    if (!Buffer.isBuffer(row.bytes))
      throw new AppError(ERROR_CODE.UNEXPECTED_COLUMN_TYPE, {
        expected: COLUMN_TYPE.BYTEA,
        actual: typeof row.bytes,
      });

    return new Uint8Array(row.bytes);
  }
}
