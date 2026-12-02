import type { ErrorCode, ExecutionId } from '../../shared/kernel/index.js';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import type { ExecutionStatus } from './types/execution-status.types.js';
import type { ExecutionCommand } from './types/execution.types.js';

/**
 * Raised when a command reaches the aggregate in a state that forbids it. Use cases check the
 * state first, so one of these escaping is a bug rather than an expected outcome.
 */
export abstract class ExecutionDomainError<C extends ErrorCode = ErrorCode> extends AppError<C> {}

/** A command reached an execution that already ended; terminal states are never reopened. */
export class ExecutionAlreadyTerminalError extends ExecutionDomainError<
  typeof ERROR_CODE.EXECUTION_ALREADY_TERMINAL
> {
  override readonly name = 'ExecutionAlreadyTerminalError';

  constructor(
    readonly executionId: ExecutionId,
    readonly status: ExecutionStatus,
    readonly command: ExecutionCommand,
  ) {
    super(ERROR_CODE.EXECUTION_ALREADY_TERMINAL, { executionId, status, command });
  }
}

/** A command is valid for the aggregate in general, but not from the state it is in now. */
export class InvalidExecutionTransitionError extends ExecutionDomainError<
  typeof ERROR_CODE.INVALID_EXECUTION_TRANSITION
> {
  override readonly name = 'InvalidExecutionTransitionError';

  constructor(
    readonly executionId: ExecutionId,
    readonly status: ExecutionStatus,
    readonly command: ExecutionCommand,
  ) {
    super(ERROR_CODE.INVALID_EXECUTION_TRANSITION, { executionId, status, command });
  }
}

/** An attempt number skipped or repeated one, or exceeded the allowed attempts. */
export class AttemptOutOfOrderError extends ExecutionDomainError<
  typeof ERROR_CODE.ATTEMPT_OUT_OF_ORDER
> {
  override readonly name = 'AttemptOutOfOrderError';

  constructor(
    readonly executionId: ExecutionId,
    readonly expected: number,
    readonly received: number,
  ) {
    super(ERROR_CODE.ATTEMPT_OUT_OF_ORDER, { executionId, expected, received });
  }
}

/** A stored execution contradicts its own status, so it cannot be rebuilt as an aggregate. */
export class InvalidExecutionSnapshotError extends ExecutionDomainError<
  typeof ERROR_CODE.INVALID_EXECUTION_SNAPSHOT
> {
  override readonly name = 'InvalidExecutionSnapshotError';

  constructor(
    readonly executionId: ExecutionId,
    readonly status: ExecutionStatus,
    readonly problem: string,
  ) {
    super(ERROR_CODE.INVALID_EXECUTION_SNAPSHOT, { executionId, status, problem });
  }
}
