import type { ExecutionId, ProviderId } from '../../../shared/kernel/index.js';
import type { CallOutcome } from '../../domain/types/call-outcome.types.js';

/** One call to the internal API, with the key that makes repeating it safe. */
export interface ApiCallRequest {
  readonly endpoint: string;
  readonly body: string;
  readonly idempotencyKey: ExecutionId;
  readonly provider: ProviderId;
  readonly attempt: number;
  readonly timeoutMs: number;
}

/** Never throws for expected failures: they come back as a CallOutcome. */
export interface InternalApiClient {
  /** Performs the call and reports how it ended. Classifying that ending belongs to the domain. */
  call(request: ApiCallRequest): Promise<CallOutcome>;
}
