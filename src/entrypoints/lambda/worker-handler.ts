import type { SQSBatchResponse, SQSEvent, SQSRecord } from 'aws-lambda';
import { DISPOSITION_KIND, deliveryLogFields } from '../../dispatch/index.js';
import type { Delivery } from '../../dispatch/index.js';
import { decodeMessage } from '../../infrastructure/sqs/index.js';
import type { Result } from '../../shared/kernel/index.js';
import { METRIC, describeError, ok } from '../../shared/kernel/index.js';
import {
  CALL_OVERHEAD_MS,
  GIVE_BACK_HOLD_MS,
  RECORD_OUTCOME_KIND,
} from './constants/worker-handler.constants.js';
import type {
  InvocationContext,
  RecordOutcome,
  TimeLeft,
  WorkerHandlerDeps,
} from './types/worker-handler.types.js';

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
 *
 * A group with several records can also run out of time. Before each record the handler checks
 * that a whole call still fits in what is left of the invocation and of the messages' visibility.
 * When it does not, the rest of the group is given back, visible at once, and reported failed. A
 * call cut by the runtime would leave an open attempt and a lease behind until they expire.
 *
 * Giving a record back spends one of its receives. An invocation that starts without room for a
 * single call would send every message to the dead-letter queue without ever calling the API, so
 * it is logged as an error: the function timeout is below the request timeout plus the overhead.
 */
export function createWorkerHandler(deps: WorkerHandlerDeps) {
  return async (event: SQSEvent, context: InvocationContext): Promise<SQSBatchResponse> => {
    const startedAt = deps.clock.now();
    /**
     * What is left of the invocation or of the messages' visibility, whichever ends first. The
     * messages became invisible when the event source received them, shortly before this started.
     */
    const timeLeft: TimeLeft = () =>
      Math.min(
        context.getRemainingTimeInMillis(),
        deps.policy.queueVisibilityTimeoutMs - (deps.clock.now() - startedAt),
      );
    const groups = new Map<string, SQSRecord[]>();

    if (timeLeft() < callBudgetOf(deps)) {
      deps.logger.error('invocation too short for one call, raise the function timeout', {
        remainingMs: timeLeft(),
        callBudgetMs: callBudgetOf(deps),
        records: event.Records.length,
      });
    }

    for (const record of event.Records) {
      const key = record.attributes.MessageGroupId ?? record.messageId;

      groups.set(key, [...(groups.get(key) ?? []), record]);
    }

    const failedPerGroup = await Promise.all(
      [...groups.values()].map((records) => processGroup(deps, records, timeLeft)),
    );

    return {
      batchItemFailures: failedPerGroup.flat().map((itemIdentifier) => ({ itemIdentifier })),
    };
  };
}

/** Time a record needs to be sure that a call it starts also finishes. */
function callBudgetOf(deps: WorkerHandlerDeps): number {
  return deps.policy.requestTimeoutMs + CALL_OVERHEAD_MS;
}

/**
 * Message ids of the first record that was not acked, or that there was no time for, and
 * everything after it.
 */
async function processGroup(
  deps: WorkerHandlerDeps,
  records: readonly SQSRecord[],
  timeLeft: TimeLeft,
): Promise<string[]> {
  const callBudgetMs = callBudgetOf(deps);

  for (const [index, record] of records.entries()) {
    if (timeLeft() < callBudgetMs) return giveBack(deps, records.slice(index));

    const outcome = await processRecord(deps, record);

    if (outcome.kind === RECORD_OUTCOME_KIND.ACKED) continue;

    const rest = records.slice(index + 1);

    if (outcome.kind === RECORD_OUTCOME_KIND.HELD) await holdAll(deps, rest, outcome.forMs);

    return [record, ...rest].map((r) => r.messageId);
  }

  return [];
}

/** Returns the records there is no time for to the queue, for a fresh invocation to take. */
async function giveBack(deps: WorkerHandlerDeps, records: readonly SQSRecord[]): Promise<string[]> {
  deps.logger.info('batch cut short, no time left for another call', {
    group: records[0]?.attributes.MessageGroupId ?? null,
    records: records.length,
  });
  await holdAll(deps, records, GIVE_BACK_HOLD_MS);

  return records.map((record) => record.messageId);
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
