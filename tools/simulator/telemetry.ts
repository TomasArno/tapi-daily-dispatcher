import type { LogFields, Logger, MetricTags, Metrics } from '../../src/shared/kernel/index.js';
import { bump, sortedRecord } from './utils/collections.utils.js';
import { SAMPLES_PER_MESSAGE, UNTALLIED_TAG } from './constants/telemetry.constants.js';
import type { LoggedProblem } from './types/telemetry.types.js';
import { LOG_LEVEL } from '../../src/shared/kernel/index.js';

/** Counts log lines by level and message; keeps a few warn/error samples for the report. */
export class TallyLogger implements Logger {
  readonly counts = new Map<string, number>();
  readonly samples: LoggedProblem[] = [];
  private readonly sampled = new Map<string, number>();

  /** Tallies a debug line. */
  debug(message: string): void {
    this.bump(`${LOG_LEVEL.DEBUG} ${message}`);
  }

  /** Tallies an info line. */
  info(message: string): void {
    this.bump(`${LOG_LEVEL.INFO} ${message}`);
  }

  /** Tallies a warning and keeps its fields as a sample while the message is under its quota. */
  warn(message: string, fields: LogFields = {}): void {
    this.bump(`${LOG_LEVEL.WARN} ${message}`);
    this.sample(LOG_LEVEL.WARN, message, fields);
  }

  /** Tallies an error and keeps its fields as a sample while the message is under its quota. */
  error(message: string, fields: LogFields = {}): void {
    this.bump(`${LOG_LEVEL.ERROR} ${message}`);
    this.sample(LOG_LEVEL.ERROR, message, fields);
  }

  /** How many lines of that level and message were logged so far. */
  count(level: string, message: string): number {
    return this.counts.get(`${level} ${message}`) ?? 0;
  }

  /** Adds one to the tally of a `level message` key. */
  private bump(key: string): void {
    bump(this.counts, key);
  }

  /** Keeps the problem as a report sample unless the message already has its quota of samples. */
  private sample(level: LoggedProblem['level'], message: string, fields: LogFields): void {
    const taken = this.sampled.get(message) ?? 0;

    if (taken >= SAMPLES_PER_MESSAGE) return;

    this.sampled.set(message, taken + 1);
    this.samples.push({ level, message, fields });
  }
}

/** Counts increments by name and non-provider tags (bounded cardinality by construction). */
export class TallyMetrics implements Metrics {
  readonly counts = new Map<string, number>();

  /** Tallies one increment under `name{tag=value,...}`, leaving the provider tag out. */
  increment(name: string, tags: MetricTags = {}): void {
    const label = Object.entries(tags)
      .filter(([key]) => key !== UNTALLIED_TAG)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, value]) => `${key}=${value}`)
      .join(',');

    bump(this.counts, label === '' ? name : `${name}{${label}}`);
  }

  /** Ignores durations, since the API observer records the real ones. */
  timing(): void {
    // Durations come from the API observer instead.
  }

  /** Drops gauges, since the report reads levels (lag, completion) straight from the stores. */
  gauge(): void {
    // Levels come from the end-of-run checks instead.
  }

  /** The tallies as a record ordered by key, so reports are stable. */
  sorted(): Record<string, number> {
    return sortedRecord(this.counts.entries());
  }
}
