import type { z } from 'zod';
import type { DispatchPolicy } from '../../dispatch/index.js';
import { validateDispatchPolicy } from '../../dispatch/index.js';
import type { Result } from '../../shared/kernel/index.js';
import { err, ok } from '../../shared/kernel/index.js';
import { PROFILES, SECTION, ZOD_INVALID_TYPE } from './constants/env.constants.js';
import { baseSchema, sectionSchemas } from './schemas/env.schemas.js';
import { productionProblems } from './utils/env.utils.js';
import type { ConfigOf, Env, ProcessName, Section, SectionConfigs } from './types/env.types.js';

/**
 * Environment variables of spec §11, validated once at start-up (R24). Each process declares the
 * sections it needs (PROFILES), so `ops-api` does not need SQS and the planner does not need the
 * internal API URL.
 */

/** Empty strings count as unset, so `FOO=` in a .env file means "use the default". */
function cleanEnv(env: Env): Record<string, string> {
  /** True for entries with a non-empty value. */
  const isSet = (entry: [string, string | undefined]): entry is [string, string] =>
    entry[1] !== undefined && entry[1] !== '';

  return Object.fromEntries(Object.entries(env).filter(isSet));
}

/** One human-readable line per Zod issue, naming the environment variable at fault. */
function describe(issue: z.core.$ZodIssue): string {
  const name = String(issue.path[0] ?? 'config');
  const missing = issue.code === ZOD_INVALID_TYPE && issue.input === undefined;

  return missing ? `${name}: required` : `${name}: ${issue.message}`;
}

/** Last path segment of an SQS queue URL, which is the queue name. */
function queueNameOf(queueUrl: string): string {
  const segments = new URL(queueUrl).pathname.split('/').filter((s) => s.length > 0);

  return segments[segments.length - 1] ?? '';
}

/** Maps a policy field (`maxAttempts`) back to the variable that sets it (`MAX_ATTEMPTS`). */
function envNameOf(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase();
}

/** Builds the dispatch policy from the validated base variables. */
function policyOf(c: z.output<typeof baseSchema>): DispatchPolicy {
  return {
    requestTimeoutMs: c.REQUEST_TIMEOUT_MS,
    downstreamMaxDurationMs: c.DOWNSTREAM_MAX_DURATION_MS,
    leaseTtlMs: c.LEASE_TTL_MS,
    queueVisibilityTimeoutMs: c.QUEUE_VISIBILITY_TIMEOUT_MS,
    maxAttempts: c.MAX_ATTEMPTS,
    retryBaseDelayMs: c.RETRY_BASE_DELAY_MS,
    retryMinDelayMs: c.RETRY_MIN_DELAY_MS,
    retryMaxDelayMs: c.RETRY_MAX_DELAY_MS,
    breakerFailureThreshold: c.BREAKER_FAILURE_THRESHOLD,
    breakerBaseOpenMs: c.BREAKER_BASE_OPEN_MS,
    breakerMaxOpenMs: c.BREAKER_MAX_OPEN_MS,
    throttleBasePauseMs: c.THROTTLE_BASE_PAUSE_MS,
    throttleMaxPauseMs: c.THROTTLE_MAX_PAUSE_MS,
    maxHoldsPerMessage: c.MAX_HOLDS_PER_MESSAGE,
    maxHoldMs: c.MAX_HOLD_MS,
    leaseConflictHoldMs: c.LEASE_CONFLICT_HOLD_MS,
    staleHoldMs: c.STALE_HOLD_MS,
    requeueGraceMs: c.REQUEUE_GRACE_MS,
    stuckAfterMs: c.STUCK_AFTER_MS,
    maxInlineResponseBytes: c.MAX_INLINE_RESPONSE_BYTES,
  };
}

/**
 * Validates and builds one section; on failure appends its problems and returns null so the other
 * sections still get checked.
 */
