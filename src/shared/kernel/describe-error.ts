import {
  ERROR_LOG_LIMIT,
  NON_ERROR_NAME,
  SECRET_PATTERNS,
  STACK_FRAME,
  TRUNCATION_MARK,
} from './constants/describe-error.constants.js';
import { UNKNOWN_ERROR_MESSAGE } from './constants/error-catalog.constants.js';
import type { ErrorLogFields } from './types/describe-error.types.js';

/**
 * Turns any thrown value into log fields (R57). Every log of a caught error goes through here, so
 * no message reaches the logs uncut or with a credential in it, and the fields have the same names
 * everywhere. Nothing of this is ever sent back to a caller.
 */
export function describeError(error: unknown): ErrorLogFields {
  if (!(error instanceof Error)) {
    return { errorName: NON_ERROR_NAME, errorCode: null, error: UNKNOWN_ERROR_MESSAGE };
  }

  const cause = error.cause instanceof Error ? boundedMessage(error.cause.message) : undefined;
  const stack = error.stack === undefined ? undefined : stackFrames(error.stack);

  return {
    errorName: error.name,
    errorCode: codeOf(error),
    error: boundedMessage(error.message),
    ...(cause === undefined ? {} : { cause }),
    ...(stack === undefined ? {} : { stack }),
  };
}

/** The message cut to a window, scrubbed of secrets, then cut to the limit. */
export function boundedMessage(message: string): string {
  const scrubbed = SECRET_PATTERNS.reduce(
    (text, { pattern, replacement }) => text.replace(pattern, replacement),
    message.slice(0, ERROR_LOG_LIMIT.SCRUB_WINDOW_CHARS),
  );

  return scrubbed.length <= ERROR_LOG_LIMIT.MESSAGE_CHARS
    ? scrubbed
    : `${scrubbed.slice(0, ERROR_LOG_LIMIT.MESSAGE_CHARS)}${TRUNCATION_MARK}`;
}

/** A string `code` attached to the error: the catalog code of an `AppError` or a library code. */
function codeOf(error: Error): string | null {
  return 'code' in error && typeof error.code === 'string' ? error.code : null;
}

/**
 * The first frames of a stack. Only `at ...` lines are kept: the message, logged apart, opens the
 * stack and can span several lines (a Zod error is multi-line JSON), so anything else is dropped.
 */
function stackFrames(stack: string): string | undefined {
  const frames = stack
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => STACK_FRAME.test(line))
    .slice(0, ERROR_LOG_LIMIT.STACK_FRAMES);

  return frames.length === 0 ? undefined : frames.join('\n');
}
