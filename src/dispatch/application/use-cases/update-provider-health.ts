import type { ProviderId, Result } from '../../../shared/kernel/index.js';
import { err, ok } from '../../../shared/kernel/index.js';
import type { ProviderHealth } from '../../domain/types/provider-health.types.js';
import type { ProviderHealthStore } from '../ports/provider-health-store.js';
import { SAVE_RESULT_KIND } from '../constants/port-results.constants.js';
import {
  MAX_TRIES,
  PROVIDER_HEALTH_ERROR_KIND,
} from './constants/update-provider-health.constants.js';
import type { HealthConflict } from './types/update-provider-health.types.js';

/** Read-modify-write with optimistic concurrency, re-applying the change on a stale save. */
export async function updateProviderHealth(
  store: ProviderHealthStore,
  provider: ProviderId,
  change: (current: ProviderHealth) => ProviderHealth,
): Promise<Result<ProviderHealth, HealthConflict>> {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const saved = await store.save(change(await store.get(provider)));

    if (saved.kind === SAVE_RESULT_KIND.SAVED) return ok(saved.health);
  }

  return err({ kind: PROVIDER_HEALTH_ERROR_KIND.CONFLICT });
}
