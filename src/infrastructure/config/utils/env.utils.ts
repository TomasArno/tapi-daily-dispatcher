import { z } from 'zod';
import {
  INTEGER,
  KNOWN_DEMO_OPS_API_KEYS,
  AWS_ONLY_PROCESSES,
  DEPLOYMENT_ENV_KEY,
  LOCAL_DEPLOYMENT,
  NODE_ENV_KEY,
  PRODUCTION_ENV,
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

/** True when the Postgres URL asks for an enforced TLS mode; an unparsable URL counts as not. */
function requiresTls(databaseUrl: string): boolean {
  try {
    const mode = new URL(databaseUrl).searchParams.get(SSL_MODE_PARAM);

    return mode !== null && TLS_ENFORCING_SSL_MODES.includes(mode);
  } catch {
    return false;
  }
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
 * Production-only checks for the variables of one section. A local SQS
 * emulator endpoint, a demo ops key or a Postgres URL without enforced TLS must not reach
 * production. Messages name the variable and never echo its value.
 */
export function productionProblems(
  processName: string,
  section: Section,
  env: Readonly<Record<string, string>>,
): string[] {
  if (!guardsProduction(processName, env)) return [];

  const checks: Record<Section, () => string[]> = {
    [SECTION.DATABASE]: () =>
      requiresTls(env.DATABASE_URL ?? '')
        ? []
        : ['DATABASE_URL: must set sslmode=require, verify-ca or verify-full in production'],
    [SECTION.SQS]: () =>
      env.SQS_ENDPOINT === undefined
        ? []
        : ['SQS_ENDPOINT: must be unset in production (the AWS SDK resolves the real endpoint)'],
    [SECTION.OPS]: () =>
      KNOWN_DEMO_OPS_API_KEYS.includes(env.OPS_API_KEY ?? '')
        ? ['OPS_API_KEY: must not be a known demo key in production']
        : [],
    [SECTION.INTERNAL_API]: () => [],
    [SECTION.PLANNER]: () => [],
    [SECTION.WORKER]: () => [],
  };

  return checks[section]();
}
