import type { MetricName, MetricTags } from '../../../shared/kernel/index.js';

import type { METRIC_KIND } from '../constants/capturing-metrics.constants.js';

/** What a captured metric call was. */
export type MetricKind = (typeof METRIC_KIND)[keyof typeof METRIC_KIND];

/** One captured metric call. `value` is 1 for increments, milliseconds for timings, the level for gauges. */
export interface MetricEvent {
  readonly kind: MetricKind;
  readonly name: MetricName;
  readonly value: number;
  readonly tags: MetricTags;
}
