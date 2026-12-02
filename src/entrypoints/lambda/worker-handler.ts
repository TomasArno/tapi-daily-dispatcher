import type { SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { DISPOSITION_KIND, deliveryLogFields } from '../../dispatch/index.js';
import type { Delivery } from '../../dispatch/index.js';
import { decodeMessage } from '../../infrastructure/sqs/index.js';
import type { Result } from '../../shared/kernel/index.js';
import { METRIC, describeError, ok } from '../../shared/kernel/index.js';
import { RECORD_OUTCOME_KIND } from './constants/worker-handler.constants.js';
import type { RecordOutcome, WorkerHandlerDeps } from './types/worker-handler.types.js';

/**
 * SQS event → ProcessExecution, with partial batch failure.
 *
 * A FIFO batch can hold several messages of one group, in order. Within a group they are processed
 * one after another and the first one that is not acked stops the group: it and every later
 * record of that group are reported in `batchItemFailures`, so order is kept and nothing is
 * processed past a held or failed message. Different groups (providers) run in parallel.
 * A `hold` changes the visibility of that message AND of the later records of its group to the
 * hold duration: they stay behind it in the FIFO group, so they cannot overtake it, and without
 * the change they would stay invisible for the whole queue visibility timeout, stalling the
 * provider long after the hold ended.
 */
export function createWorkerHandler(deps: WorkerHandlerDeps) {
  return async (event: SQSEvent): Promise<SQSBatchResponse> => {
    const groups = new Map<string, SQSRecord[]>();

    for (const record of event.Records) {
      const key = record.attributes.MessageGroupId ?? record.messageId;

      groups.set(key, [...(groups.get(key) ?? []), record]);
    }

    const failedPerGroup = await Promise.all(
      [...groups.values()].map((records) => processGroup(deps, records)),
    );

    return {
      batchItemFailures: failedPerGroup.flat().map((itemIdentifier) => ({ itemIdentifier })),
    };
  };
}

/** Message ids of the first record that was not acked and everything after it. */
async function processGroup(
  deps: WorkerHandlerDeps,
  records: readonly SQSRecord[],
): Promise<string[]> {
  for (const [index, record] of records.entries()) {
    const outcome = await processRecord(deps, record);

    if (outcome.kind === RECORD_OUTCOME_KIND.ACKED) continue;

    const rest = records.slice(index + 1);

    if (outcome.kind === RECORD_OUTCOME_KIND.HELD) await holdAll(deps, rest, outcome.forMs);

    return [record, ...rest].map((r) => r.messageId);
  }

  return [];
}

/** Undecodable successors are left alone: they are headed for the dead-letter queue anyway. */
async function holdAll(
  deps: WorkerHandlerDeps,
  records: readonly SQSRecord[],
  forMs: number,
): Promise<void> {
  for (const record of records) {
    const delivery = deliveryOf(record);

    if (!delivery.ok) continue;

    try {
      await deps.visibility.hold(delivery.value, forMs);
    } catch (error) {
      // Best effort: the record is reported failed anyway and returns after the queue timeout.
      deps.logger.warn('could not hold a later record of the group', {
        messageId: record.messageId,
        ...describeError(error),
      });
    }
  }
}

/** Decodes the queue message and rebuilds the delivery the processor expects. */
function deliveryOf(record: SQSRecord): Result<Delivery, string> {
  const decoded = decodeMessage(record.body);

  if (!decoded.ok) return decoded;

  return ok({
    message: decoded.value,
    deliveryCount: Math.max(1, Number(record.attributes.ApproximateReceiveCount) || 1),
    receipt: record.receiptHandle,
  });
}

/** Decodes and processes one record; any failure is contained and reported as `failed`. */
async function processRecord(deps: WorkerHandlerDeps, record: SQSRecord): Promise<RecordOutcome> {
  const decoded = deliveryOf(record);

  if (!decoded.ok) {
    // The body is never logged. Reported failed, it returns and ends up in the dead-letter queue.
    deps.logger.error('unparseable queue message', {
      messageId: record.messageId,
      reason: decoded.error,
    });

    return { kind: RECORD_OUTCOME_KIND.FAILED };
  }

  const { value: delivery } = decoded;
  const { message } = delivery;
  const log = deliveryLogFields(message, delivery.deliveryCount);

  try {
    const disposition = await deps.processor.execute(delivery);

    switch (disposition.kind) {
      case DISPOSITION_KIND.ACK:
        return { kind: RECORD_OUTCOME_KIND.ACKED };
      case DISPOSITION_KIND.HOLD:
        await deps.visibility.hold(delivery, disposition.forMs);

        return { kind: RECORD_OUTCOME_KIND.HELD, forMs: disposition.forMs };
    }
  } catch (error) {
    deps.metrics.increment(METRIC.DISPATCH_PROCESSING_FAILED, { provider: message.provider });
    deps.logger.error('processing failed', { ...log, ...describeError(error) });

    return { kind: RECORD_OUTCOME_KIND.FAILED };
  }
}
