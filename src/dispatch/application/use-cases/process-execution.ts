import type { QueryRecord } from '../../../catalog/index.js';
import { METRIC, describeError, executionIdOf } from '../../../shared/kernel/index.js';
import type { ProviderId } from '../../../shared/kernel/index.js';
import { CALL_OUTCOME_KIND } from '../../domain/constants/call-outcome.constants.js';
import type { CallOutcome } from '../../domain/types/call-outcome.types.js';
import { classifyOutcome } from '../../domain/classify-outcome.js';
import type { OutcomeClass } from '../../domain/types/classify-outcome.types.js';
import { Execution } from '../../domain/execution.js';
import { deliveryLogFields, queuedMessageOf } from '../../domain/execution-message.js';
import { EXECUTION_STATUS } from '../../domain/constants/execution-status.constants.js';
import { applyCallEffect, isProviderPaused } from '../../domain/provider-health.js';
import type { CallTiming, ProviderHealth } from '../../domain/types/provider-health.types.js';
import type { ProviderLease } from '../../domain/types/provider-lease.types.js';
import { DISPOSITION_KIND, SAVE_RESULT_KIND } from '../constants/port-results.constants.js';
import type { Delivery, Disposition } from '../ports/execution-inbox.js';
import {
  ACK,
  ATTEMPT_CHECK_KIND,
  MESSAGE_OUTCOME,
} from './constants/process-execution.constants.js';
import type {
  AttemptCheck,
  Context,
  EndedOutcome,
  LeasedAttempt,
  MessageOutcome,
  ProcessExecutionDeps,
} from './types/process-execution.types.js';
import { coolInterruptedProvider } from './cool-interrupted-provider.js';
import { responseResult } from './response-result.js';
import { retryScheduleFor } from './retry-schedule.js';
import { updateProviderHealth } from './update-provider-health.js';

/** Spec §7.2: turns one delivered message into at most one API call. */
export class ProcessExecution {
  constructor(private readonly deps: ProcessExecutionDeps) {}

  /**
   * Processes one delivery: settles it without a call when it is a duplicate, stale, late or
   * for a vanished record, and otherwise runs the attempt under the provider's lease. The
   * disposition tells the inbox to ack the message or hold it.
   */
  async execute(delivery: Delivery): Promise<Disposition> {
    const { message } = delivery;
    const id = executionIdOf(message.recordId, message.businessDate);
    const ctx: Context = {
      message,
      id,
      log: deliveryLogFields(message, delivery.deliveryCount),
    };
    const existing = await this.deps.executions.find(id);

    if (existing?.isTerminal) return this.ack(ctx, MESSAGE_OUTCOME.DUPLICATE);

    const now = this.deps.clock.now();

    if (now >= this.deps.calendar.deadlineOf(message.businessDate)) {
      if (existing !== null)
        return this.end(ctx, existing, MESSAGE_OUTCOME.EXPIRED, (e) => e.expire(now));

      return this.expireUnstarted(ctx, now);
    }

    const record = await this.deps.catalog.findById(message.recordId);

    if (record === null)
      return this.end(ctx, existing, MESSAGE_OUTCOME.CANCELLED, (e) => e.cancel(now));
    if (record.provider !== message.provider) return this.reroute(ctx, record.provider);

    const check = this.checkAttempt(existing, message.attempt);

    switch (check.kind) {
      case ATTEMPT_CHECK_KIND.STALE:
        return this.ack(ctx, MESSAGE_OUTCOME.STALE_MESSAGE);
      case ATTEMPT_CHECK_KIND.REDELIVERED:
        return this.redelivered(ctx, check.execution);
      case ATTEMPT_CHECK_KIND.STARTABLE:
        return this.whenProviderAvailable(ctx, delivery, check.execution, record);
    }
  }

