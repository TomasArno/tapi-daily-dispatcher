import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ExecutionStore, ExecutionStatus } from '../../src/dispatch/index.js';
import {
  CALL_OUTCOME_KIND,
  EXECUTION_STATUS,
  Execution,
  RESULT_BODY_KIND,
  SAVE_RESULT_KIND,
  VERDICT,
} from '../../src/dispatch/index.js';
import { HTTP_STATUS, executionIdOf, toRecordId } from '../../src/shared/kernel/index.js';
import { ACME, DAY, FAR, GLOBEX, OTHER_DAY, T0 } from './constants/execution-store.constants.js';
import type { ExecutionStoreHarness, Spec } from './types/execution-store.types.js';

export type { ExecutionStoreHarness, Spec } from './types/execution-store.types.js';

/** Starts a first attempt for a fixture record, as a worker would, and leaves it in progress. */
const inProgress = (spec: Spec): Execution =>
  Execution.startFirstAttempt({
    recordId: toRecordId(spec.id),
    businessDate: spec.date ?? DAY,
    provider: spec.provider ?? ACME,
    now: spec.startedAt ?? T0,
    maxAttempts: 5,
  });

/** A fixture whose first attempt failed with a retryable 503 and waits until `nextAttemptAt`. */
function retryScheduled(spec: Spec & { nextAttemptAt: number }): Execution {
  const execution = inProgress(spec);

  execution.completeAttempt(
    {
      attempt: 1,
      finishedAt: (spec.startedAt ?? T0) + 10,
      outcome: CALL_OUTCOME_KIND.HTTP,
      verdict: VERDICT.RETRYABLE,
      httpStatus: HTTP_STATUS.SERVICE_UNAVAILABLE,
      durationMs: 10,
      result: null,
    },
    { maxAttempts: 5, deadline: FAR, nextAttemptAt: spec.nextAttemptAt },
  );

  return execution;
}

/** A fixture that has ended: either succeeded with a stored result, or expired right after starting. */
function ended(
  spec: Spec,
  status: Extract<
    ExecutionStatus,
    typeof EXECUTION_STATUS.SUCCEEDED | typeof EXECUTION_STATUS.EXPIRED
  >,
): Execution {
  const execution = inProgress(spec);

  if (status === EXECUTION_STATUS.EXPIRED) execution.expire(T0 + 5);
  else {
    execution.completeAttempt(
      {
        attempt: 1,
        finishedAt: T0 + 20,
        outcome: CALL_OUTCOME_KIND.HTTP,
        verdict: VERDICT.SUCCESS,
        httpStatus: HTTP_STATUS.OK,
        durationMs: 20,
        result: {
          httpStatus: HTTP_STATUS.OK,
          body: { kind: RESULT_BODY_KIND.STORED, ref: 'blob://x', sizeBytes: 300_000 },
        },
      },
      { maxAttempts: 5, deadline: FAR, nextAttemptAt: 0 },
    );
  }

  return execution;
}

