import type { Result } from '../../shared/kernel/index.js';
import { err, ok } from '../../shared/kernel/index.js';
import { isHttpUrl } from './utils/http-headers.utils.js';
import {
  ENDPOINT_REJECTION,
  FORBIDDEN,
  MAX_ENDPOINT_LENGTH,
  PROTOCOL_RELATIVE_PREFIX,
} from './constants/resolve-endpoint.constants.js';

/** Parses the endpoint against the base URL, or null when it is not a URL at all. */
function parseAgainst(endpoint: string, baseUrl: URL): URL | null {
  try {
    return new URL(endpoint, baseUrl);
  } catch {
    return null;
  }
}

/**
 * Resolves a source-table endpoint against the configured base URL and refuses anything that
 * would leave the base origin (R21). The table is untrusted input: without this the worker is a
 * proxy to whatever a bad row names.
 */
export function resolveEndpoint(endpoint: string, baseUrl: URL): Result<URL, string> {
  if (endpoint.length === 0) return err(ENDPOINT_REJECTION.EMPTY);
  if (endpoint.length > MAX_ENDPOINT_LENGTH) return err(ENDPOINT_REJECTION.TOO_LONG);
  if (FORBIDDEN.test(endpoint)) return err(ENDPOINT_REJECTION.FORBIDDEN_CHARACTERS);

  if (endpoint.startsWith(PROTOCOL_RELATIVE_PREFIX)) {
    return err(ENDPOINT_REJECTION.PROTOCOL_RELATIVE);
  }

  const resolved = parseAgainst(endpoint, baseUrl);

  if (resolved === null) return err(ENDPOINT_REJECTION.MALFORMED);
  if (!isHttpUrl(resolved)) return err(ENDPOINT_REJECTION.UNSUPPORTED_SCHEME);

  if (resolved.username !== '' || resolved.password !== '') {
    return err(ENDPOINT_REJECTION.USERINFO);
  }

  if (resolved.origin !== baseUrl.origin) return err(ENDPOINT_REJECTION.OUTSIDE_ORIGIN);

  return ok(resolved);
}
