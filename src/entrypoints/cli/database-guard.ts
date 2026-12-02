import { ERROR_CODE, err, ok } from '../../shared/kernel/index.js';
import type { Result } from '../../shared/kernel/index.js';
import {
  COMPOSE_DATABASE_HOSTS,
  IPV6_LOOPBACK,
  IPV6_LOOPBACK_BRACKETED,
  LOCALHOST,
  LOCALHOST_SUFFIX,
  LOOPBACK_V4,
  UNPARSEABLE_HOST,
} from './constants/database-guard.constants.js';
import { UsageError } from './run-cli.js';

/** The host the connection string points at; '' for a local Unix socket. */
function hostOf(databaseUrl: string): string | null {
  let url: URL;

  try {
    url = new URL(databaseUrl);
  } catch {
    return null;
  }

  // `?host=` overrides the authority in libpq and node-postgres connection strings.
  const host = url.searchParams.get('host') ?? url.hostname;

  return host.toLowerCase();
}

/** A Unix socket directory (or no host at all): the database runs on this machine. */
function isUnixSocket(host: string): boolean {
  return host === '' || host.startsWith('/');
}

/** localhost (and its subdomains) or a loopback address, IPv4 or IPv6. */
function isLoopback(host: string): boolean {
  return (
    host === LOCALHOST ||
    host.endsWith(LOCALHOST_SUFFIX) ||
    host === IPV6_LOOPBACK_BRACKETED ||
    host === IPV6_LOOPBACK ||
    LOOPBACK_V4.test(host)
  );
}

/** localhost, loopback, a Unix socket or a compose service name: a developer's own database. */
export function isLocalDatabase(databaseUrl: string): boolean {
  const host = hostOf(databaseUrl);

  if (host === null) return false;

  return isUnixSocket(host) || isLoopback(host) || COMPOSE_DATABASE_HOSTS.has(host);
}

/**
 * Demo and maintenance switches (`seed --truncate`, `plan --through-end-of-day`) are refused on a
 * database that is not local, with no override. The source table is not ours and DATABASE_URL may
 * point anywhere, so there is deliberately no flag to bypass the check.
 */
export function checkLocalOnly(
  databaseUrl: string,
  option: string,
): Result<void, UsageError<typeof ERROR_CODE.CLI_DATABASE_NOT_LOCAL>> {
  if (isLocalDatabase(databaseUrl)) return ok(undefined);

  const host = hostOf(databaseUrl) ?? UNPARSEABLE_HOST;

  return err(new UsageError(ERROR_CODE.CLI_DATABASE_NOT_LOCAL, { option, host }));
}
