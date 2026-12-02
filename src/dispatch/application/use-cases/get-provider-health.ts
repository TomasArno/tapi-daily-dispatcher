import type { Clock, ProviderId } from '../../../shared/kernel/index.js';
import { isProviderPaused } from '../../domain/provider-health.js';
import type { ProviderHealthStore } from '../ports/provider-health-store.js';
import type { ProviderHealthView } from './types/get-provider-health.types.js';

/** Reads the circuit breaker and pause state of one provider, for operators. */
export class GetProviderHealth {
  constructor(
    private readonly deps: { readonly clock: Clock; readonly health: ProviderHealthStore },
  ) {}

  /** Reads the provider's health and evaluates its pause against the current time. */
  async execute(provider: ProviderId): Promise<ProviderHealthView> {
    const health = await this.deps.health.get(provider);

    return { health, paused: isProviderPaused(health, this.deps.clock.now()) };
  }
}
