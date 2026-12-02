import type { ProviderHealth } from '../../../domain/types/provider-health.types.js';

/** A provider's stored health plus whether it is paused at this very moment. */
export interface ProviderHealthView {
  readonly health: ProviderHealth;
  readonly paused: boolean;
}
