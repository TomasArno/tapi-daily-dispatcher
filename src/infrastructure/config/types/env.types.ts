import type { DispatchPolicy } from '../../../dispatch/index.js';
import type { PROFILES } from '../constants/env.constants.js';

/** Settings every process shares: build, logging, the business-day boundary and the policy. */
export interface BaseConfig {
  readonly logLevel: string;
  /** Which build is running: shown in every log line and in /health/live. */
  readonly build: { readonly version: string; readonly commit: string };
  readonly businessDayStartOffsetMinutes: number;
  readonly policy: DispatchPolicy;
}

/** Typed settings of each optional section; a process gets only the sections of its profile. */
export interface SectionConfigs {
  readonly database: { readonly url: string };
  readonly sqs: {
    readonly region: string;
    readonly queueUrl: string;
    /** Last path segment of the queue URL; what `ensureQueues` creates locally. */
    readonly queueName: string;
    readonly endpoint?: string;
  };
  readonly internalApi: { readonly baseUrl: string };
  readonly planner: {
    readonly tickMs: number;
    readonly maxRunMs: number;
    readonly pageSize: number;
  };
  readonly worker: {
    readonly concurrency: number;
    readonly maxMessages: number;
    readonly waitMs: number;
  };
  readonly ops: { readonly apiKey?: string; readonly port: number };
}

/** Name of one configuration section. */
export type Section = keyof SectionConfigs;

/** Name of a process that loads configuration. */
export type ProcessName = keyof typeof PROFILES;

/** The configuration a given process receives: the base plus the sections of its profile. */
export type ConfigOf<P extends ProcessName> = BaseConfig & {
  readonly [S in (typeof PROFILES)[P][number]]: SectionConfigs[S];
};

/** Raw environment variables, as in `process.env`. */
export type Env = Readonly<Record<string, string | undefined>>;