  /** Compares the message's attempt number with the stored execution to see what it asks for. */
  private checkAttempt(execution: Execution | null, attempt: number): AttemptCheck {
    if (execution === null)
      return attempt === 1
        ? { kind: ATTEMPT_CHECK_KIND.STARTABLE, execution }
        : { kind: ATTEMPT_CHECK_KIND.STALE };

    switch (execution.status) {
      case EXECUTION_STATUS.RETRY_SCHEDULED:
        return attempt === execution.attemptsStarted + 1
          ? { kind: ATTEMPT_CHECK_KIND.STARTABLE, execution }
          : { kind: ATTEMPT_CHECK_KIND.STALE };
      case EXECUTION_STATUS.IN_PROGRESS:
        return attempt === execution.attemptsStarted
          ? { kind: ATTEMPT_CHECK_KIND.REDELIVERED, execution }
          : { kind: ATTEMPT_CHECK_KIND.STALE };
      case EXECUTION_STATUS.SUCCEEDED:
      case EXECUTION_STATUS.FAILED:
      case EXECUTION_STATUS.EXHAUSTED:
      case EXECUTION_STATUS.EXPIRED:
      case EXECUTION_STATUS.CANCELLED:
        return { kind: ATTEMPT_CHECK_KIND.STALE };
    }
  }

  /** The process died between starting and finishing the attempt, or is still calling. */
  private async redelivered(ctx: Context, execution: Execution): Promise<Disposition> {
    const now = this.deps.clock.now();
    // The lease that matters is the one of the provider the open attempt is calling. After a
    // re-route the message names the record's NEW provider, whose lease says nothing about
    // whether the old call is still running (I3).
    const lease = await this.deps.leases.current(execution.provider);

    if (lease !== null) {
      return this.hold(
        ctx,
        MESSAGE_OUTCOME.LIVE_LEASE,
        Math.min(lease.expiresAt - now, this.deps.policy.maxHoldMs),
      );
    }

    // The interrupted call may still be running in the API. Its provider rests before the retry
    // is released, or the next message of the group could call it at once.
    if (!(await coolInterruptedProvider(this.deps, execution, now)))
      return this.hold(ctx, MESSAGE_OUTCOME.STALE_VERSION, this.deps.policy.staleHoldMs);

    const health = await this.deps.health.get(ctx.message.provider);

    execution.recoverInterrupted(now, this.schedule(ctx, execution.attemptsStarted, now, health));

    return this.persistThenAck(ctx, execution, MESSAGE_OUTCOME.RECOVERED);
  }

  /**
   * Starts the attempt if the provider is not paused and its lease can be taken; otherwise holds
   * the message (or parks the execution once it has been held too many times).
   */
  private async whenProviderAvailable(
    ctx: Context,
    delivery: Delivery,
    execution: Execution | null,
    record: QueryRecord,
  ): Promise<Disposition> {
    const { policy } = this.deps;
    const now = this.deps.clock.now();
    const health = await this.deps.health.get(ctx.message.provider);

    if (isProviderPaused(health, now)) {
      const blockedUntil = health.blockedUntil ?? now;

      // Every hold is one more receive: past the limit, park instead of feeding the DLQ.
      if (delivery.deliveryCount < policy.maxHoldsPerMessage) {
        return this.hold(
          ctx,
          MESSAGE_OUTCOME.PROVIDER_PAUSED,
          Math.min(blockedUntil - now, policy.maxHoldMs),
        );
      }

      const parked = this.parkUntil(ctx, execution, blockedUntil, now);

      return this.persistThenAck(
        ctx,
        parked,
        parked.isTerminal ? MESSAGE_OUTCOME.EXPIRED : MESSAGE_OUTCOME.PARKED,
      );
    }

    const lease = await this.deps.leases.acquire(
      ctx.message.provider,
      this.leaseOwner(ctx),
      policy.leaseTtlMs,
    );

    if (lease === null)
      return this.hold(ctx, MESSAGE_OUTCOME.LEASE_CONFLICT, policy.leaseConflictHoldMs);

    try {
      return await this.attempt(ctx, { execution, record, health, lease });
    } finally {
      await this.release(ctx, lease);
    }
  }

  /**
   * Frees the lease after the attempt. A failure is only logged, because the lease expires by
   * itself. Thrown from the `finally`, it would replace the disposition of an attempt that is
   * already saved, and the message would come back instead of being acked.
   */
  private async release(ctx: Context, lease: ProviderLease): Promise<void> {
    try {
      await this.deps.leases.release(lease);
    } catch (error) {
      this.deps.logger.warn('provider lease release failed', {
        ...ctx.log,
        ...describeError(error),
      });
    }
  }

