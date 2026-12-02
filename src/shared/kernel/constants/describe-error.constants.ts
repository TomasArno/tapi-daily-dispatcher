/**
 * Bounds of an error once it is turned into log fields (R57). A third-party message (a driver, the
 * SDK, `JSON.parse`) can quote the input it choked on, so it is cut short and scrubbed.
 */
export const ERROR_LOG_LIMIT = {
  /** Characters of the message kept; enough to read the cause, too few to carry a payload. */
  MESSAGE_CHARS: 300,
  /**
   * Characters scrubbed. The message is cut to this before the patterns run, so a huge message
   * cannot make scrubbing slow, and a secret that straddles the final cut is still caught.
   */
  SCRUB_WINDOW_CHARS: 1_200,
  /** Stack frames kept, without the first line (which repeats the message). */
  STACK_FRAMES: 8,
} as const;

export const TRUNCATION_MARK = '…';

/**
 * Secret shapes scrubbed from messages by value, each with what replaces it:
 * - the password inside a URL, up to the last `@` before the path (`postgres://u:pa@ss@host`,
 *   `redis://:secret@host`); both classes stop at `/`, so the scan stays linear;
 * - the credentials of a `Bearer` or `Basic` authorization;
 * - secret-looking query parameters (`?token=`, `&password=`...).
 */
export const SECRET_PATTERNS = [
  { pattern: /(\/\/[^/\s:@]*:)[^/\s]*@/g, replacement: '$1[redacted]@' },
  { pattern: /((?:bearer|basic)\s+)[\w.~+/=-]+/gi, replacement: '$1[redacted]' },
  {
    pattern: /([?&](?:access_token|api_?key|password|passwd|secret|token)=)[^&\s#]+/gi,
    replacement: '$1[redacted]',
  },
] as const;

/** A stack line that is a frame (`at fn (file:line)`), as opposed to message text. */
export const STACK_FRAME = /^at\s/;

/** Name reported for a thrown value that is not an `Error` (a string, an object...). */
export const NON_ERROR_NAME = 'NonError';
