import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import type { Verdict } from './types/classify-outcome.types.js';
import { Execution } from './execution.js';
import { ExecutionDomainError } from './execution-errors.js';
import { isTerminalStatus } from './execution-status.js';

const provider = toProviderId('acme');
const identity = {
  recordId: toRecordId('rec-1'),
  businessDate: toBusinessDate('2026-11-30'),
  provider,
};
const DEADLINE = 10_000;

type Command =
  | { kind: 'start'; attempt: number }
  | { kind: 'park'; until: number }
  | { kind: 'complete'; attempt: number; verdict: Verdict; next: number }
  | { kind: 'recover'; next: number }
  | { kind: 'expire' }
  | { kind: 'cancel' }
  | { kind: 'markEnqueued' };

const attemptArb = fc.integer({ min: 0, max: 7 });
const timeArb = fc.integer({ min: 0, max: DEADLINE + 1_000 });
const commandArb: fc.Arbitrary<Command> = fc.oneof(
  { weight: 4, arbitrary: attemptArb.map((attempt) => ({ kind: 'start' as const, attempt })) },
  { weight: 1, arbitrary: timeArb.map((until) => ({ kind: 'park' as const, until })) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('complete' as const),
      attempt: attemptArb,
      verdict: fc.constantFrom<Verdict>('success', 'non_retryable', 'retryable', 'retryable'),
      next: timeArb,
    }),
  },
  { weight: 1, arbitrary: timeArb.map((next) => ({ kind: 'recover' as const, next })) },
  { weight: 1, arbitrary: fc.constant({ kind: 'expire' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'cancel' as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'markEnqueued' as const }) },
);

function apply(execution: Execution, command: Command, now: number, maxAttempts: number): void {
  const schedule = (next: number) => ({ maxAttempts, deadline: DEADLINE, nextAttemptAt: next });

  switch (command.kind) {
    case 'start':
      execution.startAttempt({ attempt: command.attempt, now, maxAttempts, provider });

      return;
    case 'park':
      execution.park(command.until, now, DEADLINE);

      return;
    case 'complete':
      execution.completeAttempt(
        {
          attempt: command.attempt,
          finishedAt: now,
          outcome: 'http',
          verdict: command.verdict,
          httpStatus: 500,
          durationMs: 1,
          result: null,
        },
        schedule(command.next),
      );

      return;
    case 'recover':
      execution.recoverInterrupted(now, schedule(command.next));

      return;
    case 'expire':
      execution.expire(now);

      return;
    case 'cancel':
      execution.cancel(now);

      return;
    case 'markEnqueued':
      execution.markRetryEnqueued(now);

      return;
  }
}

function born(birth: 'started' | 'parked' | 'expired', until: number, maxAttempts: number) {
  switch (birth) {
    case 'started':
      return Execution.startFirstAttempt({ ...identity, now: 0, maxAttempts });
    case 'parked':
      return Execution.parkNew({ ...identity, until, now: 0, deadline: DEADLINE });
    case 'expired':
      return Execution.expireNew({ ...identity, now: 0 });
  }
}

describe('Execution state machine properties', () => {
  it('keeps terminal states closed, attempts within maxAttempts and numbered consecutively', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.constantFrom('started', 'parked', 'expired'),
        timeArb,
        fc.array(commandArb, { maxLength: 40 }),
        (maxAttempts, birth, parkedUntil, commands) => {
          const execution = born(birth, parkedUntil, maxAttempts);
          let terminalSnapshot = isTerminalStatus(execution.status) ? execution.toSnapshot() : null;

          commands.forEach((command, index) => {
            const before = execution.toSnapshot();

            try {
              apply(execution, command, index + 1, maxAttempts);
            } catch (error) {
              expect(error).toBeInstanceOf(ExecutionDomainError);
              // A rejected command leaves the aggregate untouched.
              expect(execution.toSnapshot()).toEqual(before);
            }

            const snapshot = execution.toSnapshot();

            if (terminalSnapshot !== null) expect(snapshot).toEqual(terminalSnapshot);
            if (isTerminalStatus(snapshot.status)) terminalSnapshot ??= snapshot;

            expect(snapshot.attemptsStarted).toBeLessThanOrEqual(maxAttempts);
            expect(snapshot.attempts.map((a) => a.number)).toEqual(
              Array.from({ length: snapshot.attemptsStarted }, (_, i) => i + 1),
            );

            // Nothing waits for a moment the day will not reach (I5: it would never finish).
            if (snapshot.status === 'retry_scheduled') {
              expect(snapshot.nextAttemptAt ?? 0).toBeLessThan(DEADLINE);
            }

            const open = snapshot.attempts.filter((a) => a.finishedAt === null);

            if (snapshot.status === 'in_progress') {
              expect(open.map((a) => a.number)).toEqual([snapshot.attemptsStarted]);
            } else {
              expect(open).toEqual([]);
            }
          });
        },
      ),
      { numRuns: 500 },
    );
  });

  it('only starts attempt N after attempts 1..N−1 finished (I3)', () => {
    fc.assert(
      fc.property(fc.array(commandArb, { maxLength: 40 }), (commands) => {
        const execution = Execution.startFirstAttempt({ ...identity, now: 0, maxAttempts: 5 });

        commands.forEach((command, index) => {
          const before = execution.toSnapshot();

          try {
            apply(execution, command, index + 1, 5);
          } catch {
            return;
          }

          const after = execution.toSnapshot();

          if (after.attemptsStarted > before.attemptsStarted) {
            expect(before.attempts.every((a) => a.finishedAt !== null)).toBe(true);
          }
        });
      }),
      { numRuns: 300 },
    );
  });
});