/** Semantics of spec §8 for ExecutionStore (optimistic concurrency per R13). */
export function executionStoreContract(makeHarness: () => Promise<ExecutionStoreHarness>): void {
  describe('ExecutionStore contract', () => {
    let harness: ExecutionStoreHarness;
    let store: ExecutionStore;

    beforeEach(async () => {
      harness = await makeHarness();
      store = harness.store;
    });
    afterEach(async () => {
      await harness.dispose();
    });

    /** Saves an execution and returns the stored copy, failing the test when the save is stale. */
    async function saved(execution: Execution): Promise<Execution> {
      const result = await store.save(execution);

      if (result.kind !== SAVE_RESULT_KIND.SAVED)
        throw new Error(`expected saved, got ${result.kind}`);

      return result.execution;
    }

    describe('find and save', () => {
      it('returns null for an unknown execution', async () => {
        expect(await store.find(executionIdOf(toRecordId('nope'), DAY))).toBeNull();
      });

      it('saves a new execution at version 1 and finds it back unchanged', async () => {
        const execution = inProgress({ id: 'r1' });
        const result = await saved(execution);

        expect(result.version).toBe(1);
        const found = await store.find(execution.id);

        expect(found?.toSnapshot()).toEqual({ ...execution.toSnapshot(), version: 1 });
      });

      it('round-trips every field of a busy snapshot', async () => {
        const execution = retryScheduled({ id: 'r1', nextAttemptAt: T0 + 1_000 });

        execution.markRetryEnqueued(T0 + 500);
        const first = await saved(execution);

        first.startAttempt({ attempt: 2, now: T0 + 2_000, maxAttempts: 5, provider: GLOBEX });
        first.completeAttempt(
          {
            attempt: 2,
            finishedAt: T0 + 2_500,
            outcome: CALL_OUTCOME_KIND.HTTP,
            verdict: VERDICT.NON_RETRYABLE,
            httpStatus: HTTP_STATUS.UNPROCESSABLE_CONTENT,
            durationMs: 500,
            result: {
              httpStatus: HTTP_STATUS.UNPROCESSABLE_CONTENT,
              body: { kind: RESULT_BODY_KIND.INLINE, text: '{"error":"ñ ✓"}' },
            },
          },
          { maxAttempts: 5, deadline: FAR, nextAttemptAt: 0 },
        );
        const second = await saved(first);

        expect((await store.find(execution.id))?.toSnapshot()).toEqual(second.toSnapshot());
        expect(second.toSnapshot()).toMatchObject({
          version: 2,
          status: 'failed',
          provider: 'globex',
        });
      });

      it('round-trips a stored result reference', async () => {
        const execution = ended({ id: 'r1' }, EXECUTION_STATUS.SUCCEEDED);

        await saved(execution);
        expect((await store.find(execution.id))?.toSnapshot().result).toEqual({
          httpStatus: 200,
          body: { kind: 'stored', ref: 'blob://x', sizeBytes: 300_000 },
        });
      });

      it('round-trips an inline body with NUL characters', async () => {
        const execution = inProgress({ id: 'r1' });
        const result = {
          httpStatus: HTTP_STATUS.OK,
          body: { kind: RESULT_BODY_KIND.INLINE, text: '{"name":"a\u0000b"}\u0000' },
        };

        execution.completeAttempt(
          {
            attempt: 1,
            finishedAt: T0 + 20,
            outcome: CALL_OUTCOME_KIND.HTTP,
            verdict: VERDICT.SUCCESS,
            httpStatus: HTTP_STATUS.OK,
            durationMs: 20,
            result,
          },
          { maxAttempts: 5, deadline: FAR, nextAttemptAt: 0 },
        );
        await saved(execution);
        expect((await store.find(execution.id))?.toSnapshot().result).toEqual(result);
      });

      it('rejects creating an execution that already exists', async () => {
        await saved(inProgress({ id: 'r1' }));
        expect(await store.save(inProgress({ id: 'r1', startedAt: T0 + 1 }))).toEqual({
          kind: 'stale',
        });
        expect(
          (await store.find(executionIdOf(toRecordId('r1'), DAY)))?.lastAttempt?.startedAt,
        ).toBe(T0);
      });

      it('rejects saving over a version that changed since it was read', async () => {
        const original = await saved(retryScheduled({ id: 'r1', nextAttemptAt: T0 }));
        const copyA = await store.find(original.id);
        const copyB = await store.find(original.id);

        if (!copyA || !copyB) throw new Error('missing');

        copyA.markRetryEnqueued(T0 + 1);
        copyB.expire(T0 + 2);
        expect((await store.save(copyA)).kind).toBe('saved');
        expect(await store.save(copyB)).toEqual({ kind: 'stale' });
        expect((await store.find(original.id))?.status).toBe('retry_scheduled');
      });

      it('lets exactly one of several concurrent writers of the same version win', async () => {
        const results = await Promise.all(
          Array.from({ length: 6 }, (_, i) =>
            store.save(inProgress({ id: 'r1', startedAt: T0 + i })),
          ),
        );

        expect(results.filter((r) => r.kind === SAVE_RESULT_KIND.SAVED)).toHaveLength(1);
      });
    });

    describe('listDueRetries', () => {
      it('lists retry_scheduled executions due by now, oldest first, honouring the limit', async () => {
        await saved(retryScheduled({ id: 'late', nextAttemptAt: T0 + 300 }));
        await saved(retryScheduled({ id: 'early', nextAttemptAt: T0 + 100 }));
        await saved(retryScheduled({ id: 'future', nextAttemptAt: T0 + 10_000 }));
        await saved(inProgress({ id: 'running' }));

        const due = await store.listDueRetries({ now: T0 + 1_000, enqueuedBefore: T0, limit: 10 });

        expect(due.map((e) => e.recordId)).toEqual(['early', 'late']);
        const limited = await store.listDueRetries({
          now: T0 + 1_000,
          enqueuedBefore: T0,
          limit: 1,
        });

        expect(limited.map((e) => e.recordId)).toEqual(['early']);
      });

      it('includes a retry due exactly now', async () => {
        await saved(retryScheduled({ id: 'r1', nextAttemptAt: T0 + 100 }));
        expect(
          await store.listDueRetries({ now: T0 + 100, enqueuedBefore: 0, limit: 10 }),
        ).toHaveLength(1);
      });

      it('skips retries enqueued after enqueuedBefore, keeps older or never-enqueued ones', async () => {
        const recent = retryScheduled({ id: 'recent', nextAttemptAt: T0 });

        recent.markRetryEnqueued(T0 + 900);
        const old = retryScheduled({ id: 'old', nextAttemptAt: T0 });

        old.markRetryEnqueued(T0 + 100);
        await saved(recent);
        await saved(old);
        await saved(retryScheduled({ id: 'never', nextAttemptAt: T0 }));

        const due = await store.listDueRetries({
          now: T0 + 1_000,
          enqueuedBefore: T0 + 100,
          limit: 10,
        });

        expect(due.map((e) => e.recordId).sort()).toEqual(['never', 'old']);
      });
    });

    describe('listStuck', () => {
      it('lists in-progress executions whose last attempt started strictly before the bound', async () => {
        await saved(inProgress({ id: 'stuck', startedAt: T0 }));
        await saved(inProgress({ id: 'boundary', startedAt: T0 + 100 }));
        await saved(inProgress({ id: 'fresh', startedAt: T0 + 500 }));
        await saved(retryScheduled({ id: 'waiting', startedAt: T0, nextAttemptAt: T0 }));

        const stuck = await store.listStuck({ startedBefore: T0 + 100, limit: 10 });

        expect(stuck.map((e) => e.recordId)).toEqual(['stuck']);
        expect(await store.listStuck({ startedBefore: T0 + 1_000, limit: 2 })).toHaveLength(2);
      });

      it('uses the start of the latest attempt, not the first', async () => {
        const execution = await saved(
          retryScheduled({ id: 'r1', startedAt: T0, nextAttemptAt: T0 }),
        );

        execution.startAttempt({ attempt: 2, now: T0 + 5_000, maxAttempts: 5, provider: ACME });
        await saved(execution);
        expect(await store.listStuck({ startedBefore: T0 + 1_000, limit: 10 })).toHaveLength(0);
      });
    });

    describe('listOpen', () => {
      it('pages through the non-terminal executions of one date', async () => {
        for (const id of ['a', 'b', 'c', 'd', 'e']) await saved(inProgress({ id }));
        await saved(retryScheduled({ id: 'f', nextAttemptAt: T0 }));
        await saved(ended({ id: 'g' }, EXECUTION_STATUS.SUCCEEDED));
        await saved(inProgress({ id: 'h', date: OTHER_DAY }));

        const seen: string[] = [];
        let cursor: string | null = null;

        for (let guard = 0; guard < 20; guard++) {
          const page = await store.listOpen(DAY, cursor, 2);

          expect(page.items.length).toBeLessThanOrEqual(2);
          seen.push(...page.items.map((e) => e.recordId));
          cursor = page.nextCursor;
          if (cursor === null) break;
        }

        expect(seen.sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
      });
    });

    describe('summarize', () => {
      it('counts executions of one date by status and by provider', async () => {
        await saved(inProgress({ id: 'a' }));
        await saved(ended({ id: 'b' }, EXECUTION_STATUS.SUCCEEDED));
        await saved(ended({ id: 'c', provider: GLOBEX }, EXECUTION_STATUS.EXPIRED));
        await saved(inProgress({ id: 'd', date: OTHER_DAY }));

        const summary = await store.summarize(DAY);

        expect(summary.total).toBe(3);
        expect(summary.byStatus).toEqual({
          in_progress: 1,
          retry_scheduled: 0,
          succeeded: 1,
          failed: 0,
          exhausted: 0,
          expired: 1,
          cancelled: 0,
        });
        const byProvider = Object.fromEntries(
          summary.byProvider.map((p) => [p.provider, p.counts]),
        );

        expect(byProvider).toMatchObject({
          acme: { in_progress: 1, succeeded: 1, expired: 0 },
          globex: { expired: 1, in_progress: 0 },
        });
      });

      it('returns zeros for a date without executions', async () => {
        const summary = await store.summarize(DAY);

        expect(summary.total).toBe(0);
        expect(summary.byProvider).toEqual([]);
        expect(Object.values(summary.byStatus).every((n) => n === 0)).toBe(true);
      });
    });

    describe('findExistingRecordIds', () => {
      it('returns the subset of ids that have an execution on that date', async () => {
        await saved(inProgress({ id: 'a' }));
        await saved(inProgress({ id: 'b', date: OTHER_DAY }));
        const ids = ['a', 'b', 'c'].map(toRecordId);

        expect([...(await store.findExistingRecordIds(DAY, ids))]).toEqual(['a']);
        expect((await store.findExistingRecordIds(DAY, [])).size).toBe(0);
      });
    });
  });
}
