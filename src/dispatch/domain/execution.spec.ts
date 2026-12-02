import { describe, expect, it } from 'vitest';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import type { AttemptCompletion, RetrySchedule } from './types/execution.types.js';
import { Execution } from './execution.js';
import {
  AttemptOutOfOrderError,
  ExecutionAlreadyTerminalError,
  InvalidExecutionSnapshotError,
  InvalidExecutionTransitionError,
} from './execution-errors.js';

const identity = {
  recordId: toRecordId('rec-1'),
  businessDate: toBusinessDate('2026-11-30'),
  provider: toProviderId('acme'),
};
const MAX = 3;
const DEADLINE = 1_000_000;
const schedule = (nextAttemptAt: number, maxAttempts = MAX): RetrySchedule => ({
  maxAttempts,
  deadline: DEADLINE,
  nextAttemptAt,
});
const completion = (overrides: Partial<AttemptCompletion> = {}): AttemptCompletion => ({
  attempt: 1,
  finishedAt: 200,
  outcome: 'http',
  verdict: 'success',
  httpStatus: 200,
  durationMs: 100,
  result: { httpStatus: 200, body: { kind: 'inline', text: '{"ok":true}' } },
  ...overrides,
});
const retryable = (attempt: number, finishedAt = 200): AttemptCompletion =>
  completion({ attempt, finishedAt, verdict: 'retryable', httpStatus: 500, result: null });

const started = (): Execution =>
  Execution.startFirstAttempt({ ...identity, now: 100, maxAttempts: MAX });

function done(): Execution {
  const execution = started();

  execution.completeAttempt(completion(), schedule(0));

  return execution;
}

function scheduledAfter(attempts: number): Execution {
  const execution = started();

  execution.completeAttempt(retryable(1), schedule(300));

  for (let n = 2; n <= attempts; n++) {
    execution.startAttempt({
      attempt: n,
      now: 300 * n,
      maxAttempts: MAX,
      provider: identity.provider,
    });
    execution.completeAttempt(retryable(n, 300 * n + 50), schedule(300 * (n + 1)));
  }

  return execution;
}

describe('Execution: creation', () => {
  it('(none) --startAttempt(1)--> in_progress with one open attempt', () => {
    const execution = started();

    expect(execution.id).toBe('rec-1:2026-11-30');
    expect(execution.toSnapshot()).toMatchObject({
      status: 'in_progress',
      attemptsStarted: 1,
      attempts: [{ number: 1, startedAt: 100, finishedAt: null, outcome: null }],
      createdAt: 100,
      updatedAt: 100,
      version: 0,
    });
  });

  it('(none) --park(until)--> retry_scheduled with no attempt consumed', () => {
    const execution = Execution.parkNew({
      ...identity,
      until: 5_000,
      now: 100,
      deadline: DEADLINE,
    });

    expect(execution.toSnapshot()).toMatchObject({
      status: 'retry_scheduled',
      attemptsStarted: 0,
      attempts: [],
      nextAttemptAt: 5_000,
      retryEnqueuedAt: null,
    });
  });

  it.each([DEADLINE, DEADLINE + 1])(
    '(none) --park(until %i ≥ deadline)--> expired with zero attempts',
    (until) => {
      const execution = Execution.parkNew({ ...identity, until, now: 100, deadline: DEADLINE });

      expect(execution.toSnapshot()).toMatchObject({
        status: 'expired',
        attemptsStarted: 0,
        attempts: [],
        nextAttemptAt: null,
        createdAt: 100,
      });
    },
  );

  it('(none) --expireNew()--> expired with zero attempts', () => {
    const execution = Execution.expireNew({ ...identity, now: DEADLINE + 5 });

    expect(execution.isTerminal).toBe(true);
    expect(execution.toSnapshot()).toMatchObject({
      status: 'expired',
      attemptsStarted: 0,
      attempts: [],
      nextAttemptAt: null,
      result: null,
      createdAt: DEADLINE + 5,
      updatedAt: DEADLINE + 5,
      version: 0,
    });
  });
});

