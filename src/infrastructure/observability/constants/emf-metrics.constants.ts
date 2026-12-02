/** Tag values are cut so a runaway value cannot create unbounded series. Keeping tags low-cardinality is on callers (R34). */
export const MAX_TAG_VALUE_LENGTH = 64;
/** CloudWatch allows a limited number of dimensions per metric; extra tags are dropped. */
export const MAX_TAGS = 5;
export const DEFAULT_NAMESPACE = 'TapiDispatcher';

/** CloudWatch units of the metric kinds this adapter emits; a gauge has no unit of its own. */
export const EMF_UNIT = {
  COUNT: 'Count',
  MILLISECONDS: 'Milliseconds',
  NONE: 'None',
} as const;

export const EMF_KEY = {
  AWS: '_aws',
  TIMESTAMP: 'Timestamp',
  CLOUDWATCH_METRICS: 'CloudWatchMetrics',
  NAMESPACE: 'Namespace',
  DIMENSIONS: 'Dimensions',
  METRICS: 'Metrics',
  NAME: 'Name',
  UNIT: 'Unit',
} as const;
