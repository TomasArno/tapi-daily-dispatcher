import type { METRIC, METRIC_TAG } from '../constants/metric.constants.js';

/** Name of a metric of the catalog. */
export type MetricName = (typeof METRIC)[keyof typeof METRIC];

/** Name of a tag a metric may carry. */
export type MetricTagName = (typeof METRIC_TAG)[keyof typeof METRIC_TAG];
