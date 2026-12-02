/** Safety net for R33. If a caller logs one of these keys by mistake, it is still redacted. */
export const REDACTED_KEYS = [
  'body',
  'response',
  'responseBody',
  'payload',
  'authorization',
  'token',
  'password',
  'secret',
  'apiKey',
] as const;

/** The redacted keys at the top level and one level down. */
export const REDACT_PATHS = REDACTED_KEYS.flatMap((key) => [key, `*.${key}`]);

/** Severity levels Pino accepts, in ascending order, plus `silent`. */
export const PINO_LOG_LEVEL = {
  TRACE: 'trace',
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
  FATAL: 'fatal',
  SILENT: 'silent',
} as const;

export const REDACTED_VALUE = '[redacted]';
