/** Longest endpoint accepted, in characters. */
export const MAX_ENDPOINT_LENGTH = 2048;
// Control characters, DEL and spaces never belong in an endpoint, and WHATWG URL parsing
// treats a backslash like a slash, which is how a leading backslash pair would become
// protocol-relative.
// eslint-disable-next-line no-control-regex
export const FORBIDDEN = /[\u0000- \u007f\\]/u;

/** Why an endpoint from the source table was refused; recorded as the attempt's reason. */
export const ENDPOINT_REJECTION = {
  EMPTY: 'empty endpoint',
  TOO_LONG: 'endpoint too long',
  FORBIDDEN_CHARACTERS: 'endpoint contains forbidden characters',
  PROTOCOL_RELATIVE: 'protocol-relative endpoint',
  FRAGMENT: 'fragment not allowed',
  DOT_SEGMENT: 'dot segment in the endpoint path',
  ENCODED_PATH_CHARACTER: 'encoded dot, slash or backslash in the endpoint path',
  MALFORMED: 'malformed endpoint',
  UNSUPPORTED_SCHEME: 'unsupported scheme',
  USERINFO: 'userinfo not allowed',
  OUTSIDE_ORIGIN: 'endpoint outside the allowed origin',
  OUTSIDE_BASE_PATH: 'endpoint outside the base path',
} as const;

/** A protocol-relative URL starts with this. It would inherit the scheme and pick its own host. */
export const PROTOCOL_RELATIVE_PREFIX = '//';

export const PATH_SEPARATOR = '/';
export const QUERY_MARK = '?';
export const FRAGMENT_MARK = '#';

/** An endpoint that names its own scheme, to be parsed on its own instead of under the base. */
export const ABSOLUTE_URL = /^[a-z][a-z0-9+.-]*:/i;

/** A whole path segment that is `.` or `..`, which would climb out of the base path. */
export const DOT_SEGMENT = /(?:^|\/)\.{1,2}(?:\/|$)/;

/** A percent-encoded dot, slash or backslash, which could rebuild a dot segment once decoded. */
export const ENCODED_PATH_CHARACTER = /%(?:2e|2f|5c)/i;