describe('Execution: allowed transitions', () => {
  it('in_progress --completeAttempt(success)--> succeeded and keeps the result', () => {
    const execution = started();

    execution.completeAttempt(completion(), schedule(0));
    expect(execution.toSnapshot()).toMatchObject({
      status: 'succeeded',
      result: { httpStatus: 200, body: { kind: 'inline', text: '{"ok":true}' } },
      attempts: [
        { number: 1, finishedAt: 200, outcome: 'http', verdict: 'success', httpStatus: 200 },
      ],
      updatedAt: 200,
    });
    expect(execution.isTerminal).toBe(true);
  });

  it('in_progress --completeAttempt(non_retryable)--> failed', () => {
    const execution = started();

    execution.completeAttempt(
      completion({ verdict: 'non_retryable', httpStatus: 404, result: null }),
      schedule(0),
    );
    expect(execution.status).toBe('failed');
  });

  it('in_progress --completeAttempt(retryable, room left)--> retry_scheduled', () => {
    const execution = started();

    execution.completeAttempt(retryable(1), schedule(9_000));
    expect(execution.toSnapshot()).toMatchObject({
      status: 'retry_scheduled',
      attemptsStarted: 1,
      nextAttemptAt: 9_000,
      retryEnqueuedAt: null,
      result: null,
    });
  });

  it('in_progress --completeAttempt(retryable) with no attempts left--> exhausted', () => {
    const execution = scheduledAfter(2);

    execution.startAttempt({
      attempt: 3,
      now: 2_000,
      maxAttempts: MAX,
      provider: identity.provider,
    });
    execution.completeAttempt(retryable(3, 2_100), schedule(3_000));
    expect(execution.status).toBe('exhausted');
  });

  it('in_progress --completeAttempt(retryable, past deadline)--> expired', () => {
    const execution = started();

    execution.completeAttempt(retryable(1), schedule(DEADLINE));
    expect(execution.status).toBe('expired');
  });

  it('retry_scheduled --startAttempt(attemptsStarted + 1)--> in_progress', () => {
    const execution = scheduledAfter(1);

    execution.startAttempt({ attempt: 2, now: 400, maxAttempts: MAX, provider: identity.provider });
    expect(execution.toSnapshot()).toMatchObject({
      status: 'in_progress',
      attemptsStarted: 2,
      nextAttemptAt: null,
    });
    expect(execution.lastAttempt?.startedAt).toBe(400);
  });

  it('records the provider actually called when a retry starts after a re-route', () => {
    const execution = scheduledAfter(1);
    const other = toProviderId('other');

    execution.startAttempt({ attempt: 2, now: 400, maxAttempts: MAX, provider: other });
    expect(execution.provider).toBe(other);
  });

  it('a parked new execution starts attempt 1', () => {
    const execution = Execution.parkNew({
      ...identity,
      until: 5_000,
      now: 100,
      deadline: DEADLINE,
    });

    execution.startAttempt({
      attempt: 1,
      now: 5_000,
      maxAttempts: MAX,
      provider: identity.provider,
    });
    expect(execution.toSnapshot()).toMatchObject({ status: 'in_progress', attemptsStarted: 1 });
  });

  it('retry_scheduled --park(until)--> retry_scheduled, clearing the enqueue mark', () => {
    const execution = scheduledAfter(1);

    execution.markRetryEnqueued(350);
    execution.park(7_000, 400, DEADLINE);
    expect(execution.toSnapshot()).toMatchObject({
      status: 'retry_scheduled',
      attemptsStarted: 1,
      nextAttemptAt: 7_000,
      retryEnqueuedAt: null,
    });
  });

  it('retry_scheduled --park(until ≥ deadline)--> expired', () => {
    const execution = scheduledAfter(1);

    execution.park(DEADLINE, 400, DEADLINE);
    expect(execution.toSnapshot()).toMatchObject({
      status: 'expired',
      attemptsStarted: 1,
      nextAttemptAt: null,
      updatedAt: 400,
    });
  });

  it('in_progress --recoverInterrupted()--> retryable completion marked interrupted', () => {
    const execution = started();

    execution.recoverInterrupted(900, schedule(1_500));
    expect(execution.toSnapshot()).toMatchObject({
      status: 'retry_scheduled',
      nextAttemptAt: 1_500,
      attempts: [
        {
          number: 1,
          finishedAt: 900,
          outcome: 'interrupted',
          verdict: 'retryable',
          httpStatus: null,
        },
      ],
    });
  });

  it('recoverInterrupted on the last allowed attempt exhausts the execution', () => {
    const execution = started();

    execution.recoverInterrupted(900, schedule(1_500, 1));
    expect(execution.status).toBe('exhausted');
  });

  it.each(['in_progress', 'retry_scheduled'] as const)('%s --expire()--> expired', (from) => {
    const execution = from === 'in_progress' ? started() : scheduledAfter(1);

    execution.expire(5_000);
    expect(execution.status).toBe('expired');
    expect(execution.toSnapshot().attempts.every((a) => a.finishedAt !== null)).toBe(true);
  });

  it.each(['in_progress', 'retry_scheduled'] as const)('%s --cancel()--> cancelled', (from) => {
    const execution = from === 'in_progress' ? started() : scheduledAfter(1);

    execution.cancel(5_000);
    expect(execution.status).toBe('cancelled');
    expect(execution.lastAttempt?.finishedAt).not.toBeNull();
  });

  it('retry_scheduled --markRetryEnqueued()--> records when the retry was enqueued', () => {
    const execution = scheduledAfter(1);

    execution.markRetryEnqueued(450);
    expect(execution.retryEnqueuedAt).toBe(450);
    expect(execution.status).toBe('retry_scheduled');
  });
});

