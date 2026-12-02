import type { Pool } from 'pg';
import type { ProviderLease, ProviderLeaseStore } from '../../dispatch/index.js';
import type { Clock, ProviderId } from '../../shared/kernel/index.js';
import { toProviderId } from '../../shared/kernel/index.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, toNumber, toText, run } from './sql.js';
import type { PostgresOptions, Row } from './types/sql.types.js';

/** Maps a lease row to the port type, checking each column. */
function toLease(row: Row): ProviderLease {
  return {
    provider: toProviderId(toText(row.provider)),
    owner: toText(row.owner),
    acquiredAt: toNumber(row.acquired_at),
    expiresAt: toNumber(row.expires_at),
  };
}

/**
 * Expiry is judged against the injected Clock, passed as a parameter, and never against the
 * database clock. That keeps simulations and tests deterministic and gives every process one notion
 * of "now" for a lease (skew between app hosts is the margin R22 already budgets for).
 */
export class PostgresProviderLeaseStore implements ProviderLeaseStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    private readonly clock: Clock,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'provider_leases');
  }

  /** One statement: insert when free, take over only when the existing lease has expired. */
  async acquire(provider: ProviderId, owner: string, ttlMs: number): Promise<ProviderLease | null> {
    const now = this.clock.now();
    const { rows } = await run(
      this.pool,
      `INSERT INTO ${this.table} AS l (provider, owner, acquired_at, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (provider) DO UPDATE
         SET owner = EXCLUDED.owner, acquired_at = EXCLUDED.acquired_at,
             expires_at = EXCLUDED.expires_at
         WHERE l.expires_at <= $3
       RETURNING provider, owner, acquired_at, expires_at`,
      [provider, owner, now, now + ttlMs],
    );
    const row = rows[0];

    return row ? toLease(row) : null;
  }

  /** Deletes the lease only if the caller still owns it. */
  async release(lease: ProviderLease): Promise<void> {
    await run(this.pool, `DELETE FROM ${this.table} WHERE provider = $1 AND owner = $2`, [
      lease.provider,
      lease.owner,
    ]);
  }

  /** The unexpired lease of a provider, if any. */
  async current(provider: ProviderId): Promise<ProviderLease | null> {
    const { rows } = await run(
      this.pool,
      `SELECT provider, owner, acquired_at, expires_at FROM ${this.table}
       WHERE provider = $1 AND expires_at > $2`,
      [provider, this.clock.now()],
    );
    const row = rows[0];

    return row ? toLease(row) : null;
  }
}
