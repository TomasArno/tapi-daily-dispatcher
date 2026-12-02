import type { BusinessDate, ExecutionId, ProviderId, RecordId } from '../../shared/kernel/index.js';
import { executionIdOf } from '../../shared/kernel/index.js';
import {
  AttemptOutOfOrderError,
  ExecutionAlreadyTerminalError,
  InvalidExecutionSnapshotError,
  InvalidExecutionTransitionError,
} from './execution-errors.js';
import type {
  AttemptRecord,
  ExecutionResult,
  ExecutionSnapshot,
} from './types/execution-snapshot.types.js';
import { ATTEMPT_OUTCOME_KIND } from './constants/execution-snapshot.constants.js';
import { EXECUTION_STATUS } from './constants/execution-status.constants.js';
import { isTerminalStatus } from './execution-status.js';
import { VERDICT } from './constants/outcome-class.constants.js';
import { EXECUTION_COMMAND } from './constants/execution.constants.js';
import type { ExecutionStatus } from './types/execution-status.types.js';
import { snapshotProblem } from './utils/execution-snapshot.utils.js';
import type {
  AttemptCompletion,
  ExecutionCommand,
  Identity,
  RetrySchedule,
  StartAttempt,
  State,
} from './types/execution.types.js';

/** The query of one record on one business date. Its state changes only through these methods. */
export class Execution {
  private constructor(private readonly state: State) {}

  /** Creates the execution already in progress with attempt 1 open, as a worker starts it. */
  static startFirstAttempt(input: Identity & { now: number; maxAttempts: number }): Execution {
    const id = executionIdOf(input.recordId, input.businessDate);

    if (input.maxAttempts < 1) throw new AttemptOutOfOrderError(id, input.maxAttempts, 1);

    return new Execution({
      ...Execution.blank(input, input.now),
      status: EXECUTION_STATUS.IN_PROGRESS,
      attemptsStarted: 1,
      attempts: [Execution.openAttempt(1, input.now)],
    });
  }

  /**
   * Created already waiting: the provider was paused before attempt 1 could start. A pause that
   * ends at or after the deadline means attempt 1 can never start today: born expired.
   */
  static parkNew(input: Identity & { until: number; now: number; deadline: number }): Execution {
    if (input.until >= input.deadline) return Execution.expireNew(input);

    return new Execution({
      ...Execution.blank(input, input.now),
      status: EXECUTION_STATUS.RETRY_SCHEDULED,
      nextAttemptAt: input.until,
    });
  }

  /**
   * Created already expired, with zero attempts: its first message arrived after the deadline.
   * Recording it keeps "missing" in the day report meaning "never planned or lost".
   */
  static expireNew(input: Identity & { now: number }): Execution {
    return new Execution({
      ...Execution.blank(input, input.now),
      status: EXECUTION_STATUS.EXPIRED,
    });
  }

  /**
   * Rebuilds the aggregate from its persisted shape, copying attempts so the snapshot is untouched.
   *
   * @throws InvalidExecutionSnapshotError when the fields contradict the status, as in a
   * `succeeded` row without a result or an `in_progress` one with a retry time.
   */
  static fromSnapshot(snapshot: ExecutionSnapshot): Execution {
    const problem = snapshotProblem(snapshot);

    if (problem !== null) {
      throw new InvalidExecutionSnapshotError(
        executionIdOf(snapshot.recordId, snapshot.businessDate),
        snapshot.status,
        problem,
      );
    }

    return new Execution({ ...snapshot, attempts: snapshot.attempts.map((a) => ({ ...a })) });
  }

  /** The common starting state of a new execution: no attempts, version 0, waiting. */
  private static blank(identity: Identity, now: number): State {
    return {
      recordId: identity.recordId,
      businessDate: identity.businessDate,
      provider: identity.provider,
      status: EXECUTION_STATUS.RETRY_SCHEDULED,
      attemptsStarted: 0,
      attempts: [],
      nextAttemptAt: null,
      retryEnqueuedAt: null,
      result: null,
      createdAt: now,
      updatedAt: now,
      version: 0,
    };
  }

  /** An attempt that has started and has no ending yet. */
  private static openAttempt(number: number, startedAt: number): AttemptRecord {
    return {
      number,
      startedAt,
      finishedAt: null,
      outcome: null,
      verdict: null,
      httpStatus: null,
      durationMs: null,
    };
  }

