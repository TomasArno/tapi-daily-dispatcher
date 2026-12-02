import { afterEach, describe, expect, it } from 'vitest';
import { buildMockApi } from './app.js';
import type { MockApiOptions } from './types/app.types.js';
import { DEFAULT_PROFILE } from './constants/profile.constants.js';
import type { Profile } from './types/profile.types.js';
import type { StatsSnapshot } from './types/tracker.types.js';

const FAST: Profile = { ...DEFAULT_PROFILE, stage1Ms: [0, 0], stage2Ms: [0, 0] };
const SLOW: Profile = { ...DEFAULT_PROFILE, stage1Ms: [30, 30], stage2Ms: [30, 30] };

let current: ReturnType<typeof buildMockApi> | undefined;

afterEach(async () => {
  await current?.close();
  current = undefined;
});

function start(options: MockApiOptions = {}) {
  current = buildMockApi({ defaultProfile: FAST, ...options });
  const app = current;

  return {
    app,
    call: (provider: string | null, payload: unknown = { q: 1 }) =>
      app.inject({
        method: 'POST',
        url: '/v1/providers/x/debts',
        headers: provider === null ? {} : { 'x-provider': provider, 'idempotency-key': 'k-1' },
        payload: payload as object,
      }),
    stats: async () =>
      (await app.inject({ method: 'GET', url: '/__admin/stats' })).json<StatsSnapshot>(),
  };
}

describe('mock internal API', () => {
  it('answers 200 and counts the call under its provider', async () => {
    const { call, stats } = start();
    const response = await call('acme');

    expect(response.statusCode).toBe(200);
    const snapshot = await stats();

    expect(snapshot.providers.acme).toMatchObject({
      calls: 1,
      byStatus: { '200': 1 },
      maxInFlight: 1,
      violations: 0,
    });
    expect(snapshot.totals).toMatchObject({ calls: 1, violations: 0 });
  });

  it('rejects a call without X-Provider', async () => {
    const { call } = start();

    expect((await call(null)).statusCode).toBe(400);
  });

  it('counts two overlapping calls to one provider as a violation', async () => {
    const { call, stats } = start({ defaultProfile: SLOW });
    const [a, b] = await Promise.all([call('acme'), call('acme')]);

    expect([a.statusCode, b.statusCode]).toEqual([200, 200]);
    const snapshot = await stats();

    expect(snapshot.providers.acme).toMatchObject({ calls: 2, maxInFlight: 2, violations: 1 });
    expect(snapshot.totals.violations).toBe(1);
    expect(snapshot.violationLog[0]).toMatchObject({
      provider: 'acme',
      concurrentWith: 1,
      idempotencyKey: 'k-1',
    });
  });

  it('does not count concurrent calls to different providers, nor sequential calls', async () => {
    const { call, stats } = start({ defaultProfile: SLOW });

    await Promise.all([call('acme'), call('globex')]);
    await call('acme');
    await call('acme');
    const snapshot = await stats();

    expect(snapshot.totals.violations).toBe(0);
    expect(snapshot.totals.maxInFlight).toBe(1);
  });

  it('applies a per-provider profile (429 with Retry-After, 400, 500)', async () => {
    const { call, stats } = start({
      providers: {
        throttled: { ...FAST, p429: 1, retryAfterSeconds: 7 },
        picky: { ...FAST, p400: 1 },
        flaky: { ...FAST, p500: 1 },
      },
    });
    const throttled = await call('throttled');

    expect(throttled.statusCode).toBe(429);
    expect(throttled.headers['retry-after']).toBe('7');
    expect((await call('picky')).statusCode).toBe(400);
    expect((await call('flaky')).statusCode).toBe(500);
    const snapshot = await stats();

    expect(snapshot.providers.throttled?.byStatus).toEqual({ '429': 1 });
  });

  it('keeps a hanging call in flight for hangMs even if the caller left', async () => {
    const { app, call, stats } = start({
      providers: { slowpoke: { ...FAST, pHang: 1, hangMs: 80 } },
    });
    const first = call('slowpoke');

    await new Promise((resolve) => setTimeout(resolve, 10));
    // A second call during the hang is a violation: the downstream work is still running.
    const second = call('slowpoke');
    const [a, b] = await Promise.all([first, second]);

    expect([a.statusCode, b.statusCode]).toEqual([504, 504]);
    const snapshot = await stats();

    expect(snapshot.providers.slowpoke).toMatchObject({ violations: 1, byStatus: { hang: 2 } });
    await app.close();
  });

  it('replays the same outcomes for the same seed and differs for another', async () => {
    const flaky = { ...FAST, p500: 0.5 };

    const run = async (seed: number): Promise<number[]> => {
      const { call } = start({ seed, providers: { p: flaky } });
      const codes: number[] = [];

      for (let i = 0; i < 30; i++) codes.push((await call('p')).statusCode);
      await current?.close();

      return codes;
    };

    expect(await run(5)).toEqual(await run(5));
    expect(await run(5)).not.toEqual(await run(6));
  });

  it('updates profiles through the admin endpoint and validates them', async () => {
    const { app, call } = start();
    const update = await app.inject({
      method: 'POST',
      url: '/__admin/profiles',
      payload: { providers: { acme: { p503: 1, retryAfterSeconds: 3 } } },
    });

    expect(update.statusCode).toBe(200);
    const response = await call('acme');

    expect(response.statusCode).toBe(503);
    expect(response.headers['retry-after']).toBe('3');

    for (const payload of [
      { providers: { acme: { p500: 2 } } },
      { providers: { acme: { p500: 0.7, p503: 0.7 } } },
      { providers: { acme: { nonsense: 1 } } },
    ]) {
      const bad = await app.inject({ method: 'POST', url: '/__admin/profiles', payload });

      expect(bad.statusCode).toBe(400);
    }
  });

  it('resets the stats, and the profiles only when asked', async () => {
    const { app, call, stats } = start({ providers: { acme: { ...FAST, p500: 1 } } });

    await call('acme');
    await app.inject({ method: 'POST', url: '/__admin/reset', payload: {} });
    expect((await stats()).totals.calls).toBe(0);
    expect((await call('acme')).statusCode).toBe(500);
    await app.inject({ method: 'POST', url: '/__admin/reset', payload: { profiles: true } });
    expect((await call('acme')).statusCode).toBe(200);
  });
});
