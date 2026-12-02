import type { ApiCallRequest, CallOutcome } from '../../src/dispatch/index.js';
import { CALL_OUTCOME_KIND } from '../../src/dispatch/index.js';
import {
  AppError,
  ERROR_CODE,
  HTTP_STATUS,
  parseExecutionId,
} from '../../src/shared/kernel/index.js';
import type { ProviderId } from '../../src/shared/kernel/index.js';
import { ANSWER_KIND, BODY, MIX_KEYS } from './constants/api.constants.js';
import type {
  Answer,
  CallPlan,
  HttpOutcome,
  ProviderSetup,
  TimedOutcome,
} from './types/api.types.js';
import type { ApiCall } from './types/observe.types.js';
import type { Observations } from './observe.js';
import { hash01, pickWeighted, sampleLatency } from './rng.js';
import { OUTAGE_MODE } from './constants/scenario.constants.js';
import type { VirtualScheduler } from './scheduler.js';

/**
 * The internal API as a black box, keyed by (execution, attempt) so the same seed gives the same
 * answer to the same attempt in every run. It is also the I1 observation point. It records when
 * each call arrived and when its lambdas stopped working. After a client timeout or a
 * client crash, that is later than when the client stopped waiting.
 */
export class SimulatedApi {
  private seq = 0;

  constructor(
    private readonly seed: number,
    private readonly scheduler: VirtualScheduler,
    private readonly providers: ReadonlyMap<ProviderId, ProviderSetup>,
    private readonly observations: Observations,
    /** Longest the API lambdas run for one call (they are killed after it). */
    private readonly maxDurationMs: number,
  ) {}

  /**
   * Accepts one call: decides how the API answers it, records it for the checkers and returns
   * what the client will see and when.
   *
   * @throws When the idempotency key is not a valid execution id (a simulator bug).
   */
  begin(request: ApiCallRequest, worker: string): CallPlan {
    const now = this.scheduler.now();
    const key = parseExecutionId(request.idempotencyKey);

    if (!key.ok)
      throw new AppError(ERROR_CODE.SIMULATION_FAILED, {
        detail: `bad idempotency key ${request.idempotencyKey}`,
      });

    const setup = this.providers.get(request.provider);
    /** Keyed draw for this (execution, attempt). It is the same in every run of the seed. */
    const draw = (purpose: string): number =>
      hash01(this.seed, purpose, request.idempotencyKey, request.attempt);
    const answer = this.answer(setup, now, draw);
    const stage1 = this.stage(setup, 'stage1', draw);
    const stage2 = this.stage(setup, 'stage2', draw);

    /** Retry-After the API would send, uniform in the provider's range. */
    const retryAfter = (): number => {
      const range = setup?.profile.retryAfterMs ?? { minMs: 30_000, maxMs: 30_000 };

      return Math.round(range.minMs + draw('retry_after') * (range.maxMs - range.minMs));
    };

    const { workMs: rawWorkMs, outcome: answered } = this.respond(
      answer,
      stage1,
      stage2,
      retryAfter,
    );
    const workMs = Math.min(Math.max(0, rawWorkMs), this.maxDurationMs);
    const waitMs =
      answer.kind === ANSWER_KIND.NETWORK_ERROR ? Math.max(1, Math.round(stage1 / 10)) : workMs;
    const timedOut = answer.kind === ANSWER_KIND.HANG || waitMs > request.timeoutMs;
    const clientDelayMs = timedOut ? request.timeoutMs : waitMs;
    const outcome: CallOutcome = timedOut
      ? { kind: CALL_OUTCOME_KIND.TIMEOUT, durationMs: clientDelayMs }
      : { ...answered, durationMs: clientDelayMs };

    const call: ApiCall = {
      seq: this.seq++,
      provider: request.provider,
      executionId: request.idempotencyKey,
      businessDate: key.value.businessDate,
      attempt: request.attempt,
      worker,
      start: now,
      serverEnd: now + workMs,
      clientEnd: null,
      outcome: outcome.kind === CALL_OUTCOME_KIND.HTTP ? String(outcome.status) : outcome.kind,
    };

    this.observations.calls.push(call);

    return { call, outcome, clientDelayMs };
  }

