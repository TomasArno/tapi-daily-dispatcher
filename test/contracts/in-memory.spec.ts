import { describe } from 'vitest';
import { CALL_OUTCOME_KIND } from '../../src/dispatch/index.js';
import type { CallOutcome } from '../../src/dispatch/index.js';
import {
  CapturingLogger,
  CapturingMetrics,
  FakeClock,
  FakeInternalApiClient,
  InMemoryExecutionStore,
  InMemoryFifoQueue,
  InMemoryPayloadStore,
  InMemoryPlannerStateStore,
  InMemoryProviderHealthStore,
  InMemoryProviderLeaseStore,
  InMemoryQueryCatalog,
  SeededRandom,
} from '../../src/infrastructure/in-memory/index.js';
import { HTTP_STATUS, toRecordId } from '../../src/shared/kernel/index.js';
import { ENDPOINT_REJECTION } from '../../src/infrastructure/http/index.js';
import { executionQueueContract } from './execution-queue.contract.js';
import { executionStoreContract } from './execution-store.contract.js';
import { SCRIPTED_RESPONSE_KIND } from './constants/internal-api-client.constants.js';
import type { ScriptedResponse } from './internal-api-client.contract.js';
import { internalApiClientContract } from './internal-api-client.contract.js';
import { clockContract, observabilityContract, randomContract } from './kernel-ports.contract.js';
import { payloadStoreContract } from './payload-store.contract.js';
import { plannerStateStoreContract } from './planner-state-store.contract.js';
import { providerHealthStoreContract } from './provider-health-store.contract.js';
import { providerLeaseStoreContract } from './provider-lease-store.contract.js';
import { queryCatalogContract } from './query-catalog.contract.js';

const noop = (): Promise<void> => Promise.resolve();
const T0 = 1_764_460_800_000;

describe('in-memory adapters', () => {
  queryCatalogContract(() => {
    const catalog = new InMemoryQueryCatalog();

    return Promise.resolve({
      catalog,
      idFor: (n) => toRecordId(String(n)),
      seed: (records) => {
        for (const record of records) catalog.upsert(record);

        return Promise.resolve();
      },
      seedRows: (rows) => {
        for (const row of rows) catalog.upsertRow(row);

        return Promise.resolve();
      },
      dispose: noop,
    });
  });

  plannerStateStoreContract(() =>
    Promise.resolve({ store: new InMemoryPlannerStateStore(), dispose: noop }),
  );

  executionStoreContract(() =>
    Promise.resolve({ store: new InMemoryExecutionStore(), dispose: noop }),
  );

  providerLeaseStoreContract(() => {
    const clock = new FakeClock(T0);

    return Promise.resolve({
      leases: new InMemoryProviderLeaseStore(clock),
      ttlMs: 45_000,
      settleMs: 0,
      advance: (ms) => {
        clock.advance(ms);

        return Promise.resolve();
      },
      dispose: noop,
    });
  });

  providerHealthStoreContract(() =>
    Promise.resolve({ store: new InMemoryProviderHealthStore(), dispose: noop }),
  );

  payloadStoreContract(() => Promise.resolve({ store: new InMemoryPayloadStore(), dispose: noop }));

  executionQueueContract(() => {
    const clock = new FakeClock(T0);
    const queue = new InMemoryFifoQueue({ clock, visibilityTimeoutMs: 30_000, maxReceiveCount: 4 });

    return Promise.resolve({
      queue,
      inbox: queue,
      visibilityTimeoutMs: 30_000,
      maxReceiveCount: 4,
      holdMs: 5_000,
      settleMs: 0,
      receiveWaitMs: 0,
      dedupWindowMs: 300_000,
      advance: (ms) => {
        clock.advance(ms);

        return Promise.resolve();
      },
      deadLetters: () => Promise.resolve(queue.deadLetters()),
      dispose: noop,
    });
  });

  internalApiClientContract(() => {
    const clock = new FakeClock(T0);
    const foreignEndpoint = 'https://elsewhere.example/v1/q';
    const client = new FakeInternalApiClient({
      clock,
      defaultResponse: (request) =>
        request.endpoint === foreignEndpoint
          ? {
              outcome: {
                kind: CALL_OUTCOME_KIND.INVALID_REQUEST,
                reason: ENDPOINT_REJECTION.OUTSIDE_ORIGIN,
              },
            }
          : {
              outcome: {
                kind: CALL_OUTCOME_KIND.HTTP,
                status: HTTP_STATUS.OK,
                body: '',
                durationMs: 0,
              },
            },
    });

    const toOutcome = (response: ScriptedResponse): CallOutcome => {
      switch (response.kind) {
        case SCRIPTED_RESPONSE_KIND.STATUS:
          return response.retryAfterSeconds === undefined
            ? {
                kind: CALL_OUTCOME_KIND.HTTP,
                status: response.status,
                body: response.body,
                durationMs: 1,
              }
            : {
                kind: CALL_OUTCOME_KIND.HTTP,
                status: response.status,
                body: response.body,
                durationMs: 1,
                retryAfterMs: response.retryAfterSeconds * 1_000,
              };
        case SCRIPTED_RESPONSE_KIND.HANG:
          return { kind: CALL_OUTCOME_KIND.TIMEOUT, durationMs: 1_000 };
        case SCRIPTED_RESPONSE_KIND.DROP:
          return {
            kind: CALL_OUTCOME_KIND.NETWORK_ERROR,
            durationMs: 1,
            reason: 'connection reset',
          };
      }
    };

    return Promise.resolve({
      client,
      respond: (provider, response) => {
        client.scriptForProvider(provider, { outcome: toOutcome(response) });

        return Promise.resolve();
      },
      validEndpoint: '/v1/q',
      foreignEndpoint,
      timeoutMs: 1_000,
      dispose: noop,
    });
  });

  clockContract(() => new FakeClock(T0));
  randomContract(() => new SeededRandom(7));
  observabilityContract(
    () => new CapturingLogger(),
    () => new CapturingMetrics(),
  );
});