describe('Execution: forbidden transitions', () => {
  const terminalFactories = {
    succeeded: () => {
      const e = started();

      e.completeAttempt(completion(), schedule(0));

      return e;
    },
    failed: () => {
      const e = started();

      e.completeAttempt(completion({ verdict: 'non_retryable', result: null }), schedule(0));

      return e;
    },
    exhausted: () => {
      const e = started();

      e.completeAttempt(retryable(1), schedule(300, 1));

      return e;
    },
    expired: () => {
      const e = started();

      e.expire(500);

      return e;
    },
    'expired without attempts': () => Execution.expireNew({ ...identity, now: 500 }),
    'parked past the deadline': () =>
      Execution.parkNew({ ...identity, until: DEADLINE, now: 500, deadline: DEADLINE }),
    cancelled: () => {
      const e = started();

      e.cancel(500);

      return e;
    },
  };
  const commands: Record<string, (e: Execution) => void> = {
    startAttempt: (e) =>
      e.startAttempt({ attempt: 2, now: 1, maxAttempts: 5, provider: identity.provider }),
    park: (e) => e.park(1, 1, DEADLINE),
    completeAttempt: (e) => e.completeAttempt(completion(), schedule(0)),
    recoverInterrupted: (e) => e.recoverInterrupted(1, schedule(0)),
    expire: (e) => e.expire(1),
    cancel: (e) => e.cancel(1),
    markRetryEnqueued: (e) => e.markRetryEnqueued(1),
  };

  for (const [status, make] of Object.entries(terminalFactories)) {
    for (const [name, command] of Object.entries(commands)) {
      it(`${status} --${name}--> ExecutionAlreadyTerminalError and no change`, () => {
        const execution = make();
        const before = execution.toSnapshot();

        expect(() => command(execution)).toThrow(ExecutionAlreadyTerminalError);
        expect(execution.toSnapshot()).toEqual(before);
      });
    }
  }

  it.each([
    ['startAttempt', commands.startAttempt],
    ['park', commands.park],
    ['markRetryEnqueued', commands.markRetryEnqueued],
  ])('in_progress --%s--> InvalidExecutionTransitionError', (_name, command) => {
    const execution = started();

    expect(() => command?.(execution)).toThrow(InvalidExecutionTransitionError);
    expect(execution.status).toBe('in_progress');
  });

  it.each([
    ['completeAttempt', (e: Execution) => e.completeAttempt(retryable(1), schedule(0))],
    ['recoverInterrupted', commands.recoverInterrupted],
  ])('retry_scheduled --%s--> InvalidExecutionTransitionError', (_name, command) => {
    const execution = scheduledAfter(1);

    expect(() => command?.(execution)).toThrow(InvalidExecutionTransitionError);
  });

  it('rejects starting an attempt that does not follow the last one (I3)', () => {
    const execution = scheduledAfter(1);

    expect(() =>
      execution.startAttempt({
        attempt: 3,
        now: 400,
        maxAttempts: MAX,
        provider: identity.provider,
      }),
    ).toThrow(AttemptOutOfOrderError);
    expect(() =>
      execution.startAttempt({
        attempt: 1,
        now: 400,
        maxAttempts: MAX,
        provider: identity.provider,
      }),
    ).toThrow(AttemptOutOfOrderError);
  });

  it('rejects starting more than maxAttempts attempts (I3)', () => {
    const execution = scheduledAfter(1);

    expect(() =>
      execution.startAttempt({ attempt: 2, now: 400, maxAttempts: 1, provider: identity.provider }),
    ).toThrow(AttemptOutOfOrderError);
  });

  it('rejects completing an attempt other than the one in progress', () => {
    const execution = started();

    expect(() => execution.completeAttempt(retryable(2), schedule(0))).toThrow(
      AttemptOutOfOrderError,
    );
  });

  it('rejects creating a first attempt when maxAttempts is zero', () => {
    expect(() => Execution.startFirstAttempt({ ...identity, now: 1, maxAttempts: 0 })).toThrow(
      AttemptOutOfOrderError,
    );
  });
});

