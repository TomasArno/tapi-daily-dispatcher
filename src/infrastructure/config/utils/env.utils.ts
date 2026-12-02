import { z } from 'zod';
import {
  INTEGER,
  AWS_ONLY_PROCESSES,
  DEPLOYMENT_ENV_KEY,
  HTTPS_PROTOCOL,
  LIBPQ_COMPAT_ON,
  LIBPQ_COMPAT_PARAM,
  LOCAL_DEPLOYMENT,
  NODE_ENV_KEY,
  PRODUCTION_ENV,
  PRODUCTION_PROBLEM,
  SECTION,
  SSL_MODE_PARAM,
  TLS_ENFORCING_SSL_MODES,
} from '../constants/env.constants.js';
import type { Section } from '../types/env.types.js';

/**
 * Schema for an integer environment variable with bounds and a default. Strict on purpose: see
 * INTEGER.
 */
export const int = (fallback: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z
    .string()
    .trim()
    .regex(INTEGER, 'must be an integer')
    .transform(Number)
    .pipe(z.number().int('must be an integer').min(min).max(max))
    .default(fallback);

/** Parses a URL from the environment, or null when the text is not one. */
function parseUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** True when the Postgres URL asks for an enforced TLS mode; an unparsable URL counts as not. */
function requiresTls(databaseUrl: URL | null): boolean {
  const mode = databaseUrl?.searchParams.get(SSL_MODE_PARAM) ?? null;

  return mode !== null && TLS_ENFORCING_SSL_MODES.includes(mode);
}

/** What production refuses in the Postgres URL: no enforced TLS, or TLS that skips the certificate. */
function databaseProblems(databaseUrl: URL | null): string[] {
  const skipsCertificate = databaseUrl?.searchParams.get(LIBPQ_COMPAT_PARAM) === LIBPQ_COMPAT_ON;

  return [
    ...(requiresTls(databaseUrl) ? [] : [PRODUCTION_PROBLEM.DATABASE_WITHOUT_TLS]),
    ...(skipsCertificate ? [PRODUCTION_PROBLEM.DATABASE_LIBPQ_COMPAT] : []),
  ];
}

/**
 * The internal API carries record bodies and provider answers, so production calls it over TLS.
 * A missing or unparsable URL is left to the schema, which already reports it.
 */
function internalApiProblems(baseUrl: URL | null): string[] {
  return baseUrl === null || baseUrl.protocol === HTTPS_PROTOCOL
    ? []
    : [PRODUCTION_PROBLEM.INTERNAL_API_NOT_HTTPS];
}

/**
 * True when the production guards apply: a production build or a process that only runs in AWS,
 * unless it is the local Docker demo (see `DEPLOYMENT_ENV_KEY`).
 */
function guardsProduction(processName: string, env: Readonly<Record<string, string>>): boolean {
  const production = env[NODE_ENV_KEY] === PRODUCTION_ENV || AWS_ONLY_PROCESSES.has(processName);

  return production && env[DEPLOYMENT_ENV_KEY] !== LOCAL_DEPLOYMENT;
}

/**
 * Production-only checks for the variables of one section. A local SQS emulator endpoint, a
 * Postgres URL without verified TLS or an internal API over plain HTTP must not reach production.
 */
export function productionProblems(
  processName: string,
  section: Section,
  env: Readonly<Record<string, string>>,
): string[] {
  if (!guardsProduction(processName, env)) return [];

  const checks: Record<Section, () => string[]> = {
    [SECTION.DATABASE]: () => databaseProblems(parseUrl(env.DATABASE_URL ?? '')),
    [SECTION.SQS]: () =>
      env.SQS_ENDPOINT === undefined ? [] : [PRODUCTION_PROBLEM.SQS_ENDPOINT_SET],
    [SECTION.INTERNAL_API]: () => internalApiProblems(parseUrl(env.INTERNAL_API_BASE_URL ?? '')),
    [SECTION.PLANNER]: () => [],
    [SECTION.WORKER]: () => [],
  };

  return checks[section]();
}
