import type { DependencyStatus } from './types/dependency-check.types.js';
import type { MetricName, MetricTagName } from './types/metric.types.js';

/** Milliseconds since the Unix epoch (UTC). The only source of time outside infrastructure. */
export interface Clock {
  /** Current instant in epoch milliseconds. */
  now(): number;
}

/** Uniform number in [0, 1). The only source of randomness outside infrastructure. */
export interface Random {
  /** Next number of the sequence, in [0, 1). */
  next(): number;
}

/** A scalar a log line can carry. */
export type LogValue = string | number | boolean | null;
/** Structured fields of a log line; `undefined` values are dropped. */
export type LogFields = Readonly<Record<string, LogValue | undefined>>;

/** Structured logger. Never pass record bodies, API responses or secrets as fields. */
export interface Logger {
  /** Detail useful only while diagnosing. */
  debug(message: string, fields?: LogFields): void;
  /** Normal lifecycle events worth keeping. */
  info(message: string, fields?: LogFields): void;
  /** Something unexpected that the system absorbed. */
  warn(message: string, fields?: LogFields): void;
  /** A failure that needs attention. */
  error(message: string, fields?: LogFields): void;
}

/** Tags of a metric, by catalog tag name. Values must have bounded cardinality: never a record id. */
export type MetricTags = Readonly<Partial<Record<MetricTagName, string>>>;

/** Counters, timings and gauges, named from the `METRIC` catalog; adapters decide where they go. */
export interface Metrics {
  /** Adds one to the counter `name`. */
  increment(name: MetricName, tags?: MetricTags): void;
  /** Records a duration in milliseconds under `name`. */
  timing(name: MetricName, ms: number, tags?: MetricTags): void;
  /** Records the current value of a level (a lag, a rate, a count at a point in time). */
  gauge(name: MetricName, value: number, tags?: MetricTags): void;
}

/**
 * One external dependency a process cannot work without (the database, the queue). Start-up waits
 * for every check to pass and readiness reports them. `check` never rejects: any failure is a
 * down status, so callers need no try/catch around it.
 */
export interface DependencyCheck {
  /** Stable name used in logs and in the readiness answer: `database`, `queue`. */
  readonly name: string;
  /** Asks the dependency once; bounded by the adapter's own timeouts. */
  check(): Promise<DependencyStatus>;
}
