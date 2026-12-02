import type { SQSClient } from '@aws-sdk/client-sqs';
import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import {
  DEPENDENCY_NAME,
  DEPENDENCY_PROBLEM,
  DEPENDENCY_STATUS,
} from '../../shared/kernel/index.js';
import type { DependencyCheck, DependencyStatus } from '../../shared/kernel/index.js';
import { ATTRIBUTE_TRUE, QUEUE_ATTRIBUTE } from './constants/ensure-queues.constants.js';
import { PERMANENT_SQS_ERROR } from './constants/sqs-queue-check.constants.js';

/**
 * The queue is up when it exists, these credentials can read it, and it is FIFO. The last part is
 * not pedantry: one message group per provider is what keeps two calls to the same provider from
 * overlapping, and a standard queue would accept every message and silently lose that guarantee.
 */
export class SqsQueueCheck implements DependencyCheck {
  readonly name = DEPENDENCY_NAME.QUEUE;

  constructor(
    private readonly client: SQSClient,
    private readonly queueUrl: string,
  ) {}

  /** Reads the queue's FIFO attribute; any failure becomes a down status. */
  async check(): Promise<DependencyStatus> {
    try {
      const result = await this.client.send(
        new GetQueueAttributesCommand({
          QueueUrl: this.queueUrl,
          AttributeNames: [QUEUE_ATTRIBUTE.FIFO_QUEUE],
        }),
      );

      return result.Attributes?.[QUEUE_ATTRIBUTE.FIFO_QUEUE] === ATTRIBUTE_TRUE
        ? { status: DEPENDENCY_STATUS.UP }
        : {
            status: DEPENDENCY_STATUS.DOWN,
            problem: DEPENDENCY_PROBLEM.QUEUE_NOT_FIFO,
            permanent: true,
          };
    } catch (error) {
      const problem = error instanceof Error ? PERMANENT_SQS_ERROR[error.name] : undefined;

      return problem === undefined
        ? {
            status: DEPENDENCY_STATUS.DOWN,
            problem: DEPENDENCY_PROBLEM.UNREACHABLE,
            permanent: false,
          }
        : { status: DEPENDENCY_STATUS.DOWN, problem, permanent: true };
    }
  }
}
