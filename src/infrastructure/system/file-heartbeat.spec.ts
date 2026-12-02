import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CapturingLogger, FakeClock } from '../in-memory/index.js';
import { HEARTBEAT_PROCESS } from './constants/file-heartbeat.constants.js';
import { FileHeartbeat, heartbeatPath, isHeartbeatFresh } from './file-heartbeat.js';

describe('FileHeartbeat', () => {
  const dir = mkdtempSync(join(tmpdir(), 'heartbeat-'));
  const path = join(dir, 'beat');

  afterEach(() => rmSync(path, { force: true }));

  it('is fresh right after a beat and stale once older than its own limit', () => {
    const clock = new FakeClock(1_000);

    new FileHeartbeat(path, clock, new CapturingLogger(), { loops: 1, maxAgeMs: 500 }).beat(0);
    expect(isHeartbeatFresh(path, clock)).toBe(true);
    clock.advance(501);
    expect(isHeartbeatFresh(path, clock)).toBe(false);
  });

  it('goes stale when one loop stops beating while the others keep going', () => {
    const clock = new FakeClock(0);
    const heartbeat = new FileHeartbeat(path, clock, new CapturingLogger(), {
      loops: 2,
      maxAgeMs: 500,
    });

    for (let i = 0; i < 5; i++) {
      clock.advance(200);
      heartbeat.beat(0); // loop 1 is hung and never beats
    }

    expect(isHeartbeatFresh(path, clock)).toBe(false);
  });

  it('is not fresh when there is no file or it holds garbage', () => {
    const clock = new FakeClock(0);

    expect(isHeartbeatFresh(path, clock)).toBe(false);
    writeFileSync(path, 'not json');
    expect(isHeartbeatFresh(path, clock)).toBe(false);
    writeFileSync(path, '{"oldestBeatAt":0}');
    expect(isHeartbeatFresh(path, clock)).toBe(false);
  });

  it('never throws when the file cannot be written, and warns only once', () => {
    const logger = new CapturingLogger();
    const heartbeat = new FileHeartbeat(join(dir, 'missing', 'beat'), new FakeClock(0), logger, {
      loops: 1,
      maxAgeMs: 500,
    });

    expect(() => {
      heartbeat.beat(0);
      heartbeat.beat(0);
    }).not.toThrow();
    expect(logger.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1);
  });
});

describe('heartbeatPath', () => {
  it('gives each process its own file in the temp directory', () => {
    const worker = heartbeatPath(HEARTBEAT_PROCESS.WORKER);
    const planner = heartbeatPath(HEARTBEAT_PROCESS.PLANNER);

    expect(worker).toBe(join(tmpdir(), 'tapi-dispatcher-worker.heartbeat'));
    expect(planner).not.toBe(worker);
  });
});
