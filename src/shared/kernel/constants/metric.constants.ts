/**
 * Every metric the service emits (R56). Names are the CloudWatch metric names; the comment says
 * the kind, the unit and the tags. Queue depth, message age and the dead-letter queue are not
 * listed because SQS publishes them itself.
 */
export const METRIC = {
  /** Counter. One API call finished. Tags: provider, verdict. */
  DISPATCH_ATTEMPT: 'dispatch.attempt',
  /** Timing, ms. How long one API call took. Tags: provider. */
  DISPATCH_CALL_DURATION: 'dispatch.call_duration',
  /** Counter. How a delivered message ended (acked, held, parked...). Tags: provider, outcome. */
  DISPATCH_MESSAGE: 'dispatch.message',
  /** Counter. An attempt result lost to a concurrent update (should stay at zero). Tags: provider. */
  DISPATCH_COMPLETION_LOST: 'dispatch.completion_lost',
  /** Counter. Processing a message threw; it will be redelivered. Tags: provider. */
  DISPATCH_PROCESSING_FAILED: 'dispatch.processing_failed',
  /** Counter. A due retry was put back on the queue. Tags: provider. */
  DISPATCH_RETRY_ENQUEUED: 'dispatch.retry_enqueued',
  /** Counter. An attempt left open by a dead worker was closed as interrupted. Tags: provider. */
  DISPATCH_STUCK_RECOVERED: 'dispatch.stuck_recovered',
  /** Counter. One page of a slot was enqueued. No tags. */
  PLANNING_PAGE_ENQUEUED: 'planning.page_enqueued',
  /** Counter. A catalog row was skipped as invalid. No tags. */
  PLANNING_INVALID_ROWS: 'planning.invalid_rows',
  /** Gauge, slots (minutes). How far the planner's mark is behind the current slot. No tags. */
  PLANNING_LAG_SLOTS: 'planning.lag_slots',
  /** Gauge. Records with no execution when the day closed. Tags: provider, or none for the day. */
  RECONCILIATION_MISSING: 'reconciliation.missing',
  /** Gauge, 0 to 1. Share of the expected work that finished when the day closed. Same tags. */
  RECONCILIATION_COMPLETION_RATE: 'reconciliation.completion_rate',
} as const;

/** Tag names a metric may carry. All have bounded cardinality, so never a record id (R34). */
export const METRIC_TAG = {
  PROVIDER: 'provider',
  VERDICT: 'verdict',
  OUTCOME: 'outcome',
} as const;
