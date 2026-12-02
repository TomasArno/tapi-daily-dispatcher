import type {
  Delivery,
  DueRetriesQuery,
  ExecutionMessage,
  ExecutionStore,
  ExecutionSummary,
  ProviderLease,
  ProviderLeaseStore,
  QueuedMessage,
  SaveExecutionResult,
  StuckQuery,
} from '../../src/dispatch/index.js';
import { Execution } from '../../src/dispatch/index.js';
import type {
  BusinessDate,
  Clock,
  ExecutionId,
  Page,
  ProviderId,
  RecordId,
} from '../../src/shared/kernel/index.js';
import type { SimQueue, Stored } from './types/sabotage.types.js';

/*
 * Deliberately broken adapters. They exist only so the checkers can be shown to fail. A green
 * checker that has never been red proves nothing.
 */

/** Has no group blocking and no deduplication, so every visible message is deliverable at once. */
export class UnorderedQueue implements SimQueue {
  private readonly messages: Stored[] = [];
  private receipts = 0;

  constructor(
    private readonly clock: Clock,
    private readonly visibilityTimeoutMs: number,
  ) {}

  /** Appends every message, ignoring its group and dedup key. */
  enqueue(messages: readonly QueuedMessage[]): Promise<void> {
    this.messages.push(
      ...messages.map((queued): Stored => ({
        message: queued.message,
        receiveCount: 0,
        invisibleUntil: 0,
        receipt: null,
      })),
    );

    return Promise.resolve();
  }

  /** Delivers up to `maxMessages` visible messages in arrival order, whatever their group. */
  receive(maxMessages: number): Promise<readonly Delivery[]> {
    const now = this.clock.now();
    const deliveries: Delivery[] = [];

    for (const stored of this.messages) {
      if (deliveries.length >= maxMessages) break;
      if (stored.invisibleUntil > now) continue;

      stored.receiveCount += 1;
      stored.invisibleUntil = now + this.visibilityTimeoutMs;
      stored.receipt = `u-${++this.receipts}`;
      deliveries.push({
        message: stored.message,
        deliveryCount: stored.receiveCount,
        receipt: stored.receipt,
      });
    }

    return Promise.resolve(deliveries);
  }

  /** Removes the message the receipt belongs to. */
  ack(delivery: Delivery): Promise<void> {
    const index = this.messages.findIndex((stored) => stored.receipt === delivery.receipt);

    if (index >= 0) this.messages.splice(index, 1);

    return Promise.resolve();
  }

  /** Keeps the message invisible for `forMs` from now. */
  hold(delivery: Delivery, forMs: number): Promise<void> {
    const stored = this.messages.find((candidate) => candidate.receipt === delivery.receipt);

    if (stored) stored.invisibleUntil = this.clock.now() + Math.max(0, forMs);

    return Promise.resolve();
  }

  /** Never dead-letters: messages are redelivered forever. */
  deadLetters(): readonly ExecutionMessage[] {
    return [];
  }

  /** Every message not yet acked. */
  pendingCount(): number {
    return this.messages.length;
  }
}

/** Grants every acquisition. The second barrier of I1 is gone. */
export class AlwaysGrantLeaseStore implements ProviderLeaseStore {
  constructor(private readonly clock: Clock) {}

  /** Grants the lease whatever its current owner. */
  acquire(provider: ProviderId, owner: string, ttlMs: number): Promise<ProviderLease | null> {
    const now = this.clock.now();

    return Promise.resolve({ provider, owner, acquiredAt: now, expiresAt: now + ttlMs });
  }

  /** Releases nothing: nothing was ever held. */
  release(): Promise<void> {
    return Promise.resolve();
  }

  /** Reports no lease: none is ever tracked. */
  current(): Promise<ProviderLease | null> {
    return Promise.resolve(null);
  }
}

/** Forwards every ExecutionStore operation; subclasses override what they break or observe. */
export class DelegatingExecutionStore implements ExecutionStore {
  constructor(protected readonly inner: ExecutionStore) {}

  /** Forwards to the inner store. */
  find(id: ExecutionId): Promise<Execution | null> {
    return this.inner.find(id);
  }

  /** Forwards to the inner store. */
  save(execution: Execution): Promise<SaveExecutionResult> {
    return this.inner.save(execution);
  }

  /** Forwards to the inner store. */
  listDueRetries(query: DueRetriesQuery): Promise<readonly Execution[]> {
    return this.inner.listDueRetries(query);
  }

  /** Forwards to the inner store. */
  listStuck(query: StuckQuery): Promise<readonly Execution[]> {
    return this.inner.listStuck(query);
  }

  /** Forwards to the inner store. */
  listOpen(date: BusinessDate, cursor: string | null, limit: number): Promise<Page<Execution>> {
    return this.inner.listOpen(date, cursor, limit);
  }

  /** Forwards to the inner store. */
  summarize(date: BusinessDate): Promise<ExecutionSummary> {
    return this.inner.summarize(date);
  }

  /** Forwards to the inner store. */
  findExistingRecordIds(
    date: BusinessDate,
    recordIds: readonly RecordId[],
  ): Promise<ReadonlySet<RecordId>> {
    return this.inner.findExistingRecordIds(date, recordIds);
  }
}

/** Last write wins. It re-stamps every save with the stored version, so none is ever stale. */
export class VersionBlindStore extends DelegatingExecutionStore {
  /** Saves over the stored version, so the write always wins. */
  override async save(execution: Execution): Promise<SaveExecutionResult> {
    const stored = await this.inner.find(execution.id);
    const snapshot = { ...execution.toSnapshot(), version: stored?.version ?? 0 };

    return this.inner.save(Execution.fromSnapshot(snapshot));
  }
}

/** Hides open executions from `listOpen`, so reconciliation expires nothing. */
export class OpenBlindStore extends DelegatingExecutionStore {
  /** Answers an empty page whatever is open. */
  override listOpen(): Promise<Page<Execution>> {
    return Promise.resolve({ items: [], nextCursor: null });
  }
}

/** A lagging read replica, in which finished executions are invisible to `find`. */
export class TerminalBlindStore extends DelegatingExecutionStore {
  /** Finds only executions that are not finished. */
  override async find(id: ExecutionId): Promise<Execution | null> {
    const found = await this.inner.find(id);

    return found?.isTerminal ? null : found;
  }
}
