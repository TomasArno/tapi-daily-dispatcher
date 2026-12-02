import type { ErrorCode, ErrorDefinition } from '../types/app-error.types.js';
import { ERROR_CATEGORY, ERROR_CODE } from './error-code.constants.js';

/**
 * Every thrown error of the service, by code, with its category and message wording. Messages are
 * for people reading logs; programs read `code` and `category`. They never carry record bodies or
 * API responses (R32).
 */
export const ERROR_CATALOG = {
  [ERROR_CODE.EXECUTION_ALREADY_TERMINAL]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { executionId: string; status: string; command: string }) =>
      `Execution ${d.executionId} is already ${d.status}; ${d.command} rejected`,
  },
  [ERROR_CODE.INVALID_EXECUTION_TRANSITION]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { executionId: string; status: string; command: string }) =>
      `Execution ${d.executionId}: ${d.command} is not allowed from ${d.status}`,
  },
  [ERROR_CODE.ATTEMPT_OUT_OF_ORDER]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { executionId: string; expected: number; received: number }) =>
      `Execution ${d.executionId}: expected attempt ${d.expected}, received ${d.received}`,
  },
  [ERROR_CODE.INVALID_EXECUTION_SNAPSHOT]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { executionId: string; status: string; problem: string }) =>
      `Execution ${d.executionId} cannot be ${d.status}: ${d.problem}`,
  },
  [ERROR_CODE.UNEXPECTED_VALUE]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { value: string }) => `Unexpected value: ${d.value}`,
  },
  [ERROR_CODE.CLOCK_MOVED_BACKWARDS]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { ms: number }) => `Cannot move time backwards: ${d.ms}`,
  },

  [ERROR_CODE.INVALID_VALUE]: {
    category: ERROR_CATEGORY.VALIDATION,
    message: (d: { type: string; raw: string; reason: string }) =>
      `Invalid ${d.type} "${d.raw}": ${d.reason}`,
  },
  [ERROR_CODE.INVALID_RECONCILE_DATE]: {
    category: ERROR_CATEGORY.VALIDATION,
    message: (d: { reason: string }) => `invalid reconcile date: ${d.reason}`,
  },

  [ERROR_CODE.INVALID_UTC_OFFSET]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { offsetMinutes: number }) =>
      `offsetMinutes must be an integer in (-1440, 1440): ${d.offsetMinutes}`,
  },
  [ERROR_CODE.INVALID_BASE_URL_PROTOCOL]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { setting: string }) => `${d.setting} must be http or https`,
  },
  [ERROR_CODE.INVALID_DISPATCH_POLICY]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { problems: readonly string[] }) =>
      `invalid dispatch policy: ${d.problems.join('; ')}`,
  },
  [ERROR_CODE.INVALID_FIFO_QUEUE_NAME]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { queueName: string }) => `queueName must end in .fifo, got "${d.queueName}"`,
  },
  [ERROR_CODE.INVALID_CHUNK_SIZE]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { size: number }) => `chunk size must be a positive integer, got ${d.size}`,
  },
  [ERROR_CODE.INVALID_SQL_IDENTIFIER]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: (d: { name: string }) => `Invalid SQL identifier: ${d.name}`,
  },
  [ERROR_CODE.INVALID_SEED_PLAN]: {
    category: ERROR_CATEGORY.CONFIGURATION,
    message: () => 'providers and weights must be non-empty and the same length',
  },
  [ERROR_CODE.INVALID_SKEW]: {
    category: ERROR_CATEGORY.USAGE,
    message: (d: { raw: string }) =>
      `--skew must be "uniform" or "zipf:<s>" with s > 0, got "${d.raw}"`,
  },

  [ERROR_CODE.CLI_USAGE]: {
    category: ERROR_CATEGORY.USAGE,
    message: (d: { detail: string }) => d.detail,
  },
  [ERROR_CODE.CLI_POSITIVE_INTEGER_EXPECTED]: {
    category: ERROR_CATEGORY.USAGE,
    message: (d: { option: string }) => `--${d.option} must be a positive integer`,
  },
  [ERROR_CODE.CLI_INVALID_DATE]: {
    category: ERROR_CATEGORY.USAGE,
    message: (d: { raw: string; reason: string }) => `invalid date "${d.raw}": ${d.reason}`,
  },
  [ERROR_CODE.CLI_DATABASE_NOT_LOCAL]: {
    category: ERROR_CATEGORY.USAGE,
    message: (d: { option: string; host: string }) =>
      `refusing ${d.option}: the database host "${d.host}" is not local ` +
      '(localhost, 127.0.0.1 or a compose service).',
  },

  [ERROR_CODE.UNEXPECTED_COLUMN_TYPE]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { expected: string; actual: string }) =>
      `Expected a ${d.expected} column, got ${d.actual}`,
  },
  [ERROR_CODE.MIGRATION_HISTORY_MISMATCH]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { detail: string }) => d.detail,
  },
  [ERROR_CODE.QUEUE_URL_MISSING]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { queue: string }) => `${d.queue} has no URL`,
  },
  [ERROR_CODE.QUEUE_ARN_MISSING]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { queue: string }) => `${d.queue} has no ARN`,
  },
  [ERROR_CODE.SQS_BATCH_FAILED]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { failures: readonly { readonly code: string; readonly count: number }[] }) =>
      `SendMessageBatch failed for ${d.failures.reduce((n, f) => n + f.count, 0)} message(s): ` +
      d.failures.map((f) => `${f.code} x${f.count}`).join(', '),
  },
  [ERROR_CODE.UNEXPECTED_HTTP_STATUS]: {
    category: ERROR_CATEGORY.INFRASTRUCTURE,
    message: (d: { target: string; status: number }) => `${d.target} answered ${d.status}`,
  },
  [ERROR_CODE.SIMULATION_FAILED]: {
    category: ERROR_CATEGORY.INVARIANT,
    message: (d: { detail: string }) => `simulator: ${d.detail}`,
  },
} as const satisfies { readonly [C in ErrorCode]: ErrorDefinition<never> };

/** What a failure is called when the thrown value is not even an `Error`. The value itself is never echoed. */
export const UNKNOWN_ERROR_MESSAGE = 'unknown error';
