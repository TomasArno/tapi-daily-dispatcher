import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Delivery } from '../../src/dispatch/index.js';
import { queuedMessageOf } from '../../src/dispatch/index.js';
import type { ExecutionQueueHarness } from './types/execution-queue.types.js';
import type { ExecutionMessage, QueuedMessage } from '../../src/dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../src/shared/kernel/index.js';

export type { ExecutionQueueHarness } from './types/execution-queue.types.js';

/** Builds the execution message for a record of the test business day. */
const msg = (recordId: string, provider = 'acme', attempt = 1): ExecutionMessage => ({
  recordId: toRecordId(recordId),
  provider: toProviderId(provider),
  businessDate: toBusinessDate('2026-11-30'),
  attempt,
});

/** Wraps `msg` in the form the queue accepts, with its dedup key. */
const queued = (recordId: string, provider = 'acme'): QueuedMessage =>
  queuedMessageOf(msg(recordId, provider));

/** Semantics of spec §8 / §9 for ExecutionQueue + ExecutionInbox (SQS FIFO as used here). */
export function executionQueueContract(makeHarness: () => Promise<ExecutionQueueHarness>): void {
  describe('ExecutionQueue / ExecutionInbox contract', () => {
    let h: ExecutionQueueHarness;
    /** Receives with the harness's real wait, for calls that expect messages. */
    const receive = (max = 10) => h.inbox.receive(max, h.receiveWaitMs);
    /** Receives without waiting, to assert that nothing is visible. */
    const receiveNow = (max = 10) => h.inbox.receive(max, 0);
    /** Record ids of the given deliveries, in order. */
    const ids = (deliveries: readonly Delivery[]) => deliveries.map((d) => d.message.recordId);

    beforeEach(async () => {
      h = await makeHarness();
    });
    afterEach(async () => {
      await h.dispose();
    });

    it('delivers an enqueued message intact with deliveryCount 1', async () => {
      await h.queue.enqueue([queued('a')]);
      const [delivery] = await receive();

      expect(delivery?.message).toEqual(msg('a'));
      expect(delivery?.deliveryCount).toBe(1);
      expect(typeof delivery?.receipt).toBe('string');
    });

    it('does not deliver a message again while it is in flight', async () => {
      await h.queue.enqueue([queued('a')]);
      await receive();
      expect(await receiveNow()).toEqual([]);
    });

    it('redelivers an unacked message after the visibility timeout, counting receives', async () => {
      await h.queue.enqueue([queued('a')]);
      await receive();
      await h.advance(h.visibilityTimeoutMs + h.settleMs);
      const [again] = await receive();

      expect(again?.message).toEqual(msg('a'));
      expect(again?.deliveryCount).toBe(2);
    });

    it('deletes an acked message for good', async () => {
      await h.queue.enqueue([queued('a')]);
      const [delivery] = await receive();

      if (delivery) await h.inbox.ack(delivery);

      await h.advance(h.visibilityTimeoutMs + h.settleMs);
      expect(await receiveNow()).toEqual([]);
    });

    it('keeps order within a group and blocks the group while its head is in flight', async () => {
      await h.queue.enqueue([queued('a1'), queued('a2')]);
      const [first] = await receive(1);

      expect(first?.message.recordId).toBe('a1');
      expect(await receiveNow()).toEqual([]);
      if (first) await h.inbox.ack(first);

      const [second] = await receive();

      expect(second?.message.recordId).toBe('a2');
    });

    it('does not block other groups', async () => {
      await h.queue.enqueue([queued('a1', 'acme'), queued('a2', 'acme'), queued('b1', 'globex')]);
      const first = await receive(1);
      const rest = await receive();
      const delivered = [...ids(first), ...ids(rest)];

      expect(delivered).toContain('b1');
      expect(delivered).toContain('a1');
      expect(delivered).not.toContain('a2');
    });

    it('drops a duplicate dedupKey sent within the window, even after the first was acked', async () => {
      await h.queue.enqueue([queued('a'), queued('a')]);
      const [delivery] = await receive();

      expect(await receiveNow()).toEqual([]);
      if (delivery) await h.inbox.ack(delivery);

      await h.queue.enqueue([queued('a')]);
      expect(await receiveNow()).toEqual([]);
    });

    it('treats different dedupKeys as different messages', async () => {
      await h.queue.enqueue([
        queuedMessageOf(msg('a', 'acme', 1)),
        queuedMessageOf(msg('a', 'globex', 1)),
      ]);
      const delivered = [...(await receive()), ...(await receive())];

      expect(delivered.map((d) => d.message.provider).sort()).toEqual(['acme', 'globex']);
    });

    it('accepts a duplicate again once the dedup window has passed', async ({ skip }) => {
      if (h.dedupWindowMs === null) skip();

      await h.queue.enqueue([queued('a')]);
      const [delivery] = await receive();

      if (delivery) await h.inbox.ack(delivery);

      await h.advance((h.dedupWindowMs ?? 0) + h.settleMs);
      await h.queue.enqueue([queued('a')]);
      expect(ids(await receive())).toEqual(['a']);
    });

    it('hold keeps the message invisible, blocking its group, for the given time', async () => {
      await h.queue.enqueue([queued('a1'), queued('a2')]);
      const [delivery] = await receive(1);

      if (delivery) await h.inbox.hold(delivery, h.holdMs);

      expect(await receiveNow()).toEqual([]);
      await h.advance(h.holdMs + h.settleMs);
      const [again] = await receive(1);

      expect(again?.message.recordId).toBe('a1');
      expect(again?.deliveryCount).toBe(2);
    });

    it('hold of 0 makes the message visible again at once', async () => {
      await h.queue.enqueue([queued('a')]);
      const [delivery] = await receive();

      if (delivery) await h.inbox.hold(delivery, 0);

      const [again] = await receive();

      expect(again?.deliveryCount).toBe(2);
    });

    it('moves a message to the dead-letter queue after maxReceiveCount receives', async () => {
      await h.queue.enqueue([queued('a')]);

      for (let i = 1; i <= h.maxReceiveCount; i++) {
        const [delivery] = await receive();

        expect(delivery?.deliveryCount).toBe(i);
        if (delivery) await h.inbox.hold(delivery, 0);
      }

      expect(await receiveNow()).toEqual([]);
      expect(await h.deadLetters()).toEqual([msg('a')]);
    });

    it('accepts more messages in one call than a service batch holds', async () => {
      const many = Array.from({ length: 25 }, (_, i) => queued(`m${i}`, `p${i}`));

      await h.queue.enqueue(many);
      const seen = new Set<string>();

      for (let round = 0; round < 10 && seen.size < 25; round++) {
        for (const delivery of await receive()) {
          seen.add(delivery.message.recordId);
          await h.inbox.ack(delivery);
        }
      }

      expect(seen.size).toBe(25);
    });
  });
}