  /** True while the lease outlives a call that starts at `at` and runs to its timeout (I1). */
  private coversCall(lease: ProviderLease, at: number): boolean {
    return lease.expiresAt - at >= this.deps.policy.requestTimeoutMs;
  }

  /**
   * Waits for a paused provider without consuming an attempt, creating the execution if it does
   * not exist yet. A pause that outlasts the day expires it instead (it could never start).
   */
  private parkUntil(
    ctx: Context,
    execution: Execution | null,
    blockedUntil: number,
    now: number,
  ): Execution {
    const deadline = this.deps.calendar.deadlineOf(ctx.message.businessDate);

    if (execution === null) {
      return Execution.parkNew({ ...this.identity(ctx), until: blockedUntil, now, deadline });
    }

    execution.park(blockedUntil, now, deadline);

    return execution;
  }

  /** A lease owner unique per acquisition, so a late release can never free someone else's lease. */
  private leaseOwner(ctx: Context): string {
    const nonce = Math.floor(this.deps.random.next() * 2 ** 32).toString(36);

    return `${ctx.id}:${ctx.message.attempt}:${nonce}`;
  }

  /**
   * Runs one attempt while holding the provider lease: opens it, saves it, makes the call and
   * records what came back. The deadline and the lease are checked twice, before the attempt is
   * opened and again right before sending, so no call starts after the day is over (I4) or with a
   * lease that could expire while it is in flight (I1).
   */
  private async attempt(ctx: Context, held: LeasedAttempt): Promise<Disposition> {
    const { execution, record, health, lease } = held;
    const { policy } = this.deps;
    const { message } = ctx;
    const startedAt = this.deps.clock.now();

    // Time passed since step 2 (lease, reads): re-check so no call starts after the deadline.
    if (startedAt >= this.deps.calendar.deadlineOf(message.businessDate)) {
      if (execution === null) return this.persistExpiredUnstarted(ctx, record.provider, startedAt);

      return this.end(ctx, execution, MESSAGE_OUTCOME.EXPIRED, (e) => e.expire(startedAt));
    }

    // Too little of the lease is left for a whole call. No attempt is opened and the message
    // comes back to take a fresh lease, as when the lease could not be taken.
    if (!this.coversCall(lease, startedAt))
      return this.hold(ctx, MESSAGE_OUTCOME.LEASE_CONFLICT, policy.leaseConflictHoldMs);

    const started = await this.deps.executions.save(this.open(ctx, execution, startedAt));

    if (started.kind === SAVE_RESULT_KIND.STALE)
      return this.hold(ctx, MESSAGE_OUTCOME.STALE_VERSION, policy.staleHoldMs);

    // The save above takes time too. This is the last point where the call can still be avoided,
    // so the deadline is checked against the clock read immediately before sending (I4).
    const callStartedAt = this.deps.clock.now();

    if (callStartedAt >= this.deps.calendar.deadlineOf(message.businessDate)) {
      started.execution.expire(callStartedAt);

      return this.persistThenAck(ctx, started.execution, MESSAGE_OUTCOME.EXPIRED);
    }

    // The save ate into the lease. The attempt is already open, so it ends as interrupted and
    // its retry is scheduled. Nothing was sent, so the provider does not rest. The attempt still
    // counts: a store that slow on every save would use up the record's attempts without a call.
    if (!this.coversCall(lease, callStartedAt)) {
      started.execution.recoverInterrupted(
        callStartedAt,
        this.schedule(ctx, message.attempt, callStartedAt, health),
      );

      return this.persistThenAck(ctx, started.execution, MESSAGE_OUTCOME.LEASE_EXPIRING);
    }

    const outcome = await this.deps.api.call({
      endpoint: record.endpoint,
      body: record.body,
      idempotencyKey: ctx.id,
      provider: message.provider,
      attempt: message.attempt,
      timeoutMs: policy.requestTimeoutMs,
    });

    await this.finishAttempt(ctx, started.execution, outcome, callStartedAt, health);

    return this.ack(ctx, MESSAGE_OUTCOME.ATTEMPTED);
  }

