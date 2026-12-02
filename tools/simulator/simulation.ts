import type { QueryRecord } from '../../src/catalog/index.js';
import type {
  DispatchPolicy,
  ExecutionStore,
  ProviderHealthStore,
  ProviderLeaseStore,
} from '../../src/dispatch/index.js';
import {
  DEFAULT_DISPATCH_POLICY,
  DrainInbox,
  ProcessExecution,
  PumpDueRetries,
  RecoverStuckExecutions,
  validateDispatchPolicy,
} from '../../src/dispatch/index.js';
import {
  InMemoryExecutionStore,
  InMemoryFifoQueue,
  InMemoryPayloadStore,
  InMemoryPlannerStateStore,
  InMemoryProviderHealthStore,
  InMemoryProviderLeaseStore,
  InMemoryQueryCatalog,
} from '../../src/infrastructure/in-memory/index.js';
import { PlanDueSlots } from '../../src/planning/index.js';
import { ReconcileDay } from '../../src/reconciliation/index.js';
import type {
  BusinessCalendar,
  BusinessDate,
  ProviderId,
  RecordId,
} from '../../src/shared/kernel/index.js';
import {
  AppError,
  ERROR_CODE,
  businessCalendar,
  businessDateOfEpochDay,
  epochDayOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../src/shared/kernel/index.js';
import { OUTAGE_MODE } from './constants/scenario.constants.js';
import type { ActiveWindow, ProviderSetup } from './types/api.types.js';
import { SimulatedApi } from './api.js';
import { ObservedExecutionStore, Observations } from './observe.js';
import { apportion, hash01, streamOf, zipfWeights } from './rng.js';
import type { SimQueue } from './types/sabotage.types.js';
import {
  AlwaysGrantLeaseStore,
  OpenBlindStore,
  TerminalBlindStore,
  UnorderedQueue,
  VersionBlindStore,
} from './sabotage.js';
import type {
  DayWindow,
  OutageWindow,
  ProviderProfile,
  Sabotage,
  Scenario,
} from './types/scenario.types.js';
import { Doorbell, VirtualScheduler } from './scheduler.js';
import { IDLE_WAIT_MS, MAX_RECEIVE_COUNT } from './constants/simulation.constants.js';
import type { ProviderInfo, SimulationResult } from './types/simulation.types.js';
import { TallyLogger, TallyMetrics } from './telemetry.js';
import { MINUTE } from './constants/time.constants.js';
import type { InjectionContext } from './types/worker-ports.types.js';
import {
  FaultCounters,
  RingingQueue,
  WorkerApiClient,
  WorkerContext,
  WorkerInbox,
  guarded,
} from './worker-ports.js';
import { SKEW_KIND } from '../../src/shared/kernel/index.js';

/** Records with providers assigned by the scenario's skew; provider 0 is the largest. */
export function generateCatalog(scenario: Scenario): {
  records: QueryRecord[];
  providers: ProviderInfo[];
} {
  const weights =
    scenario.skew.kind === SKEW_KIND.ZIPF
      ? zipfWeights(scenario.providers, scenario.skew.exponent)
      : Array.from({ length: scenario.providers }, () => 1);
  const counts = apportion(scenario.records, weights);
  const width = String(scenario.providers - 1).length;
  const providers = counts.map((records, index): ProviderInfo => ({
    id: toProviderId(`prov-${String(index).padStart(Math.max(2, width), '0')}`),
    index,
    records,
    latencyScale: scenario.latencySpread ** (2 * hash01(scenario.seed, 'latency', index) - 1),
  }));
  const owners = counts.flatMap((count, index) => Array.from({ length: count }, () => index));
  const shuffle = streamOf(scenario.seed, 'catalog');

  for (let i = owners.length - 1; i > 0; i--) {
    const j = Math.floor(shuffle.next() * (i + 1));
    const a = owners[i] ?? 0;

    owners[i] = owners[j] ?? 0;
    owners[j] = a;
  }

  const idWidth = Math.max(6, String(scenario.records).length);
  const records = owners.map((owner, i): QueryRecord => {
    const id = `rec-${String(i).padStart(idWidth, '0')}`;

    return {
      id: toRecordId(id),
      provider: providers[owner]?.id ?? toProviderId('prov-00'),
      endpoint: `/v1/query/${id}`,
      body: `{"n":${i}}`,
    };
  });

  return { records, providers };
}

/** The consecutive business dates the scenario simulates, from its start date. */
export function datesOf(scenario: Scenario): BusinessDate[] {
  const first = epochDayOf(toBusinessDate(scenario.startDate));

  return Array.from({ length: scenario.days }, (_, i) => businessDateOfEpochDay(first + i));
}

/** Resolves a day-relative window to absolute virtual time. */
function absolute<W extends DayWindow>(
  window: W,
  dates: readonly BusinessDate[],
  calendar: BusinessCalendar,
): ActiveWindow<W> | null {
  const date = dates[window.day];

  if (date === undefined) return null;

  const from = calendar.startOf(date) + window.startMinute * MINUTE;

  return { from, until: from + window.durationMinutes * MINUTE, window };
}

/** The scenario's policy over the defaults, validated: an invalid one aborts the run. */
function effectivePolicy(scenario: Scenario): DispatchPolicy {
  const policy: DispatchPolicy = { ...DEFAULT_DISPATCH_POLICY, ...scenario.policy };
  const checked = validateDispatchPolicy(policy);

  if (!checked.ok)
    throw new AppError(ERROR_CODE.INVALID_DISPATCH_POLICY, { problems: checked.error });

  return policy;
}

/**
 * The outages of provider 0 around every day boundary, when the scenario asks for a rollover
 * backlog: executions are still pending when the next business day begins.
 */
function rolloverOutages(
  backlog: { minutesBeforeEnd: number; minutesAfterStart: number } | null,
  dates: readonly BusinessDate[],
): OutageWindow[] {
  if (backlog === null) return [];

  const { minutesBeforeEnd, minutesAfterStart } = backlog;

  return dates.map((_, day) => ({
    day,
    provider: 0,
    mode: OUTAGE_MODE.UNAVAILABLE,
    startMinute: 1440 - minutesBeforeEnd,
    durationMinutes: minutesBeforeEnd + minutesAfterStart,
  }));
}

/** Resolves each window to absolute time, dropping those whose day is outside the run. */
function activeWindows<W extends DayWindow>(
  windows: readonly W[],
  dates: readonly BusinessDate[],
  calendar: BusinessCalendar,
): ActiveWindow<W>[] {
  return windows.map((w) => absolute(w, dates, calendar)).filter((w) => w !== null);
}

/** What the API needs to know about each provider: its profile, latency scale and windows. */
function providerSetups(
  scenario: Scenario,
  providers: readonly ProviderInfo[],
  outages: readonly OutageWindow[],
  dates: readonly BusinessDate[],
  calendar: BusinessCalendar,
): Map<ProviderId, ProviderSetup> {
  return new Map(
    providers.map((provider): [ProviderId, ProviderSetup] => {
      const override = scenario.providerOverrides.find((o) => o.provider === provider.index);
      const profile: ProviderProfile = { ...scenario.profile, ...override?.profile };
      /** The windows that target this provider. */
      const ofProvider = <W extends { provider: number }>(windows: readonly W[]): W[] =>
        windows.filter((w) => w.provider === provider.index);

      return [
        provider.id,
        {
          profile,
          latencyScale: provider.latencyScale,
          outages: activeWindows(ofProvider(outages), dates, calendar),
          throttles: activeWindows(ofProvider(scenario.faults.throttles), dates, calendar),
        },
      ];
    }),
  );
}

/** The real execution store wrapped in whichever sabotages the scenario switches on. */
function sabotagedStore(sabotage: Sabotage): ExecutionStore {
  const versioned: ExecutionStore = sabotage.storeIgnoresVersions
    ? new VersionBlindStore(new InMemoryExecutionStore())
    : new InMemoryExecutionStore();

  return sabotage.findMissesTerminal ? new TerminalBlindStore(versioned) : versioned;
}

/**
 * Runs whole business days of the real use cases over the in-memory adapters, with simulated
 * workers, planners, API latency and faults sharing one virtual clock. Same scenario (seed
 * included) ⇒ same observations, byte for byte.
 */
export async function simulate(scenario: Scenario): Promise<SimulationResult> {
  const policy = effectivePolicy(scenario);
  const calendar = businessCalendar(scenario.businessDayOffsetMinutes);
  const { sabotage, faults } = scenario;
  const systemCalendar: BusinessCalendar =
    sabotage.deadlineShiftMs === 0
      ? calendar
      : { ...calendar, deadlineOf: (date) => calendar.deadlineOf(date) + sabotage.deadlineShiftMs };
  const dates = datesOf(scenario);
  const firstDate = dates[0];
  const lastDate = dates.at(-1);

  if (firstDate === undefined || lastDate === undefined)
    throw new AppError(ERROR_CODE.SIMULATION_FAILED, { detail: 'no days to simulate' });

  const scheduler = new VirtualScheduler(calendar.startOf(firstDate));
  const observations = new Observations();
  const counters = new FaultCounters();
  const logger = new TallyLogger();
  const metrics = new TallyMetrics();
  const random = streamOf(scenario.seed, 'system');
  const storeRandom = streamOf(scenario.seed, 'store-latency');
  const changeRandom = streamOf(scenario.seed, 'catalog-changes');
  const tickRandom = streamOf(scenario.seed, 'planner-ticks');

  const { records, providers } = generateCatalog(scenario);
  const catalog = new InMemoryQueryCatalog(records);
  const providerIndex = new Map(providers.map((p) => [p.id, p.index]));

  // Stores are the real adapters, optionally sabotaged, and always observed from outside.
  const executions = new ObservedExecutionStore(sabotagedStore(sabotage), observations, scheduler);
  const reconcileStore: ExecutionStore = sabotage.reconcileBlind
    ? new OpenBlindStore(executions)
    : executions;
  const rawQueue: SimQueue = sabotage.queueIgnoresGroups
    ? new UnorderedQueue(scheduler, policy.queueVisibilityTimeoutMs)
    : new InMemoryFifoQueue({
        clock: scheduler,
        visibilityTimeoutMs: policy.queueVisibilityTimeoutMs,
        maxReceiveCount: MAX_RECEIVE_COUNT,
      });
  const bell = new Doorbell(scheduler);
  const queue = new RingingQueue(rawQueue, bell, scheduler, policy.queueVisibilityTimeoutMs);
  const leases: ProviderLeaseStore = sabotage.leaseAlwaysGrants
    ? new AlwaysGrantLeaseStore(scheduler)
    : new InMemoryProviderLeaseStore(scheduler);
  const health: ProviderHealthStore = new InMemoryProviderHealthStore();
  const payloads = new InMemoryPayloadStore();
  const plannerState = new InMemoryPlannerStateStore();

  // The API and the windows that change its behaviour.
  const outages = [...faults.outages, ...rolloverOutages(faults.rolloverBacklog, dates)];
  const setups = providerSetups(scenario, providers, outages, dates, calendar);
  const api = new SimulatedApi(
    scenario.seed,
    scheduler,
    setups,
    observations,
    policy.downstreamMaxDurationMs,
  );

  /** Waits the scenario's simulated store latency (a draw per call), or not at all. */
  const storeDelay = (): Promise<void> => {
    const latency = faults.storeLatency;

    if (latency === null) return Promise.resolve();

    return scheduler.sleep(
      latency.minMs + Math.floor(storeRandom.next() * (latency.maxMs - latency.minMs + 1)),
    );
  };

  /** Runs a store operation after the simulated store latency. */
  const slow = <R>(op: () => Promise<R>): Promise<R> => storeDelay().then(op);
  const injection: InjectionContext = {
    seed: scenario.seed,
    scheduler,
    faults,
    counters,
    providerIndex,
  };
  const endAt = calendar.deadlineOf(lastDate) + scenario.reconcileDelayMs + MINUTE;

  // Workers run DrainInbox and ProcessExecution, each with its own crashable view of the ports.
  let workerSerial = 0;

  /** Starts the worker of a slot; when it crashes, its replacement starts after the restart delay. */
  const startWorker = (slot: number): void => {
    const worker = new WorkerContext(`w${slot}.${workerSerial++}`, (_crashed, point) => {
      counters.add(`worker_crash_${point}`);
      scheduler.after(faults.workerRestartMs, () => startWorker(slot));
    });
    /** A store operation this worker can die in the middle of, after the store latency. */
    const live = <R>(op: () => Promise<R>): Promise<R> => worker.live(() => slow(op));
    const inbox = new WorkerInbox(worker, queue, injection);
    const processor = new ProcessExecution({
      clock: scheduler,
      random,
      logger,
      metrics,
      calendar: systemCalendar,
      catalog: guarded(catalog, (op) => worker.live(op)),
      executions: guarded<ExecutionStore>(executions, live),
      queue: inbox,
      leases: guarded(leases, live),
      health: guarded(health, live),
      api: new WorkerApiClient(worker, api, injection),
      payloads: guarded(payloads, (op) => worker.live(op)),
      policy,
    });
    const drain = new DrainInbox({
      inbox,
      processor,
      logger,
      metrics,
      options: { waitMs: 0 },
    });

    // A worker runs `workerLanes` lanes, each with one message in hand at a time.
    for (let lane = 0; lane < scenario.workerLanes; lane++) {
      scheduler.spawn(`${worker.id}/${lane}`, async () => {
        while (!worker.hasCrashed() && scheduler.now() < endAt) {
          const generation = bell.generation;
          const received = await drain.runOnce();

          if (received === 0) await bell.wait(IDLE_WAIT_MS, generation);
        }
      });
    }
  };

  for (let slot = 0; slot < scenario.workers; slot++) startWorker(slot);

  // Planners run PlanDueSlots, PumpDueRetries and RecoverStuckExecutions every tick (spec §10).
  const plannerStore = guarded<ExecutionStore>(executions, slow);
  const planUntil = calendar.deadlineOf(lastDate);
  const plannerDown = activeWindows(faults.plannerDown, dates, calendar);

  for (let index = 0; index < faults.planners; index++) {
    const plan = new PlanDueSlots({
      clock: scheduler,
      logger,
      metrics,
      calendar: systemCalendar,
      catalog,
      plannerState,
      queue,
      options: { pageSize: scenario.plannerPageSize, maxRunMs: 50_000 },
    });
    const pump = new PumpDueRetries({
      clock: scheduler,
      logger,
      metrics,
      executions: plannerStore,
      queue,
      policy,
      options: { batchSize: 200 },
    });
    const recover = new RecoverStuckExecutions({
      clock: scheduler,
      random,
      logger,
      metrics,
      calendar: systemCalendar,
      executions: plannerStore,
      health: guarded(health, slow),
      policy,
      options: { batchSize: 200 },
    });

    /** One planner tick: plan the due slots, pump due retries, recover stuck executions. */
    const tick = async (): Promise<void> => {
      await plan.execute();
      if (faults.pumpTwice) await Promise.all([pump.execute(), pump.execute()]);
      else await pump.execute();

      await recover.execute();
    };

    scheduler.spawn(`planner-${index}`, async () => {
      // Planners stop at the last deadline, because the next date is not part of the run.
      while (scheduler.now() < planUntil) {
        const now = scheduler.now();

        if (plannerDown.some((w) => now >= w.from && now < w.until)) {
          counters.add('planner_tick_missed');
        } else if (faults.duplicateTicks > 0 && tickRandom.next() < faults.duplicateTicks) {
          counters.add('planner_tick_duplicated');
          await Promise.all([tick(), tick()]);
        } else {
          await tick();
        }

        await scheduler.sleep(scenario.plannerTickMs);
      }
    });
  }

  // Catalog changes during the day.
  /** Schedules a catalog edit: at its minute, picks `count` present records and applies it. */
  const scheduleChange = (
    change: { day: number; minute: number; count: number },
    apply: (record: QueryRecord) => void,
    name: string,
  ): void => {
    const date = dates[change.day];

    if (date === undefined) return;

    scheduler.at(calendar.startOf(date) + change.minute * MINUTE, () => {
      scheduler.spawn(name, async () => {
        const present: QueryRecord[] = [];
        let cursor: string | null = null;

        do {
          const page = await catalog.listAll(cursor, 1_000);

          for (const ref of page.items) {
            const record = await catalog.findById(ref.id);

            if (record !== null) present.push(record);
          }

          cursor = page.nextCursor;
        } while (cursor !== null);

        for (let i = 0; i < change.count && present.length > 0; i++) {
          const [picked] = present.splice(Math.floor(changeRandom.next() * present.length), 1);

          if (picked === undefined) continue;

          apply(picked);
          counters.add(name);
        }
      });
    });
  };

  for (const change of faults.deleteRecords) {
    scheduleChange(change, (record) => catalog.remove(record.id), 'record_deleted');
  }

  for (const change of faults.moveRecords) {
    scheduleChange(
      change,
      (record) => {
        const from = providerIndex.get(record.provider) ?? 0;
        const target = providers[(from + 1) % providers.length];

        if (target !== undefined) catalog.upsert({ ...record, provider: target.id });
      },
      'record_moved_provider',
    );
  }

  // Reconciliation of each date once it is over, and the I5 observation right after it.
  const reconcile = new ReconcileDay({
    clock: scheduler,
    logger,
    metrics,
    calendar: systemCalendar,
    catalog,
    executions: reconcileStore,
    plannerState,
    options: {
      pageSize: 500,
      missingSampleSize: scenario.records,
      leaseTtlMs: policy.leaseTtlMs,
    },
  });

  for (const date of dates) {
    scheduler.at(calendar.deadlineOf(date) + scenario.reconcileDelayMs, () => {
      scheduler.spawn(`reconcile-${date}`, async () => {
        const report = await reconcile.execute(date);
        const ids: RecordId[] = [];
        let cursor: string | null = null;

        do {
          const page = await catalog.listAll(cursor, 1_000);

          ids.push(...page.items.map((ref) => ref.id));
          cursor = page.nextCursor;
        } while (cursor !== null);

        observations.reconciles.push({
          date,
          at: scheduler.now(),
          report,
          catalog: ids,
          statuses: observations.statusesOf(date),
        });
      });
    });
  }

  await scheduler.runUntil(endAt);

  return {
    scenario,
    policy,
    calendar,
    dates,
    providers,
    observations,
    faults: counters.toJSON(),
    logger,
    metrics,
    deadLetters: rawQueue.deadLetters().length,
    pendingMessages: rawQueue.pendingCount(),
    taskFailures: scheduler.failures,
    timersFired: scheduler.firedTimers,
    endedAt: scheduler.now(),
  };
}