function sectionOf<S extends Section>(
  section: S,
  env: Record<string, string>,
  problems: string[],
): SectionConfigs[S] | null {
  const parsed = sectionSchemas[section].safeParse(env);

  if (!parsed.success) {
    problems.push(...parsed.error.issues.map(describe));

    return null;
  }

  const v: Record<string, unknown> = parsed.data;
  /** The validated value of a variable, as text. */
  const text = (key: string): string => String(v[key]);
  /** The validated value of a variable, as a number. */
  const num = (key: string): number => Number(v[key]);
  const built: SectionConfigs[Section] = (() => {
    switch (section) {
      case SECTION.DATABASE:
        return { url: text('DATABASE_URL') };
      case SECTION.SQS:
        return {
          region: text('SQS_REGION'),
          queueUrl: text('SQS_QUEUE_URL'),
          queueName: queueNameOf(text('SQS_QUEUE_URL')),
          ...(typeof v.SQS_ENDPOINT === 'string' ? { endpoint: v.SQS_ENDPOINT } : {}),
        };
      case SECTION.INTERNAL_API:
        return { baseUrl: text('INTERNAL_API_BASE_URL') };
      case SECTION.PLANNER:
        return {
          tickMs: num('PLANNER_TICK_MS'),
          maxRunMs: num('PLANNER_MAX_RUN_MS'),
          pageSize: num('PLANNER_PAGE_SIZE'),
        };
      case SECTION.WORKER:
        return {
          concurrency: num('WORKER_CONCURRENCY'),
          maxMessages: num('WORKER_MAX_MESSAGES'),
          waitMs: num('WORKER_WAIT_MS'),
        };
      case SECTION.OPS:
        return {
          port: num('OPS_API_PORT'),
          ...(typeof v.OPS_API_KEY === 'string' ? { apiKey: v.OPS_API_KEY } : {}),
        };
    }
  })();

  // SAFETY: `built` comes from the switch case for this same section; the union cannot express that link.
  return built as SectionConfigs[S];
}

/**
 * Parses and validates the environment for one process. Returns every problem at once so a
 * deployment is fixed in one go instead of one variable per restart.
 */
export function loadConfig<P extends ProcessName>(
  processName: P,
  rawEnv: Env,
): Result<ConfigOf<P>, readonly string[]> {
  const env = cleanEnv(rawEnv);
  const problems: string[] = [];

  const base = baseSchema.safeParse(env);

  if (!base.success) problems.push(...base.error.issues.map(describe));

  const sections: Record<string, unknown> = {};

  for (const section of PROFILES[processName]) {
    problems.push(...productionProblems(processName, section, env));
    const built = sectionOf(section, env, problems);

    if (built !== null) sections[section] = built;
  }

  if (!base.success) return err(problems);

  const policy = policyOf(base.data);
  const valid = validateDispatchPolicy(policy);

  if (!valid.ok) {
    for (const problem of valid.error) {
      const field = problem.split(' ')[0] ?? '';

      problems.push(`${envNameOf(field)}: ${problem.slice(field.length + 1)}`);
    }
  }

  if (problems.length > 0) return err(problems);

  const config = {
    logLevel: base.data.LOG_LEVEL,
    build: { version: base.data.APP_VERSION, commit: base.data.GIT_SHA },
    businessDayStartOffsetMinutes: base.data.BUSINESS_DAY_START_OFFSET_MINUTES,
    policy,
    ...sections,
  };

  // SAFETY: every section of PROFILES[processName] was built above and base.data supplies the rest,
  // so the runtime shape is exactly ConfigOf<P>.
  return ok(config as ConfigOf<P>);
}

/** Renders the problems of an invalid configuration as one multi-line start-up error message. */
export function formatConfigProblems(processName: string, problems: readonly string[]): string {
  return [
    `Invalid configuration for ${processName}:`,
    ...problems.map((p) => `  - ${p}`),
    'See .env.example for every variable and its default.',
  ].join('\n');
}