describe('Execution: persistence', () => {
  it('round-trips through its snapshot', () => {
    const execution = scheduledAfter(2);

    execution.markRetryEnqueued(999);
    const copy = Execution.fromSnapshot(execution.toSnapshot());

    expect(copy.toSnapshot()).toEqual(execution.toSnapshot());
  });

  it('rebuilds every state the aggregate can reach', () => {
    const failedUnsent = started();
    const exhausted = started();
    const expired = scheduledAfter(1);
    const parked = Execution.parkNew({ ...identity, until: 500, now: 100, deadline: DEADLINE });

    failedUnsent.completeAttempt(
      completion({ outcome: 'invalid_request', verdict: 'non_retryable', result: null }),
      schedule(0),
    );
    exhausted.completeAttempt(retryable(1), schedule(300, 1));
    expired.markRetryEnqueued(300);
    expired.expire(400);

    for (const execution of [started(), done(), failedUnsent, exhausted, expired, parked]) {
      expect(Execution.fromSnapshot(execution.toSnapshot()).status).toBe(execution.status);
    }
  });

  it.each([
    ['succeeded without a result', () => ({ ...done().toSnapshot(), result: null })],
    ['in_progress with a retry time', () => ({ ...started().toSnapshot(), nextAttemptAt: 500 })],
    [
      'in_progress without an open attempt',
      () => ({ ...done().toSnapshot(), result: null, status: 'in_progress' as const }),
    ],
    [
      'retry_scheduled without a retry time',
      () => ({ ...scheduledAfter(1).toSnapshot(), nextAttemptAt: null }),
    ],
    [
      'retry_scheduled with a result',
      () => ({ ...scheduledAfter(1).toSnapshot(), result: done().toSnapshot().result }),
    ],
    [
      'expired with an attempt still open',
      () => ({ ...started().toSnapshot(), status: 'expired' as const }),
    ],
    ['short of the attempts it started', () => ({ ...done().toSnapshot(), attemptsStarted: 2 })],
  ])('refuses a snapshot that is %s', (_name, snapshot) => {
    expect(() => Execution.fromSnapshot(snapshot())).toThrow(InvalidExecutionSnapshotError);
  });

  it('names the execution, the status and the problem in the error', () => {
    const snapshot = { ...done().toSnapshot(), result: null };

    expect(() => Execution.fromSnapshot(snapshot)).toThrow(
      'Execution rec-1:2026-11-30 cannot be succeeded: result is missing',
    );
  });

  it('hands out snapshots that cannot alter the aggregate', () => {
    const execution = started();
    const snapshot = execution.toSnapshot();

    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.attempts)).toBe(true);
  });
});
