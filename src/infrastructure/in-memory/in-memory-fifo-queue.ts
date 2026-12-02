import type {
  Delivery,
  ExecutionInbox,
  ExecutionMessage,
  ExecutionQueue,
  QueuedMessage,
} from '../../dispatch/index.js';
import type { Clock } from '../../shared/kernel/index.js';
import type {
  InMemoryFifoQueueOptions,
  StoredMessage,
} from './types/in-memory-fifo-queue.types.js';

/**
 * Reproduces the SQS FIFO semantics the design relies on, driven only by the injected clock:
 * per-group order and blocking while a message of the group is in flight, visibility timeout,
 * receive count, a deduplication window counted from the first send (deleting does not reset
 * it), dead-lettering on the receive after `maxReceiveCount`, and hold = change visibility.
 * Stricter than SQS in one way: one receive returns at most one message per group.
 */
export class InMemoryFifoQueue implements ExecutionQueue, ExecutionInbox {
  private readonly clock: Clock;
  private readonly visibilityTimeoutMs: number;
  private readonly maxReceiveCount: number;
  private readonly dedupWindowMs: number;
  private readonly groups = new Map<string, StoredMessage[]>();
  private readonly dedupSentAt = new Map<string, number>();
  private readonly deadLetterQueue: ExecutionMessage[] = [];
  private seq = 0;
  private receipts = 0;

  constructor(options: InMemoryFifoQueueOptions) {
    this.clock = options.clock;
    this.visibilityTimeoutMs = options.visibilityTimeoutMs ?? 180_000;
    this.maxReceiveCount = options.maxReceiveCount ?? 10;
    this.dedupWindowMs = options.dedupWindowMs ?? 300_000;
  }

  /** Appends each message to its group unless its dedup key was sent within the window. */
  enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    const now = this.clock.now();

    for (const queued of messages) {
      const sentAt = this.dedupSentAt.get(queued.dedupKey);

      if (sentAt !== undefined && now - sentAt < this.dedupWindowMs) continue;

      this.dedupSentAt.set(queued.dedupKey, now);
      const group = this.groups.get(queued.groupKey) ?? [];

      group.push({
        seq: this.seq++,
        message: queued.message,
        receiveCount: 0,
        invisibleUntil: 0,
        receipt: null,
      });
      this.groups.set(queued.groupKey, group);
    }

    return Promise.resolve();
  }

  /** Never waits: with virtual time there is nothing to long-poll for. */
  receive(maxMessages: number): Promise<readonly Delivery[]> {
    const now = this.clock.now();
    const deliveries: Delivery[] = [];

    for (const [groupKey, group] of this.groupsByAge()) {
      if (deliveries.length >= maxMessages) break;

      const head = this.visibleHead(groupKey, group, now);

      if (head === null) continue;

      head.receiveCount += 1;
      head.invisibleUntil = now + this.visibilityTimeoutMs;
      head.receipt = `r-${++this.receipts}`;
      deliveries.push({
        message: head.message,
        deliveryCount: head.receiveCount,
        receipt: head.receipt,
      });
    }

    return Promise.resolve(deliveries);
  }

  /** Removes the message for good, as an SQS delete; a stale receipt is ignored. */
  ack(delivery: Delivery): Promise<void> {
    const found = this.findByReceipt(delivery.receipt, false);

    if (found) {
      found.group.splice(found.group.indexOf(found.stored), 1);
      if (found.group.length === 0) this.groups.delete(found.groupKey);
    }

    return Promise.resolve();
  }

  /** Makes the message invisible for `forMs` more; ignored once the receipt is stale. */
  hold(delivery: Delivery, forMs: number): Promise<void> {
    const found = this.findByReceipt(delivery.receipt, true);

    if (found) found.stored.invisibleUntil = this.clock.now() + Math.max(0, forMs);

    return Promise.resolve();
  }

  /** Messages that exceeded `maxReceiveCount`, in the order they were moved. */
  deadLetters(): readonly ExecutionMessage[] {
    return [...this.deadLetterQueue];
  }

  /** Messages not yet acked or dead-lettered, in flight or not. */
  pendingCount(): number {
    return [...this.groups.values()].reduce((total, group) => total + group.length, 0);
  }

  /** Groups ordered by the sequence number of their head, so older groups are served first. */
  private groupsByAge(): [string, StoredMessage[]][] {
    return [...this.groups.entries()].sort(([, a], [, b]) => (a[0]?.seq ?? 0) - (b[0]?.seq ?? 0));
  }

  /** The head is the only candidate of a group; null while it is in flight. */
  private visibleHead(groupKey: string, group: StoredMessage[], now: number): StoredMessage | null {
    for (;;) {
      const head = group[0];

      if (head === undefined) {
        this.groups.delete(groupKey);

        return null;
      }

      if (head.invisibleUntil > now) return null;
      if (head.receiveCount < this.maxReceiveCount) return head;

      group.shift();
      this.deadLetterQueue.push(head.message);
    }
  }

  /**
   * Like SQS, a receipt stops working once the message is received again; changing visibility
   * additionally requires the message to still be in flight.
   */
  private findByReceipt(receipt: string, requireInFlight: boolean) {
    for (const [groupKey, group] of this.groups) {
      const stored = group.find((candidate) => candidate.receipt === receipt);

      if (stored === undefined) continue;
      if (requireInFlight && stored.invisibleUntil <= this.clock.now()) return null;

      return { groupKey, group, stored };
    }

    return null;
  }
}