  /** The ending given to an attempt cut off mid-call (worker died, expiry, cancellation). */
  private static interruptedAt(now: number) {
    return {
      finishedAt: now,
      outcome: ATTEMPT_OUTCOME_KIND.INTERRUPTED,
      verdict: VERDICT.RETRYABLE,
      httpStatus: null,
      durationMs: null,
    } as const;
  }

  /** Business identity of the execution: one per record and business date. */
  get id(): ExecutionId {
    return executionIdOf(this.state.recordId, this.state.businessDate);
  }

  /** The catalog record this execution queries for. */
  get recordId(): RecordId {
    return this.state.recordId;
  }

  /** The business day the execution belongs to. */
  get businessDate(): BusinessDate {
    return this.state.businessDate;
  }

  /** The provider the current or next attempt calls; it changes when the record is re-routed. */
  get provider(): ProviderId {
    return this.state.provider;
  }

  /** Where the execution is in its state machine. */
  get status(): ExecutionStatus {
    return this.state.status;
  }

  /** How many attempts have been started, the open one included. */
  get attemptsStarted(): number {
    return this.state.attemptsStarted;
  }

  /** When the waiting retry becomes due; null unless the execution is `retry_scheduled`. */
  get nextAttemptAt(): number | null {
    return this.state.nextAttemptAt;
  }

  /** When the retry pump last enqueued the waiting retry, or null if it has not yet. */
  get retryEnqueuedAt(): number | null {
    return this.state.retryEnqueuedAt;
  }

  /** The version the aggregate was read at, which the store checks on save (0 = new). */
  get version(): number {
    return this.state.version;
  }

  /** True once the execution reached a final state and no command may change it. */
  get isTerminal(): boolean {
    return isTerminalStatus(this.state.status);
  }

  /** The most recent attempt, open or finished; null before any attempt started. */
  get lastAttempt(): AttemptRecord | null {
    return this.state.attempts.at(-1) ?? null;
  }

  /** An immutable copy of the state, safe to hand to persistence or to callers. */
  toSnapshot(): ExecutionSnapshot {
    const attempts = Object.freeze(this.state.attempts.map((a) => Object.freeze({ ...a })));

    return Object.freeze({ ...this.state, attempts });
  }

  /**
   * Opens the next attempt of a waiting execution.
   *
   * @throws AttemptOutOfOrderError when the number is not the next one or exceeds the maximum.
   */
  startAttempt(input: StartAttempt): void {
    this.require(EXECUTION_STATUS.RETRY_SCHEDULED, EXECUTION_COMMAND.START_ATTEMPT);
    const expected = this.state.attemptsStarted + 1;

    if (input.attempt !== expected || input.attempt > input.maxAttempts) {
      throw new AttemptOutOfOrderError(this.id, expected, input.attempt);
    }

    this.state.attempts.push(Execution.openAttempt(input.attempt, input.now));
    this.state.attemptsStarted = input.attempt;
    this.state.provider = input.provider;
    this.state.status = EXECUTION_STATUS.IN_PROGRESS;
    this.state.nextAttemptAt = null;
    this.state.retryEnqueuedAt = null;
    this.state.updatedAt = input.now;
  }

  /**
   * Waits without consuming an attempt (provider paused for too long). Waiting until or past the
   * deadline would only end in expiry, so it expires now, like a retry that misses the day.
   */
  park(until: number, now: number, deadline: number): void {
    this.require(EXECUTION_STATUS.RETRY_SCHEDULED, EXECUTION_COMMAND.PARK);

    if (until >= deadline) {
      this.end(EXECUTION_STATUS.EXPIRED, now);

      return;
    }

    this.state.nextAttemptAt = until;
    this.state.retryEnqueuedAt = null;
    this.state.updatedAt = now;
  }

  /**
   * Closes the open attempt with its classified outcome and moves the execution on: success and
   * non-retryable end it, a retryable one follows `schedule`.
   *
   * @throws AttemptOutOfOrderError when the completion is not for the attempt in progress.
   */
  completeAttempt(completion: AttemptCompletion, schedule: RetrySchedule): void {
    this.require(EXECUTION_STATUS.IN_PROGRESS, EXECUTION_COMMAND.COMPLETE_ATTEMPT);

    if (completion.attempt !== this.state.attemptsStarted) {
      throw new AttemptOutOfOrderError(this.id, this.state.attemptsStarted, completion.attempt);
    }

    this.finishOpenAttempt({
      finishedAt: completion.finishedAt,
      outcome: completion.outcome,
      verdict: completion.verdict,
      httpStatus: completion.httpStatus,
      durationMs: completion.durationMs,
    });

    switch (completion.verdict) {
      case VERDICT.SUCCESS:
        this.endWithResult(EXECUTION_STATUS.SUCCEEDED, completion.finishedAt, completion.result);

        return;
      case VERDICT.NON_RETRYABLE:
        this.endWithResult(EXECUTION_STATUS.FAILED, completion.finishedAt, completion.result);

        return;
      case VERDICT.RETRYABLE:
        this.scheduleRetry(schedule, completion.finishedAt);

        return;
    }
  }

