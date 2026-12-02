import type { ExecutionMessage } from '../../domain/types/execution-message.types.js';
import type { DISPOSITION_KIND } from '../constants/port-results.constants.js';

/** One received message together with what the queue knows about this particular receipt. */
export interface Delivery {
  readonly message: ExecutionMessage;
  /** How many times this message has been received, this delivery included (≥ 1). */
  readonly deliveryCount: number;
  /** Opaque handle of this particular receipt; ack/hold with a stale one are no-ops. */
  readonly receipt: string;
}

/** `ack` deletes the message; `hold` leaves it invisible, which blocks its whole group. */
export type Disposition =
  | { readonly kind: typeof DISPOSITION_KIND.ACK }
  | { readonly kind: typeof DISPOSITION_KIND.HOLD; readonly forMs: number };

/**
 * Consumer side of the dispatch queue. While a message of a group is in flight (received and
 * neither acked nor visible again) no other message of that group is delivered. A message not
 * acked becomes visible again after the visibility timeout; after `maxReceiveCount` receives it
 * goes to the dead-letter queue.
 */
export interface ExecutionInbox {
  /** Long-polls for up to `maxMessages` deliveries, waiting at most `waitMs` for the first. */
  receive(maxMessages: number, waitMs: number): Promise<readonly Delivery[]>;
  /** Deletes the message: its work is done or deliberately dropped. */
  ack(delivery: Delivery): Promise<void>;
  /** Keeps the message invisible for `forMs`, so it is redelivered later and blocks its group. */
  hold(delivery: Delivery, forMs: number): Promise<void>;
}