  /** Opens the attempt: attempt 1 creates the execution, a later one resumes the waiting one. */
  private open(ctx: Context, execution: Execution | null, startedAt: number): Execution {
    const { policy } = this.deps;

    if (execution === null) {
      return Execution.startFirstAttempt({
        ...this.identity(ctx),
        now: startedAt,
        maxAttempts: policy.maxAttempts,
      });
    }

    execution.startAttempt({
      attempt: ctx.message.attempt,
      now: startedAt,
      maxAttempts: policy.maxAttempts,
      provider: ctx.message.provider,
    });

    return execution;
  }

  /**
   * Classifies the call's outcome and records it: completes the attempt, saves the execution,
   * updates the provider's health and emits metrics and the log line. A lost save is only
   * reported, because whoever won the race already moved the execution on.
   */
  private async finishAttempt(
    ctx: Context,
    finished: Execution,
    outcome: CallOutcome,
    callStartedAt: number,
    health: ProviderHealth,
  ): Promise<void> {
    const { policy } = this.deps;
    const { message } = ctx;
    const finishedAt = this.deps.clock.now();
    const outcomeClass = classifyOutcome(outcome);
    const timing = { now: finishedAt, callStartedAt };
    const healthAfter = applyCallEffect(health, outcomeClass.healthEffect, timing, policy);
    const result = await responseResult(
      outcome,
      outcomeClass.verdict,
      { executionId: ctx.id, attempt: message.attempt },
      this.deps.payloads,
      policy.maxInlineResponseBytes,
    );
    const durationMs =
      outcome.kind === CALL_OUTCOME_KIND.INVALID_REQUEST ? null : outcome.durationMs;
    const httpStatus = outcome.kind === CALL_OUTCOME_KIND.HTTP ? outcome.status : null;

    finished.completeAttempt(
      {
        attempt: message.attempt,
        finishedAt,
        outcome: outcome.kind,
        verdict: outcomeClass.verdict,
        httpStatus,
        durationMs,
        result,
      },
      this.schedule(ctx, message.attempt, finishedAt, healthAfter),
    );
    const saved = await this.deps.executions.save(finished);

    if (saved.kind === SAVE_RESULT_KIND.STALE) {
      // Someone else (reconciliation, stuck recovery) moved the execution on; theirs stands.
      this.deps.logger.warn('attempt result lost to a concurrent update', ctx.log);
      this.deps.metrics.increment(METRIC.DISPATCH_COMPLETION_LOST, { provider: message.provider });
    }

    await this.recordHealth(ctx, outcomeClass, timing);
    this.reportAttempt(ctx, { outcome, outcomeClass, httpStatus, durationMs, timing }, finished);
  }

  /** Applies the outcome's effect to the stored health; a conflict is logged, never fatal. */
  private async recordHealth(
    ctx: Context,
    outcomeClass: OutcomeClass,
    timing: CallTiming,
  ): Promise<void> {
    const { policy } = this.deps;
    const healthSaved = await updateProviderHealth(
      this.deps.health,
      ctx.message.provider,
      (current) => applyCallEffect(current, outcomeClass.healthEffect, timing, policy),
    );

    if (!healthSaved.ok) this.deps.logger.warn('provider health update conflicted', ctx.log);
  }

  /** Emits the attempt counter, the call duration and the completion log line. */
  private reportAttempt(
    ctx: Context,
    call: {
      readonly outcome: CallOutcome;
      readonly outcomeClass: OutcomeClass;
      readonly httpStatus: number | null;
      readonly durationMs: number | null;
      readonly timing: CallTiming;
    },
    finished: Execution,
  ): void {
    const { provider } = ctx.message;
    const { outcome, outcomeClass, httpStatus, durationMs, timing } = call;

    this.deps.metrics.increment(METRIC.DISPATCH_ATTEMPT, {
      provider,
      verdict: outcomeClass.verdict,
    });
    this.deps.metrics.timing(METRIC.DISPATCH_CALL_DURATION, timing.now - timing.callStartedAt, {
      provider,
    });
    this.deps.logger.info('attempt completed', {
      ...ctx.log,
      outcome: outcome.kind,
      verdict: outcomeClass.verdict,
      httpStatus,
      durationMs,
      status: finished.status,
    });
  }

