import type { InternalApiClient } from '../../../src/dispatch/index.js';
import type { SCRIPTED_RESPONSE_KIND } from '../constants/internal-api-client.constants.js';

/** How the API behind the client answers the next call for a provider. */
export type ScriptedResponse =
  | {
      readonly kind: typeof SCRIPTED_RESPONSE_KIND.STATUS;
      readonly status: number;
      readonly body: string;
      readonly retryAfterSeconds?: number;
    }
  | { readonly kind: typeof SCRIPTED_RESPONSE_KIND.HANG }
  | { readonly kind: typeof SCRIPTED_RESPONSE_KIND.DROP };

export interface InternalApiClientHarness {
  readonly client: InternalApiClient;
  /** Programs the next answer of the API for calls of `provider`. */
  respond(provider: string, response: ScriptedResponse): Promise<void>;
  /** An endpoint the client must call. */
  readonly validEndpoint: string;
  /** An endpoint outside the allowed origin: must be rejected without calling. */
  readonly foreignEndpoint: string;
  /** Timeout passed on every call; keep it short for real servers. */
  readonly timeoutMs: number;
  /** Releases the client's resources and stops the scripted API. */
  dispose(): Promise<void>;
}
