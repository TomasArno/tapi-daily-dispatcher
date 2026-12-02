import type { Clock, Logger, ProviderId, Result } from '../../../shared/kernel/index.js';
import { err } from '../../../shared/kernel/index.js';
import { pauseProvider } from '../../domain/provider-health.js';
import type { ProviderHealth } from '../../domain/types/provider-health.types.js';
import type { ProviderHealthStore } from '../ports/provider-health-store.js';
import type { PauseProviderError } from './types/pause-provider.types.js';
import { PROVIDER_HEALTH_ERROR_KIND } from './constants/update-provider-health.constants.js';
import { updateProviderHealth } from './update-provider-health.js';

/** Lets an operator stop all calls to a provider until a given instant. */
export class PauseProvider {
  constructor(
    private readonly deps: {
      readonly clock: Clock;
      readonly logger: Logger;
      readonly health: ProviderHealthStore;
    },
  ) {}

  /** Pauses the provider until `until` (epoch ms); a pause that already ended is rejected. */
  async execute(
    provider: ProviderId,
    until: number,
  ): Promise<Result<ProviderHealth, PauseProviderError>> {
    if (until <= this.deps.clock.now())
      return err({ kind: PROVIDER_HEALTH_ERROR_KIND.UNTIL_NOT_IN_FUTURE });

    const result = await updateProviderHealth(this.deps.health, provider, (health) =>
      pauseProvider(health, until),
    );

    if (result.ok) this.deps.logger.warn('provider paused', { provider, until });

    return result;
  }
}
