import type { ProviderId } from '../../../shared/kernel/index.js';
import type { ProviderHealth } from '../../domain/types/provider-health.types.js';
import type { SAVE_RESULT_KIND } from '../constants/port-results.constants.js';

/** Result of a conditional health save: the stored health, or a version conflict. */
export type SaveHealthResult =
  | { readonly kind: typeof SAVE_RESULT_KIND.SAVED; readonly health: ProviderHealth }
  | { readonly kind: typeof SAVE_RESULT_KIND.STALE };

/** `get` of an unknown provider returns `initialProviderHealth` (version 0). */
export interface ProviderHealthStore {
  /** Reads the provider's circuit breaker and pause state. */
  get(provider: ProviderId): Promise<ProviderHealth>;
  /** Conditional on `health.version`; on success the returned health carries version + 1. */
  save(health: ProviderHealth): Promise<SaveHealthResult>;
}