  /** When a retryable ending would next be due, given the attempt and the provider's block. */
  private schedule(ctx: Context, attempt: number, now: number, health: ProviderHealth) {
    return retryScheduleFor(this.deps, {
      attempt,
      now,
      businessDate: ctx.message.businessDate,
      providerBlockedUntil: health.blockedUntil,
    });
  }

  /** The execution's business key and provider, as carried by the message. */
  private identity(ctx: Context) {
    const { recordId, businessDate, provider } = ctx.message;

    return { recordId, businessDate, provider };
  }

  /** Ends an open execution (expire / cancel); with none started there is nothing to persist. */
  private async end(
    ctx: Context,
    execution: Execution | null,
    outcome: EndedOutcome,
    transition: (execution: Execution) => void,
  ): Promise<Disposition> {
    if (execution === null) return this.ack(ctx, outcome);

    transition(execution);

    return this.persistThenAck(ctx, execution, outcome);
  }

  /**
   * The first message of a record arrived after the deadline. It is recorded as an `expired`
   * execution with zero attempts, so the day report does not count it as "missing" (never
   * planned or lost). Nothing is created for a stale message or a record that no longer exists.
   */
  private async expireUnstarted(ctx: Context, now: number): Promise<Disposition> {
    if (ctx.message.attempt !== 1) return this.ack(ctx, MESSAGE_OUTCOME.EXPIRED);

    const record = await this.deps.catalog.findById(ctx.message.recordId);

    if (record === null) return this.ack(ctx, MESSAGE_OUTCOME.CANCELLED);

    return this.persistExpiredUnstarted(ctx, record.provider, now);
  }

  /** Records an execution that was born expired, with zero attempts, and settles the message. */
  private async persistExpiredUnstarted(
    ctx: Context,
    provider: ProviderId,
    now: number,
  ): Promise<Disposition> {
    const expired = Execution.expireNew({ ...this.identity(ctx), provider, now });

    return this.persistThenAck(ctx, expired, MESSAGE_OUTCOME.EXPIRED);
  }

  /** The record moved to another provider: re-send the message there and drop this one. */
  private async reroute(ctx: Context, provider: ProviderId): Promise<Disposition> {
    await this.deps.queue.enqueue([queuedMessageOf({ ...ctx.message, provider })]);

    return this.ack(ctx, MESSAGE_OUTCOME.REROUTED);
  }

  /** Saves the execution, then acks; a stale save holds the message so the redelivery re-reads. */
  private async persistThenAck(
    ctx: Context,
    execution: Execution,
    outcome: MessageOutcome,
  ): Promise<Disposition> {
    const saved = await this.deps.executions.save(execution);

    if (saved.kind === SAVE_RESULT_KIND.STALE)
      return this.hold(ctx, MESSAGE_OUTCOME.STALE_VERSION, this.deps.policy.staleHoldMs);

    return this.ack(ctx, outcome);
  }

  /** Settles the message for good, counting how it ended. */
  private ack(ctx: Context, outcome: MessageOutcome): Disposition {
    this.deps.metrics.increment(METRIC.DISPATCH_MESSAGE, {
      outcome,
      provider: ctx.message.provider,
    });
    if (outcome !== MESSAGE_OUTCOME.ATTEMPTED)
      this.deps.logger.info('message settled', { ...ctx.log, outcome });

    return ACK;
  }

  /** Keeps the message invisible for `forMs` (never negative), which also blocks its group. */
  private hold(ctx: Context, outcome: MessageOutcome, forMs: number): Disposition {
    this.deps.metrics.increment(METRIC.DISPATCH_MESSAGE, {
      outcome,
      provider: ctx.message.provider,
    });
    this.deps.logger.info('message held', { ...ctx.log, outcome, forMs });

    return { kind: DISPOSITION_KIND.HOLD, forMs: Math.max(0, forMs) };
  }
}
