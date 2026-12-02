import { METRIC, describeError } from '../../../shared/kernel/index.js';
import { deliveryLogFields } from '../../domain/execution-message.js';
import { DISPOSITION_KIND } from '../constants/port-results.constants.js';
import type { Delivery } from '../ports/execution-inbox.js';
import type { DrainInboxDeps } from './types/drain-inbox.types.js';

/** Spec §7.3: one receive, every delivery processed in parallel, disposition applied. */
export class DrainInbox {
  constructor(private readonly deps: DrainInboxDeps) {}

  /** Receives one batch, processes it and returns how many deliveries it contained. */
  async runOnce(): Promise<number> {
    const { maxMessages, waitMs } = this.deps.options;
    const deliveries = await this.deps.inbox.receive(maxMessages, waitMs);

    await Promise.all(deliveries.map((delivery) => this.handle(delivery)));

    return deliveries.length;
  }

  /** Processes one delivery and applies its disposition; a failure leaves it unacked to be redelivered. */
  private async handle(delivery: Delivery): Promise<void> {
    const { message } = delivery;
    const log = deliveryLogFields(message, delivery.deliveryCount);

    try {
      const disposition = await this.deps.processor.execute(delivery);

      switch (disposition.kind) {
        case DISPOSITION_KIND.ACK:
          await this.deps.inbox.ack(delivery);

          return;
        case DISPOSITION_KIND.HOLD:
          await this.deps.inbox.hold(delivery, disposition.forMs);

          return;
      }
    } catch (error) {
      // No ack: the message becomes visible again and redelivery recovers the attempt.
      this.deps.metrics.increment(METRIC.DISPATCH_PROCESSING_FAILED, {
        provider: message.provider,
      });
      this.deps.logger.error('processing failed', { ...log, ...describeError(error) });
    }
  }
}
