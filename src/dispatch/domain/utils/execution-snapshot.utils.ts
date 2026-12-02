import { SNAPSHOT_PROBLEM } from '../constants/execution-snapshot.constants.js';
import { EXECUTION_STATUS } from '../constants/execution-status.constants.js';
import type { AttemptRecord, ExecutionSnapshot } from '../types/execution-snapshot.types.js';

/** True while the attempt has started and has no ending yet. */
function isOpen(attempt: AttemptRecord): boolean {
  return attempt.finishedAt === null;
}

/** What is wrong with the attempt history whatever the status is, or null. */
function attemptsProblem(snapshot: ExecutionSnapshot): string | null {
  const { attempts } = snapshot;

  if (snapshot.attemptsStarted !== attempts.length) return SNAPSHOT_PROBLEM.ATTEMPT_COUNT_MISMATCH;

  if (attempts.some((attempt, index) => attempt.number !== index + 1)) {
    return SNAPSHOT_PROBLEM.ATTEMPTS_NOT_CONSECUTIVE;
  }

  return attempts.slice(0, -1).some(isOpen) ? SNAPSHOT_PROBLEM.EARLIER_ATTEMPT_OPEN : null;
}

/** The rules a status sets on the nullable fields and on the last attempt, each with its problem. */
function statusRules(
  snapshot: ExecutionSnapshot,
): readonly (readonly [violated: boolean, problem: string])[] {
  const last = snapshot.attempts.at(-1);
  const hasOpenAttempt = last !== undefined && isOpen(last);

  switch (snapshot.status) {
    case EXECUTION_STATUS.IN_PROGRESS:
      return [
        [!hasOpenAttempt, SNAPSHOT_PROBLEM.NO_OPEN_ATTEMPT],
        [snapshot.nextAttemptAt !== null, SNAPSHOT_PROBLEM.UNEXPECTED_NEXT_ATTEMPT],
        [snapshot.retryEnqueuedAt !== null, SNAPSHOT_PROBLEM.UNEXPECTED_RETRY_ENQUEUED],
        [snapshot.result !== null, SNAPSHOT_PROBLEM.UNEXPECTED_RESULT],
      ];
    case EXECUTION_STATUS.RETRY_SCHEDULED:
      return [
        [hasOpenAttempt, SNAPSHOT_PROBLEM.OPEN_ATTEMPT],
        [snapshot.nextAttemptAt === null, SNAPSHOT_PROBLEM.MISSING_NEXT_ATTEMPT],
        [snapshot.result !== null, SNAPSHOT_PROBLEM.UNEXPECTED_RESULT],
      ];
    case EXECUTION_STATUS.SUCCEEDED:
      return [
        [hasOpenAttempt, SNAPSHOT_PROBLEM.OPEN_ATTEMPT],
        [snapshot.nextAttemptAt !== null, SNAPSHOT_PROBLEM.UNEXPECTED_NEXT_ATTEMPT],
        [snapshot.result === null, SNAPSHOT_PROBLEM.MISSING_RESULT],
      ];
    case EXECUTION_STATUS.FAILED:
      // A request that was never sent fails the record without an HTTP answer to keep.
      return [
        [hasOpenAttempt, SNAPSHOT_PROBLEM.OPEN_ATTEMPT],
        [snapshot.nextAttemptAt !== null, SNAPSHOT_PROBLEM.UNEXPECTED_NEXT_ATTEMPT],
      ];
    case EXECUTION_STATUS.EXHAUSTED:
    case EXECUTION_STATUS.EXPIRED:
    case EXECUTION_STATUS.CANCELLED:
      return [
        [hasOpenAttempt, SNAPSHOT_PROBLEM.OPEN_ATTEMPT],
        [snapshot.nextAttemptAt !== null, SNAPSHOT_PROBLEM.UNEXPECTED_NEXT_ATTEMPT],
        [snapshot.result !== null, SNAPSHOT_PROBLEM.UNEXPECTED_RESULT],
      ];
  }
}

/**
 * The first way a stored execution contradicts its own status, or null when it is consistent.
 * A row edited by hand or written by a buggy version must not come back as a valid aggregate.
 */
export function snapshotProblem(snapshot: ExecutionSnapshot): string | null {
  const broken = statusRules(snapshot).find(([violated]) => violated);

  return attemptsProblem(snapshot) ?? broken?.[1] ?? null;
}
