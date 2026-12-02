import type {
  ProviderHealth,
  ProviderHealthStore,
  SaveHealthResult,
} from '../../dispatch/index.js';
import { initialProviderHealth, SAVE_RESULT_KIND } from '../../dispatch/index.js';
import type { ProviderId } from '../../shared/kernel/index.js';

/** Provider health rows in a Map with the same version check as Postgres. */
export class InMemoryProviderHealthStore implements ProviderHealthStore {
  private readonly rows = new Map<ProviderId, ProviderHealth>();

  /** Stored health, or the initial one for a provider never seen. */
  get(provider: ProviderId): Promise<ProviderHealth> {
    return Promise.resolve(this.rows.get(provider) ?? initialProviderHealth(provider));
  }

  /** Saves only when the version matches the stored one, then bumps it. */
  save(health: ProviderHealth): Promise<SaveHealthResult> {
    const storedVersion = this.rows.get(health.provider)?.version ?? 0;

    if (health.version !== storedVersion) return Promise.resolve({ kind: SAVE_RESULT_KIND.STALE });

    const saved: ProviderHealth = { ...health, version: storedVersion + 1 };

    this.rows.set(health.provider, saved);

    return Promise.resolve({ kind: SAVE_RESULT_KIND.SAVED, health: saved });
  }
}
