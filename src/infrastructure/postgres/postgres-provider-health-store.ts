import type { Pool } from 'pg';
import type {
  BlockReason,
  ProviderHealth,
  ProviderHealthStore,
  SaveHealthResult,
} from '../../dispatch/index.js';
import { initialProviderHealth, SAVE_RESULT_KIND } from '../../dispatch/index.js';
import type { ProviderId } from '../../shared/kernel/index.js';
import { toProviderId } from '../../shared/kernel/index.js';
import { blockReason } from './schemas/postgres-provider-health-store.schemas.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, toNullableNumber, toNumber, toText, run } from './sql.js';
import type { PostgresOptions, Row } from './types/sql.types.js';

/** Rebuilds a health record from a row, validating the block reason instead of casting it. */
export function healthFromRow(row: Row): ProviderHealth {
  const reason: BlockReason | null = blockReason.parse(row.block_reason);

  return {
    provider: toProviderId(toText(row.provider)),
    consecutiveFailures: toNumber(row.consecutive_failures),
    trips: toNumber(row.trips),
    blockedUntil: toNullableNumber(row.blocked_until),
    blockReason: reason,
    version: toNumber(row.version),
  };
}

/** Provider health rows with the same optimistic version check as the executions. */
export class PostgresProviderHealthStore implements ProviderHealthStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'provider_health');
  }

  /** Stored health, or the initial one for a provider never seen. */
  async get(provider: ProviderId): Promise<ProviderHealth> {
    const { rows } = await run(
      this.pool,
      `SELECT provider, consecutive_failures, trips, blocked_until, block_reason, version
       FROM ${this.table} WHERE provider = $1`,
      [provider],
    );
    const row = rows[0];

    return row ? healthFromRow(row) : initialProviderHealth(provider);
  }

  /** INSERT for a first save, version-checked UPDATE after; no match means stale. */
  async save(health: ProviderHealth): Promise<SaveHealthResult> {
    const nextVersion = health.version + 1;
    const values = [
      health.provider,
      health.consecutiveFailures,
      health.trips,
      health.blockedUntil,
      health.blockReason,
      nextVersion,
    ];
    const result =
      health.version === 0
        ? await run(
            this.pool,
            `INSERT INTO ${this.table} (provider, consecutive_failures, trips, blocked_until,
               block_reason, version)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (provider) DO NOTHING`,
            values,
          )
        : await run(
            this.pool,
            `UPDATE ${this.table}
             SET consecutive_failures = $2, trips = $3, blocked_until = $4, block_reason = $5,
                 version = $6
             WHERE provider = $1 AND version = $7`,
            [...values, health.version],
          );

    if (result.rowCount !== 1) return { kind: SAVE_RESULT_KIND.STALE };

    return { kind: SAVE_RESULT_KIND.SAVED, health: { ...health, version: nextVersion } };
  }
}
