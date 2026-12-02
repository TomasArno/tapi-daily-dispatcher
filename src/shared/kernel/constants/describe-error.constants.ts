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
 * A name that marks its value as a secret wherever it shows up, with whatever follows the keyword:
 * `client_secret`, `aws_secret_access_key`, `X-Amz-Signature`, `apiKey`, `password`.
 */
const SECRET_NAME = String.raw`(?:token|secret|password|passwd|signature|credential|api[_-]?key|access[_-]?key)[\w-]*`;

/**
 * Secret shapes scrubbed from messages by value, each with what replaces it. In order:
 * - the password inside a URL, up to the last `@` before the path (`postgres://u:pa@ss@host`,
 *   `redis://:secret@host`); both classes stop at `/`, so the scan stays linear;
 * - a token that is the whole userinfo of a URL (`https://TOKEN@host`);
 * - the credentials of a `Bearer` or `Basic` authorization;
 * - a quoted value under a secret name, as JSON or an inspected object prints it
 *   (`{"password":"x"}`, `secret: 'x'`);
 * - a bare value assigned to a secret name, in a query string or a connection string
 *   (`?token=`, `client_secret=`, `X-Amz-Signature=`);
 * - the value of an `x-` header with a secret name (`x-api-key: x`) and a whole cookie line.
 *
 * A secret name followed by a colon and a bare word is left alone outside headers, or messages
 * such as "invalid token: unexpected end" would lose their cause.
 */
export const SECRET_PATTERNS = [
  { pattern: /(\/\/[^/\s:@]*:)[^/\s]*@/g, replacement: '$1[redacted]@' },
  { pattern: /(\/\/)[^/\s:@]+@/g, replacement: '$1[redacted]@' },
  { pattern: /((?:bearer|basic)\s+)[\w.~+/=-]+/gi, replacement: '$1[redacted]' },
  {
    pattern: new RegExp(String.raw`(${SECRET_NAME}["']?\s*[:=]\s*["'])[^"']*`, 'gi'),
    replacement: '$1[redacted]',
  },
  {
    pattern: new RegExp(String.raw`(${SECRET_NAME}=)(?!["'])[^&\s#]+`, 'gi'),
    replacement: '$1[redacted]',
  },
  {
    pattern: new RegExp(String.raw`(\bx-[\w-]*${SECRET_NAME}\s*:\s*)\S+`, 'gi'),
    replacement: '$1[redacted]',
  },
  { pattern: /((?:set-)?cookie\s*:\s*)[^\r\n]+/gi, replacement: '$1[redacted]' },
] as const;

/** A stack line that is a frame (`at fn (file:line)`), as opposed to message text. */
export const STACK_FRAME = /^at\s/;

/** Name reported for a thrown value that is not an `Error` (a string, an object...). */
export const NON_ERROR_NAME = 'NonError';
