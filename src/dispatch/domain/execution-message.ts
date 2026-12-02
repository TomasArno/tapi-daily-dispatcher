import { executionIdOf } from '../../shared/kernel/index.js';
import type { LogFields } from '../../shared/kernel/index.js';
import type { ExecutionMessage, QueuedMessage } from './types/execution-message.types.js';

/**
 * Builds the queue envelope of a message: the group it is ordered in and the key it is
 * deduplicated by.
 *
 * Grouping by provider is the first barrier of I1 (one in-flight message per group). The provider
 * is part of the dedup key so a re-routed message is not swallowed as a duplicate.
 *
 * `scheduledFor` distinguishes re-sends of the same attempt: a parked attempt goes back to the
 * queue with the attempt number it already used, and without this the queue's dedup window would
 * drop it and delay the execution by `requeueGraceMs`. Two pump ticks for the same schedule still
 * share a key, so they are still deduplicated.
 *
 * Record and provider ids may contain ':', so they are percent-encoded inside the key; otherwise
 * two different messages could share a key and one of them would be dropped as a duplicate.
 * Plain ids ("rec-1", "acme") are left unchanged by the encoding.
 */
export function queuedMessageOf(message: ExecutionMessage, scheduledFor?: number): QueuedMessage {
  const recordId = encodeURIComponent(message.recordId);
  const provider = encodeURIComponent(message.provider);
  const base = `${recordId}:${message.businessDate}:${message.attempt}:${provider}`;

  return {
    message,
    groupKey: message.provider,
    dedupKey: scheduledFor === undefined ? base : `${base}:${scheduledFor}`,
  };
}

/**
 * Log fields every line about one delivery carries, so the worker, the Lambda handler and the
 * inbox all log the same names. `correlationId` repeats the execution id because that is what the
 * internal API receives as `X-Correlation-Id`: one log query finds both sides of a call, and the
 * ops API logs the same field name. `deliveryCount` shows a redelivery at a glance.
 */
export function deliveryLogFields(message: ExecutionMessage, deliveryCount: number): LogFields {
  const executionId = executionIdOf(message.recordId, message.businessDate);

  return {
    executionId,
    correlationId: executionId,
    provider: message.provider,
    attempt: message.attempt,
    deliveryCount,
  };
}
