import type { Result } from '../../shared/kernel/index.js';
import { err, ok } from '../../shared/kernel/index.js';
import { isHttpUrl } from './utils/http-headers.utils.js';
import {
  ABSOLUTE_URL,
  DOT_SEGMENT,
  ENCODED_PATH_CHARACTER,
  ENDPOINT_REJECTION,
  FORBIDDEN,
  FRAGMENT_MARK,
  MAX_ENDPOINT_LENGTH,
  PATH_SEPARATOR,
  PROTOCOL_RELATIVE_PREFIX,
  QUERY_MARK,
} from './constants/resolve-endpoint.constants.js';

/** Parses a URL, or null when the text is not one. */
function parse(url: string, base?: URL): URL | null {
  try {
    return new URL(url, base);
  } catch {
    return null;
  }
}

/** The base URL as a directory: no query, no fragment and a path that ends in a slash. */
function directoryOf(baseUrl: URL): URL {
  const directory = new URL(baseUrl);

  directory.search = '';
  directory.hash = '';

  if (!directory.pathname.endsWith(PATH_SEPARATOR)) directory.pathname += PATH_SEPARATOR;

  return directory;
}

/**
 * Why the endpoint is refused before any parsing, or null. Dot segments and encoded separators
 * are refused as written: a server or a proxy may decode `%2e%2e` or `%2f` after we checked.
 */
function textProblem(endpoint: string): string | null {
  if (endpoint.length === 0) return ENDPOINT_REJECTION.EMPTY;
  if (endpoint.length > MAX_ENDPOINT_LENGTH) return ENDPOINT_REJECTION.TOO_LONG;
  if (FORBIDDEN.test(endpoint)) return ENDPOINT_REJECTION.FORBIDDEN_CHARACTERS;
  if (endpoint.startsWith(PROTOCOL_RELATIVE_PREFIX)) return ENDPOINT_REJECTION.PROTOCOL_RELATIVE;
  if (endpoint.includes(FRAGMENT_MARK)) return ENDPOINT_REJECTION.FRAGMENT;

  const [path = ''] = endpoint.split(QUERY_MARK);

  if (DOT_SEGMENT.test(path)) return ENDPOINT_REJECTION.DOT_SEGMENT;

  return ENCODED_PATH_CHARACTER.test(path) ? ENDPOINT_REJECTION.ENCODED_PATH_CHARACTER : null;
}

/**
 * Resolves the endpoint under the base directory. A leading slash means the root of the base
 * path, so with a base of `https://host/prod/` the endpoint `/v1/q` is `/prod/v1/q`.
 *
 * Text that starts like a scheme is parsed as a URL of its own, as any URL parser would. That
 * includes a bare `v1:batch`, which ends up refused for its scheme. Written with its slash,
 * `/v1:batch` is a path, and the `./` prefix keeps it one.
 */
function resolveUnder(endpoint: string, directory: URL): URL | null {
  if (ABSOLUTE_URL.test(endpoint)) return parse(endpoint);

  return parse(endpoint.startsWith(PATH_SEPARATOR) ? `.${endpoint}` : `./${endpoint}`, directory);
}

/**
 * Resolves a source-table endpoint against the configured base URL and refuses anything that
 * would leave the base origin or the base path (R21). The table is untrusted input: without this
 * the worker is a proxy to whatever a bad row names, on the API's host or elsewhere.
 */
export function resolveEndpoint(endpoint: string, baseUrl: URL): Result<URL, string> {
  const problem = textProblem(endpoint);

  if (problem !== null) return err(problem);

  const directory = directoryOf(baseUrl);
  const resolved = resolveUnder(endpoint, directory);

  if (resolved === null) return err(ENDPOINT_REJECTION.MALFORMED);
  if (!isHttpUrl(resolved)) return err(ENDPOINT_REJECTION.UNSUPPORTED_SCHEME);

  if (resolved.username !== '' || resolved.password !== '') {
    return err(ENDPOINT_REJECTION.USERINFO);
  }

  if (resolved.origin !== directory.origin) return err(ENDPOINT_REJECTION.OUTSIDE_ORIGIN);

  if (!resolved.pathname.startsWith(directory.pathname)) {
    return err(ENDPOINT_REJECTION.OUTSIDE_BASE_PATH);
  }

  return ok(resolved);
}
