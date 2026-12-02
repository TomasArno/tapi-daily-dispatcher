import type { Clock } from '../../../shared/kernel/index.js';

export interface FetchInternalApiClientOptions {
  /** INTERNAL_API_BASE_URL: the only origin this client will ever call. */
  readonly baseUrl: string;
  readonly clock: Clock;
  /** Hard cap on bytes read from one response; default 8 MiB. */
  readonly maxResponseBytes?: number;
  readonly fetch?: typeof fetch;
}
