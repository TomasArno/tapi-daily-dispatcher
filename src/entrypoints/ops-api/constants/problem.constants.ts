import { HTTP_STATUS } from '../../../shared/kernel/index.js';

/** Machine-readable codes of the errors the ops API answers. */
export const PROBLEM_CODE = {
  OPS_API_DISABLED: 'OPS_API_DISABLED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  MALFORMED_REQUEST: 'MALFORMED_REQUEST',
  ROUTE_NOT_FOUND: 'ROUTE_NOT_FOUND',
  EXECUTION_NOT_FOUND: 'EXECUTION_NOT_FOUND',
  PAUSE_UNTIL_NOT_IN_FUTURE: 'PAUSE_UNTIL_NOT_IN_FUTURE',
  PROVIDER_HEALTH_CONFLICT: 'PROVIDER_HEALTH_CONFLICT',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  UNSUPPORTED_REQUEST: 'UNSUPPORTED_REQUEST',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

/**
 * Every error the ops API can answer, by `code`, with its HTTP status, its title and the default
 * detail for call sites with nothing more specific to say. Clients should switch on the code, since
 * titles and details can change.
 */
export const PROBLEMS = {
  /** No OPS_API_KEY is configured; the API is closed by default. */
  [PROBLEM_CODE.OPS_API_DISABLED]: {
    status: HTTP_STATUS.SERVICE_UNAVAILABLE,
    title: 'Ops API is not configured',
    detail: 'OPS_API_KEY is not configured on this deployment',
  },
  [PROBLEM_CODE.UNAUTHORIZED]: {
    status: HTTP_STATUS.UNAUTHORIZED,
    title: 'Authentication required',
    detail: 'a valid bearer token is required',
  },
  [PROBLEM_CODE.VALIDATION_ERROR]: {
    status: HTTP_STATUS.BAD_REQUEST,
    title: 'Invalid request',
    detail: 'the request is invalid',
  },
  /**
   * The request could not be parsed (invalid JSON, empty JSON body...). The parser's own message
   * can quote the input, so it goes to the logs and never into the answer.
   */
  [PROBLEM_CODE.MALFORMED_REQUEST]: {
    status: HTTP_STATUS.BAD_REQUEST,
    title: 'Malformed request',
    detail: 'the request could not be parsed',
  },
  [PROBLEM_CODE.ROUTE_NOT_FOUND]: {
    status: HTTP_STATUS.NOT_FOUND,
    title: 'Route not found',
    detail: 'no such route',
  },
  [PROBLEM_CODE.EXECUTION_NOT_FOUND]: {
    status: HTTP_STATUS.NOT_FOUND,
    title: 'Execution not found',
    detail: 'no such execution',
  },
  [PROBLEM_CODE.PAUSE_UNTIL_NOT_IN_FUTURE]: {
    status: HTTP_STATUS.UNPROCESSABLE_CONTENT,
    title: 'Pause must end in the future',
    detail: 'the pause must end in the future',
  },
  /** The provider health changed concurrently and the retries were used up; try again. */
  [PROBLEM_CODE.PROVIDER_HEALTH_CONFLICT]: {
    status: HTTP_STATUS.CONFLICT,
    title: 'Provider health changed concurrently',
    detail: 'retry the request',
  },
  [PROBLEM_CODE.PAYLOAD_TOO_LARGE]: {
    status: HTTP_STATUS.PAYLOAD_TOO_LARGE,
    title: 'Request body too large',
    detail: 'request body is too large',
  },
  [PROBLEM_CODE.UNSUPPORTED_REQUEST]: {
    status: HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
    title: 'Unsupported request body',
    detail: 'unsupported body',
  },
  /** A bug or an unreachable dependency; the detail is deliberately generic. */
  [PROBLEM_CODE.INTERNAL_ERROR]: {
    status: HTTP_STATUS.INTERNAL_SERVER_ERROR,
    title: 'Internal error',
    detail: 'unexpected error',
  },
} as const;