  /** The worker died mid-attempt: count it as a retryable `interrupted` attempt. */
  recoverInterrupted(now: number, schedule: RetrySchedule): void {
    this.require(EXECUTION_STATUS.IN_PROGRESS, EXECUTION_COMMAND.RECOVER_INTERRUPTED);
    this.finishOpenAttempt(Execution.interruptedAt(now));
    this.scheduleRetry(schedule, now);
  }

  /** Ends an open execution as `expired` (the business day is over), closing any open attempt. */
  expire(now: number): void {
    this.requireOpen(EXECUTION_COMMAND.EXPIRE);
    this.closeAnyOpenAttempt(now);
    this.end(EXECUTION_STATUS.EXPIRED, now);
  }

  /** Ends an open execution as `cancelled` (its record is gone), closing any open attempt. */
  cancel(now: number): void {
    this.requireOpen(EXECUTION_COMMAND.CANCEL);
    this.closeAnyOpenAttempt(now);
    this.end(EXECUTION_STATUS.CANCELLED, now);
  }

  /** Records that the retry pump put the waiting retry on the queue at `now`. */
  markRetryEnqueued(now: number): void {
    this.require(EXECUTION_STATUS.RETRY_SCHEDULED, EXECUTION_COMMAND.MARK_RETRY_ENQUEUED);
    this.state.retryEnqueuedAt = now;
    this.state.updatedAt = now;
  }

  /** Decides what a retryable ending becomes: exhausted, expired or a scheduled retry. */
  private scheduleRetry(schedule: RetrySchedule, now: number): void {
    if (this.state.attemptsStarted >= schedule.maxAttempts) {
      this.end(EXECUTION_STATUS.EXHAUSTED, now);

      return;
    }

    if (schedule.nextAttemptAt >= schedule.deadline) {
      this.end(EXECUTION_STATUS.EXPIRED, now);

      return;
    }

    this.state.status = EXECUTION_STATUS.RETRY_SCHEDULED;
    this.state.nextAttemptAt = schedule.nextAttemptAt;
    this.state.retryEnqueuedAt = null;
    this.state.updatedAt = now;
  }

  /** Moves to a final status and clears the pending retry time. */
  private end(status: ExecutionStatus, now: number): void {
    this.state.status = status;
    this.state.nextAttemptAt = null;
    this.state.updatedAt = now;
  }

  /** Ends the execution and keeps the answer the API gave. */
  private endWithResult(
    status: ExecutionStatus,
    now: number,
    result: ExecutionResult | null,
  ): void {
    this.end(status, now);
    this.state.result = result;
  }

  /** Writes the ending onto the last attempt; a no-op when there is no attempt at all. */
  private finishOpenAttempt(
    ending: Pick<AttemptRecord, 'finishedAt' | 'outcome' | 'verdict' | 'httpStatus' | 'durationMs'>,
  ): void {
    const index = this.state.attempts.length - 1;
    const open = this.state.attempts[index];

    if (open === undefined) return;

    this.state.attempts[index] = { ...open, ...ending };
  }

  /** Marks the last attempt interrupted if it never finished, so none stays open once ended. */
  private closeAnyOpenAttempt(now: number): void {
    if (this.lastAttempt?.finishedAt === null) this.finishOpenAttempt(Execution.interruptedAt(now));
  }

  /** Guards commands that need the execution not to have ended yet. */
  private requireOpen(command: ExecutionCommand): void {
    if (this.isTerminal) {
      throw new ExecutionAlreadyTerminalError(this.id, this.state.status, command);
    }
  }

  /** Guards commands that are valid only from one specific state. */
  private require(status: ExecutionStatus, command: ExecutionCommand): void {
    this.requireOpen(command);

    if (this.state.status !== status) {
      throw new InvalidExecutionTransitionError(this.id, this.state.status, command);
    }
  }
}
