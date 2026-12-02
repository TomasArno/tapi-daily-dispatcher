import { describe, expect, it } from 'vitest';
import { Doorbell, VirtualScheduler, hang } from './scheduler.js';

describe('VirtualScheduler', () => {
  it('fires timers in time order and, at the same instant, in the order they were set', async () => {
    const scheduler = new VirtualScheduler(1_000);
    const fired: string[] = [];

    scheduler.at(3_000, () => fired.push(`c@${scheduler.now()}`));
    scheduler.at(2_000, () => fired.push(`a@${scheduler.now()}`));
    scheduler.at(2_000, () => fired.push(`b@${scheduler.now()}`));
    await scheduler.runUntil(10_000);
    expect(fired).toEqual(['a@2000', 'b@2000', 'c@3000']);
    expect(scheduler.now()).toBe(10_000);
  });

  it('runs tasks concurrently, so overlapping sleeps cost the longest one', async () => {
    const scheduler = new VirtualScheduler(0);
    const trace: string[] = [];

    const call = async (name: string, ms: number): Promise<void> => {
      trace.push(`${name} start ${scheduler.now()}`);
      await scheduler.sleep(ms);
      trace.push(`${name} end ${scheduler.now()}`);
    };

    scheduler.spawn('a', () => call('a', 800));
    scheduler.spawn('b', async () => {
      await scheduler.sleep(100);
      await call('b', 300);
    });
    await scheduler.runUntil(5_000);
    expect(trace).toEqual(['a start 0', 'b start 100', 'b end 400', 'a end 800']);
  });

  it('drains every pending continuation before time moves again', async () => {
    const scheduler = new VirtualScheduler(0);
    const seen: number[] = [];

    scheduler.spawn('chain', async () => {
      await scheduler.sleep(10);
      for (let i = 0; i < 50; i++) await Promise.resolve();
      seen.push(scheduler.now());
    });
    scheduler.at(11, () => seen.push(-scheduler.now()));
    await scheduler.runUntil(100);
    expect(seen).toEqual([10, -11]);
  });

  it('skips cancelled timers and leaves timers after the horizon for a later run', async () => {
    const scheduler = new VirtualScheduler(0);
    const fired: number[] = [];

    scheduler.at(5, () => fired.push(5)).cancel();
    scheduler.at(50, () => fired.push(50));
    await scheduler.runUntil(20);
    expect(fired).toEqual([]);
    expect(scheduler.now()).toBe(20);
    expect(scheduler.pendingTimers()).toBe(1);
    await scheduler.runUntil(60);
    expect(fired).toEqual([50]);
    expect(scheduler.firedTimers).toBe(1);
  });

  it('fires a timer set in the past immediately', async () => {
    const scheduler = new VirtualScheduler(100);
    let at = -1;

    scheduler.at(10, () => (at = scheduler.now()));
    await scheduler.runUntil(200);
    expect(at).toBe(100);
  });

  it('records a task that throws instead of crashing the run', async () => {
    const scheduler = new VirtualScheduler(0);

    scheduler.spawn('boom', async () => {
      await scheduler.sleep(7);
      throw new Error('broken');
    });
    await scheduler.runUntil(10);
    expect(scheduler.failures).toEqual([{ task: 'boom', at: 7, error: 'Error: broken' }]);
  });

  it('gives the same trace for the same program', async () => {
    const run = async (): Promise<string[]> => {
      const scheduler = new VirtualScheduler(0);
      const trace: string[] = [];

      for (let worker = 0; worker < 3; worker++) {
        scheduler.spawn(`w${worker}`, async () => {
          for (let i = 0; i < 4; i++) {
            await scheduler.sleep(((worker + 1) * 37 * (i + 1)) % 50);
            trace.push(`w${worker}:${i}@${scheduler.now()}`);
          }
        });
      }

      await scheduler.runUntil(1_000);

      return trace;
    };

    expect(await run()).toEqual(await run());
  });

  it('lets a crashed task hang forever without blocking the others', async () => {
    const scheduler = new VirtualScheduler(0);
    let reached = false;
    let other = 0;

    scheduler.spawn('dead', async () => {
      await hang<undefined>();
      reached = true;
    });
    scheduler.spawn('alive', async () => {
      await scheduler.sleep(30);
      other = scheduler.now();
    });
    await scheduler.runUntil(100);
    expect(reached).toBe(false);
    expect(other).toBe(30);
  });
});

describe('Doorbell', () => {
  it('wakes a waiter on ring, long before its safety timeout', async () => {
    const scheduler = new VirtualScheduler(0);
    const bell = new Doorbell(scheduler);
    let wokeAt = -1;

    scheduler.spawn('waiter', async () => {
      await bell.wait(60_000, bell.generation);
      wokeAt = scheduler.now();
    });
    bell.ringAt(250);
    await scheduler.runUntil(100_000);
    expect(wokeAt).toBe(250);
  });

  it('does not lose a ring that happened between looking and waiting', async () => {
    const scheduler = new VirtualScheduler(0);
    const bell = new Doorbell(scheduler);
    const seen = bell.generation;

    bell.ring();
    let wokeAt = -1;

    scheduler.spawn('waiter', async () => {
      await bell.wait(60_000, seen);
      wokeAt = scheduler.now();
    });
    await scheduler.runUntil(100_000);
    expect(wokeAt).toBe(0);
  });

  it('times out when nothing rings', async () => {
    const scheduler = new VirtualScheduler(0);
    const bell = new Doorbell(scheduler);
    let wokeAt = -1;

    scheduler.spawn('waiter', async () => {
      await bell.wait(5_000, bell.generation);
      wokeAt = scheduler.now();
    });
    await scheduler.runUntil(100_000);
    expect(wokeAt).toBe(5_000);
  });
});
