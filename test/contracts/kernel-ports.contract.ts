import { describe, expect, it } from 'vitest';
import { METRIC } from '../../src/shared/kernel/index.js';
import type { Clock, Logger, Metrics, Random } from '../../src/shared/kernel/index.js';

/** Clock: milliseconds since the epoch, never going backwards between reads. */
export function clockContract(makeClock: () => Clock): void {
  describe('Clock contract', () => {
    it('returns integer-like epoch milliseconds that never decrease', () => {
      const clock = makeClock();
      const readings = Array.from({ length: 50 }, () => clock.now());

      for (const [i, value] of readings.entries()) {
        expect(Number.isFinite(value)).toBe(true);
        expect(value).toBeGreaterThanOrEqual(0);
        if (i > 0) expect(value).toBeGreaterThanOrEqual(readings[i - 1] ?? 0);
      }
    });
  });
}

/** Random: uniform-ish numbers in [0, 1). */
export function randomContract(makeRandom: () => Random): void {
  describe('Random contract', () => {
    it('returns numbers in [0, 1) that are not all equal and cover the range', () => {
      const random = makeRandom();
      const values = Array.from({ length: 2_000 }, () => random.next());

      expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
      expect(new Set(values).size).toBeGreaterThan(1_900);
      expect(values.filter((v) => v < 0.5).length).toBeGreaterThan(800);
      expect(values.filter((v) => v >= 0.5).length).toBeGreaterThan(800);
    });
  });
}

/** Logger and Metrics: accept every level and shape of fields without throwing. */
export function observabilityContract(makeLogger: () => Logger, makeMetrics: () => Metrics): void {
  describe('Logger / Metrics contract', () => {
    it('logs at every level with and without fields', () => {
      const logger = makeLogger();

      expect(() => {
        logger.debug('d');
        logger.info('i', { executionId: 'r:2026-11-30', attempt: 1, ok: true, none: null });
        logger.warn('w', { skipped: undefined });
        logger.error('e', {});
      }).not.toThrow();
    });

    it('records counters, timings and gauges with and without tags', () => {
      const metrics = makeMetrics();

      expect(() => {
        metrics.increment(METRIC.PLANNING_PAGE_ENQUEUED);
        metrics.increment(METRIC.DISPATCH_ATTEMPT, { provider: 'acme' });
        metrics.timing(METRIC.DISPATCH_CALL_DURATION, 12.5);
        metrics.timing(METRIC.DISPATCH_CALL_DURATION, 0, { provider: 'acme' });
        metrics.gauge(METRIC.PLANNING_LAG_SLOTS, 0);
        metrics.gauge(METRIC.RECONCILIATION_COMPLETION_RATE, 0.5, { provider: 'acme' });
      }).not.toThrow();
    });
  });
}
