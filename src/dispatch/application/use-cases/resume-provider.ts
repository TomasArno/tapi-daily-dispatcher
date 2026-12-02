import type { Logger, ProviderId, Result } from '../../../shared/kernel/index.js';
import { resumeProvider } from '../../domain/provider-health.js';
import type { ProviderHealth } from '../../domain/types/provider-health.types.js';
import type { ProviderHealthStore } from '../ports/provider-health-store.js';
import { updateProviderHealth } from './update-provider-health.js';
import type { HealthConflict } from './types/update-provider-health.types.js';

/** Lets an operator lift any pause or breaker block of a provider right away. */
export class ResumeProvider {
  constructor(
    private readonly deps: { readonly logger: Logger; readonly health: ProviderHealthStore },
  ) {}

  /** Clears the provider's block, whether manual or automatic. */
  async execute(provider: ProviderId): Promise<Result<ProviderHealth, HealthConflict>> {
    const result = await updateProviderHealth(this.deps.health, provider, resumeProvider);

    if (result.ok) this.deps.logger.warn('provider resumed', { provider });

    return result;
  }
}
