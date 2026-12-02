/** Service names of compose.yaml that run a database; containers reach it by that name. */
export const COMPOSE_DATABASE_HOSTS: ReadonlySet<string> = new Set(['postgres']);

/** Hostnames and suffixes that always mean this machine. */
export const LOCALHOST = 'localhost';
export const LOCALHOST_SUFFIX = '.localhost';
export const IPV6_LOOPBACK = '::1';
export const IPV6_LOOPBACK_BRACKETED = '[::1]';

/** What the refusal names as the host when the connection string cannot be parsed. */
export const UNPARSEABLE_HOST = 'an unparseable DATABASE_URL';

export const LOOPBACK_V4 = /^127(\.\d{1,3}){3}$/;
