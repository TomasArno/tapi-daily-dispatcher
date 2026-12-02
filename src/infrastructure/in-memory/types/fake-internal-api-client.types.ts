import type { ApiCallRequest, CallOutcome } from '../../../dispatch/index.js';
import type { Clock } from '../../../shared/kernel/index.js';

/** A scripted answer: an outcome to return or an error to throw, after an optional virtual latency. */
export type FakeResponse =
  | { readonly outcome: CallOutcome; readonly latencyMs?: number }
  | { readonly throws: Error; readonly latencyMs?: number };

/** Computes the answer from the request, for defaults that depend on it. */
export type FakeResponder = (request: ApiCallRequest) => FakeResponse;

/** One call seen by the fake, with its virtual start and end time. */
export interface RecordedCall {
  readonly request: ApiCallRequest;
  readonly startedAt: number;
  endedAt: number | null;
  /** Calls to the same provider already in flight when this one started (I1 wants 0). */
  readonly concurrentWithSameProvider: number;
}

/** Collaborators and defaults of the fake client. */
export interface FakeInternalApiClientOptions {
  readonly clock: Clock;
  /** Makes each call take virtual time, e.g. `(ms) => fakeClock.advance(ms)`. */
  readonly advance?: (ms: number) => void;
  readonly defaultResponse?: FakeResponse | FakeResponder;
}
