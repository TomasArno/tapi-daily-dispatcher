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
  MALFORMED: 'malformed endpoint',
  UNSUPPORTED_SCHEME: 'unsupported scheme',
  USERINFO: 'userinfo not allowed',
  OUTSIDE_ORIGIN: 'endpoint outside the allowed origin',
} as const;

/** A protocol-relative URL starts with this. It would inherit the scheme and pick its own host. */
export const PROTOCOL_RELATIVE_PREFIX = '//';