  /**
   * Describes what the API does for one answer, namely how long its lambdas work and what the client would see.
   * The duration is zero here because the caller fills it in once the client's own timeout is known.
   */
  private respond(
    answer: { kind: Answer; retryAfterMs?: number },
    stage1: number,
    stage2: number,
    retryAfter: () => number,
  ): { workMs: number; outcome: TimedOutcome } {
    /** An HTTP answer with a zero duration, filled in once the client's timeout is known. */
    const http = (status: number, body: string): HttpOutcome => ({
      kind: CALL_OUTCOME_KIND.HTTP,
      status,
      body,
      durationMs: 0,
    });

    switch (answer.kind) {
      case ANSWER_KIND.SUCCESS:
        return { workMs: stage1 + stage2, outcome: http(HTTP_STATUS.OK, BODY) };
      case ANSWER_KIND.BAD_REQUEST:
        return {
          workMs: stage1 + stage2,
          outcome: http(HTTP_STATUS.BAD_REQUEST, '{"error":"bad request"}'),
        };
      case ANSWER_KIND.SERVER_ERROR:
        return {
          workMs: stage1 + stage2,
          outcome: http(HTTP_STATUS.INTERNAL_SERVER_ERROR, '{"error":"internal"}'),
        };
      case ANSWER_KIND.UNAUTHORIZED:
        return {
          workMs: stage1,
          outcome: http(HTTP_STATUS.UNAUTHORIZED, '{"error":"unauthorized"}'),
        };
      case ANSWER_KIND.THROTTLED:
        return {
          workMs: stage1,
          outcome: {
            ...http(HTTP_STATUS.TOO_MANY_REQUESTS, '{"error":"slow down"}'),
            retryAfterMs: answer.retryAfterMs ?? retryAfter(),
          },
        };
      case ANSWER_KIND.UNAVAILABLE:
        return {
          workMs: Math.min(stage1, 2_000),
          outcome: {
            ...http(HTTP_STATUS.SERVICE_UNAVAILABLE, '{"error":"unavailable"}'),
            retryAfterMs: retryAfter(),
          },
        };
      case ANSWER_KIND.HANG:
        return {
          workMs: this.maxDurationMs,
          outcome: { kind: CALL_OUTCOME_KIND.TIMEOUT, durationMs: 0 },
        };
      case ANSWER_KIND.NETWORK_ERROR:
        // The connection is refused, so the request never reaches a lambda.
        return {
          workMs: 0,
          outcome: {
            kind: CALL_OUTCOME_KIND.NETWORK_ERROR,
            durationMs: 0,
            reason: 'ECONNREFUSED',
          },
        };
    }
  }

  /** Draws how long one lambda stage takes for this call, scaled by the provider's latency. */
  private stage(
    setup: ProviderSetup | undefined,
    stage: 'stage1' | 'stage2',
    draw: (purpose: string) => number,
  ): number {
    if (setup === undefined) return 0;

    const ms = sampleLatency(setup.profile[stage], draw(`${stage}a`), draw(`${stage}b`));

    return Math.max(0, Math.round(ms * setup.latencyScale));
  }

  /** Picks the answer the API gives now. An outage window comes first, then throttling, then the mix. */
  private answer(
    setup: ProviderSetup | undefined,
    now: number,
    draw: (purpose: string) => number,
  ): { kind: Answer; retryAfterMs?: number } {
    if (setup === undefined) return { kind: ANSWER_KIND.SUCCESS };

    const outage = setup.outages.find((w) => now >= w.from && now < w.until);

    if (outage !== undefined) {
      switch (outage.window.mode) {
        case OUTAGE_MODE.UNAVAILABLE:
          return { kind: ANSWER_KIND.UNAVAILABLE };
        case OUTAGE_MODE.NETWORK_ERROR:
          return { kind: ANSWER_KIND.NETWORK_ERROR };
        case OUTAGE_MODE.HANG:
          return { kind: ANSWER_KIND.HANG };
      }
    }

    const throttle = setup.throttles.find((w) => now >= w.from && now < w.until);

    if (throttle !== undefined && draw('throttle') < throttle.window.probability) {
      return { kind: ANSWER_KIND.THROTTLED, retryAfterMs: throttle.window.retryAfterMs };
    }

    const mix = setup.profile.mix;
    const index = pickWeighted(
      MIX_KEYS.map((name) => mix[name]),
      draw('outcome'),
    );

    return { kind: MIX_KEYS[index] ?? ANSWER_KIND.SUCCESS };
  }
}
