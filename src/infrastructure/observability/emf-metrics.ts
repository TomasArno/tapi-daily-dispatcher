import type { MetricName, MetricTags, Metrics } from '../../shared/kernel/index.js';
import { headerSafe } from '../http/index.js';
import {
  DEFAULT_NAMESPACE,
  EMF_KEY,
  EMF_UNIT,
  MAX_TAGS,
  MAX_TAG_VALUE_LENGTH,
} from './constants/emf-metrics.constants.js';
import type { EmfMetricsOptions, EmfUnit } from './types/emf-metrics.types.js';

/**
 * CloudWatch accepts only ASCII dimension values; provider names may have accents or other
 * scripts, so those are percent-encoded (deterministic, so the cardinality does not change).
 */
function dimensionValue(tag: string): string {
  const ascii = headerSafe(tag);

  return ascii.slice(0, MAX_TAG_VALUE_LENGTH);
}

/**
 * Metrics as CloudWatch Embedded Metric Format lines: on Lambda CloudWatch turns them into metrics
 * without an API call, elsewhere they are plain structured logs.
 */
export class EmfMetrics implements Metrics {
  private readonly namespace: string;
  private readonly write: (line: string) => void;
  private readonly now: () => number;

  constructor(options: EmfMetricsOptions = {}) {
    this.namespace = options.namespace ?? DEFAULT_NAMESPACE;
    this.write = options.write ?? ((line) => process.stdout.write(`${line}\n`));
    this.now = options.now ?? (() => Date.now());
  }

  /** Emits a count of one under the given name. */
  increment(name: MetricName, tags?: MetricTags): void {
    this.emit(name, 1, EMF_UNIT.COUNT, tags);
  }

  /** Emits a duration in milliseconds under the given name. */
  timing(name: MetricName, ms: number, tags?: MetricTags): void {
    this.emit(name, ms, EMF_UNIT.MILLISECONDS, tags);
  }

  /** Emits the current level of a gauge; CloudWatch keeps the last, max and average per period. */
  gauge(name: MetricName, value: number, tags?: MetricTags): void {
    this.emit(name, value, EMF_UNIT.NONE, tags);
  }

  /** Writes one EMF line: the dimensions listed in `_aws` and the metric value at the top level. */
  private emit(name: MetricName, value: number, unit: EmfUnit, tags: MetricTags | undefined): void {
    const dimensions = Object.entries(tags ?? {})
      .slice(0, MAX_TAGS)
      .map(([key, tag]): [string, string] => [key, dimensionValue(tag)]);
    const line = {
      [EMF_KEY.AWS]: {
        [EMF_KEY.TIMESTAMP]: this.now(),
        [EMF_KEY.CLOUDWATCH_METRICS]: [
          {
            [EMF_KEY.NAMESPACE]: this.namespace,
            [EMF_KEY.DIMENSIONS]: [dimensions.map(([key]) => key)],
            [EMF_KEY.METRICS]: [{ [EMF_KEY.NAME]: name, [EMF_KEY.UNIT]: unit }],
          },
        ],
      },
      ...Object.fromEntries(dimensions),
      [name]: value,
    };

    this.write(JSON.stringify(line));
  }
}
