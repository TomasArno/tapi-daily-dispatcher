import type { ApiCallRequest, CallOutcome, InternalApiClient } from '../../dispatch/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import { OK } from './constants/fake-internal-api-client.constants.js';
import type {
  FakeInternalApiClientOptions,
  FakeResponder,
  FakeResponse,
  RecordedCall,
} from './types/fake-internal-api-client.types.js';

/** Yields to the event loop so concurrent callers can interleave mid-call. */
const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Programmable InternalApiClient. Scripts are consumed per execution id first, then per
 * provider, then the default applies. Every call is recorded with its start and end time.
 */
export class FakeInternalApiClient implements InternalApiClient {
  private readonly clock: Clock;
  private readonly advance: ((ms: number) => void) | undefined;
  private defaultResponse: FakeResponse | FakeResponder;
  private readonly byExecution = new Map<string, FakeResponse[]>();
  private readonly byProvider = new Map<string, FakeResponse[]>();
  private readonly inFlight = new Map<string, number>();
  private readonly recorded: RecordedCall[] = [];

  constructor(options: FakeInternalApiClientOptions) {
    this.clock = options.clock;
    this.advance = options.advance;
    this.defaultResponse = options.defaultResponse ?? OK;
  }

  /** Queues responses for one execution; they are consumed in order, one per call. */
  scriptForExecution(executionId: string, ...responses: FakeResponse[]): void {
    this.byExecution.set(executionId, [...(this.byExecution.get(executionId) ?? []), ...responses]);
  }

  /** Queues responses for a provider, used when the execution has no script of its own. */
  scriptForProvider(provider: string, ...responses: FakeResponse[]): void {
    this.byProvider.set(provider, [...(this.byProvider.get(provider) ?? []), ...responses]);
  }

  /** Replaces the answer given when nothing is scripted. */
  setDefault(response: FakeResponse | FakeResponder): void {
    this.defaultResponse = response;
  }

  /** Snapshot of every call seen so far, in start order. */
  get calls(): readonly RecordedCall[] {
    return [...this.recorded];
  }

  /** Calls that started while another call to the same provider was in flight. */
  overlappingCalls(): readonly RecordedCall[] {
    return this.recorded.filter((call) => call.concurrentWithSameProvider > 0);
  }

  /** Records the call, lets other callers interleave, then answers from the script. */
  async call(request: ApiCallRequest): Promise<CallOutcome> {
    const response = this.nextResponse(request);
    const provider = request.provider;
    const alreadyInFlight = this.inFlight.get(provider) ?? 0;

    this.inFlight.set(provider, alreadyInFlight + 1);
    const call: RecordedCall = {
      request,
      startedAt: this.clock.now(),
      endedAt: null,
      concurrentWithSameProvider: alreadyInFlight,
    };

    this.recorded.push(call);

    try {
      await yieldToLoop();
      if (response.latencyMs !== undefined && this.advance) this.advance(response.latencyMs);

      await yieldToLoop();
    } finally {
      call.endedAt = this.clock.now();
      this.inFlight.set(provider, (this.inFlight.get(provider) ?? 1) - 1);
    }

    if ('throws' in response) throw response.throws;

    return response.outcome;
  }

  /** Script for the execution, then for the provider, then the default. */
  private nextResponse(request: ApiCallRequest): FakeResponse {
    const scripted =
      this.byExecution.get(request.idempotencyKey)?.shift() ??
      this.byProvider.get(request.provider)?.shift();

    if (scripted) return scripted;

    return typeof this.defaultResponse === 'function'
      ? this.defaultResponse(request)
      : this.defaultResponse;
  }
}
