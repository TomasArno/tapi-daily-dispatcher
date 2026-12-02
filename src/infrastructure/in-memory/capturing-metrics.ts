import type { MetricName, MetricTagName, MetricTags, Metrics } from '../../shared/kernel/index.js';
import { METRIC_KIND } from './constants/capturing-metrics.constants.js';
import type { MetricEvent } from './types/capturing-metrics.types.js';

/** Keeps every metric call so tests can assert on what was emitted. */
export class CapturingMetrics implements Metrics {
  readonly events: MetricEvent[] = [];

  /** Records one increment of a counter. */
  increment(name: MetricName, tags: MetricTags = {}): void {
    this.events.push({ kind: METRIC_KIND.INCREMENT, name, value: 1, tags });
  }

  /** Records a duration in milliseconds. */
  timing(name: MetricName, ms: number, tags: MetricTags = {}): void {
    this.events.push({ kind: METRIC_KIND.TIMING, name, value: ms, tags });
  }

  /** Records the level a gauge reported. */
  gauge(name: MetricName, value: number, tags: MetricTags = {}): void {
    this.events.push({ kind: METRIC_KIND.GAUGE, name, value, tags });
  }

  /** Sum of increments of `name` whose tags include every given tag. */
  count(name: MetricName, tags: MetricTags = {}): number {
    return this.events
      .filter((event) => event.kind === METRIC_KIND.INCREMENT && event.name === name)
      .filter((event) => hasTags(event.tags, tags))
      .reduce((sum, event) => sum + event.value, 0);
  }

  /** Last level reported by gauge `name` with every given tag, or undefined if it never was. */
  lastGauge(name: MetricName, tags: MetricTags = {}): number | undefined {
    return this.events
      .filter((event) => event.kind === METRIC_KIND.GAUGE && event.name === name)
      .filter((event) => hasTags(event.tags, tags))
      .at(-1)?.value;
  }
}

/** True when `actual` carries every tag of `expected` with the same value. */
function hasTags(actual: MetricTags, expected: MetricTags): boolean {
  return (Object.keys(expected) as MetricTagName[]).every((key) => actual[key] === expected[key]);
}
