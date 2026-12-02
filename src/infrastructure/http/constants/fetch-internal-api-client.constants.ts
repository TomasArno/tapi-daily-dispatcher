/** Hard cap on bytes read from one response when the options do not set one: 8 MiB. */
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** Visible ASCII only, which travels in an HTTP header value unchanged. */
export const VISIBLE_ASCII = /^[ -~]*$/;

/** The setting that names the API's origin, quoted when it is not a usable URL. */
export const BASE_URL_SETTING = 'INTERNAL_API_BASE_URL';

/** Why a call produced no usable outcome; recorded on the attempt without the body. */
export const CALL_FAILURE_REASON = {
  /** A 2xx answer over the size cap; storing it cut off would be silent data loss. */
  RESPONSE_TOO_LARGE: 'response_too_large',
  /** The headers could not be built from the record's values; nothing was sent. */
  INVALID_HEADERS: 'invalid request headers',
  UNKNOWN: 'unknown',
} as const;
