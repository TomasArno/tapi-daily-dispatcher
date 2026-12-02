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
  /** Counter. A sweep skipped a stored execution it could not rebuild (should stay at zero). No tags. */
  DISPATCH_UNREADABLE_EXECUTION: 'dispatch.unreadable_execution',
  /** Counter. One page of a slot was enqueued. No tags. */
  PLANNING_PAGE_ENQUEUED: 'planning.page_enqueued',
  /** Counter. A catalog row was skipped as invalid. No tags. */
  PLANNING_INVALID_ROWS: 'planning.invalid_rows',
  /** Gauge, slots. How far the planner's mark is behind the last slot due. No tags. */
  PLANNING_LAG_SLOTS: 'planning.lag_slots',
  /**
   * Gauge. Records the planner never reached when the day closed: their slot is past its mark.
   * Tags: provider, or none for the day.
   */
  RECONCILIATION_MISSING: 'reconciliation.missing',
  /**
   * Gauge. Records whose slot was planned but that have no execution when the day closed: still
   * queued, lost by the queue, or added after their slot. Same tags.
   */
  RECONCILIATION_UNPROCESSED: 'reconciliation.unprocessed',
  /**
   * Gauge, 0 to 1. Share of the expected records that reached a terminal status other than
   * expired when the day closed. Same tags.
   */
  RECONCILIATION_COMPLETION_RATE: 'reconciliation.completion_rate',
} as const;

/** Tag names a metric may carry. All have bounded cardinality, so never a record id (R34). */
export const METRIC_TAG = {
  PROVIDER: 'provider',
  VERDICT: 'verdict',
  OUTCOME: 'outcome',
} as const;
