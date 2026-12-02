import { METRIC, describeError } from '../../../shared/kernel/index.js';
import { deliveryLogFields } from '../../domain/execution-message.js';
import { DISPOSITION_KIND } from '../constants/port-results.constants.js';
import { MESSAGES_PER_RECEIVE } from './constants/drain-inbox.constants.js';
import type { Delivery } from '../ports/execution-inbox.js';
import type { DrainInboxDeps } from './types/drain-inbox.types.js';

/**
 * Spec §7.3: one step of a worker lane. It receives one message, processes it and applies its
 * disposition. A worker runs several lanes and each goes at its own pace, so a slow call keeps
 * only its own lane busy.
 */
export class DrainInbox {
  constructor(private readonly deps: DrainInboxDeps) {}

  /** Takes the next message, if there is one, and settles it. Returns how many it handled. */
  async runOnce(): Promise<number> {
    const deliveries = await this.deps.inbox.receive(
      MESSAGES_PER_RECEIVE,
      this.deps.options.waitMs,
    );

    for (const delivery of deliveries) await this.handle(delivery);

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
