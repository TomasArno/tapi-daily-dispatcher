import { describe, expect, it } from 'vitest';
import {
  clockContract,
  observabilityContract,
  randomContract,
} from '../../../test/contracts/kernel-ports.contract.js';
import { METRIC } from '../../shared/kernel/index.js';
import { SystemClock, SystemRandom } from '../system/index.js';
import { EmfMetrics } from './emf-metrics.js';
import { REDACTED_KEYS } from './constants/pino-logger.constants.js';
import { PinoLogger } from './pino-logger.js';

function capture(): { lines: string[]; destination: { write(line: string): void } } {
  const lines: string[] = [];

  return { lines, destination: { write: (line) => void lines.push(line) } };
}

const parsed = (lines: string[]): Record<string, unknown>[] =>
  lines.map((line) => JSON.parse(line) as Record<string, unknown>);

describe('PinoLogger', () => {
  it('writes one JSON line with level, message and fields', () => {
    const { lines, destination } = capture();

    new PinoLogger({ destination }).info('call finished', {
      executionId: 'r:2026-11-30',
      provider: 'acme',
      attempt: 2,
    });
    expect(parsed(lines)[0]).toMatchObject({
      level: 'info',
      msg: 'call finished',
      executionId: 'r:2026-11-30',
      provider: 'acme',
      attempt: 2,
    });
  });

  it('honours the configured level', () => {
    const { lines, destination } = capture();
    const logger = new PinoLogger({ level: 'warn', destination });

    logger.info('quiet');
    logger.warn('loud');
    expect(parsed(lines).map((l) => l.msg)).toEqual(['loud']);
  });

  it.each(['body', 'response', 'authorization', 'token', 'password'])(
    'redacts %s even if a caller passes it',
    (key) => {
      const { lines, destination } = capture();

      new PinoLogger({ destination }).info('oops', { [key]: 'sensitive-value' });
      expect(lines.join('')).not.toContain('sensitive-value');
    },
  );

  it('censors every redacted key, top-level and one level nested', () => {
    const { lines, destination } = capture();
    const logger = new PinoLogger({ destination });

    for (const key of REDACTED_KEYS) {
      logger.info('top', { [key]: `top-secret-${key}` });
      logger.info('nested', { ctx: { [key]: `nested-secret-${key}` } } as never);
    }

    const out = parsed(lines);

    expect(out).toHaveLength(REDACTED_KEYS.length * 2);

    for (const [i, key] of REDACTED_KEYS.entries()) {
      expect(out[i * 2]?.[key]).toBe('[redacted]');
      expect((out[i * 2 + 1]?.ctx as Record<string, unknown>)[key]).toBe('[redacted]');
    }

    expect(lines.join('')).not.toContain('-secret-');
  });

  it('drops undefined fields', () => {
    const { lines, destination } = capture();

    new PinoLogger({ destination }).info('x', { a: undefined, b: 1 });
    const [line] = parsed(lines);

    expect(line).not.toHaveProperty('a');
    expect(line).toMatchObject({ b: 1 });
  });
});

describe('EmfMetrics', () => {
  it('emits a CloudWatch EMF line for a counter with its dimensions', () => {
    const lines: string[] = [];

    new EmfMetrics({ write: (l) => lines.push(l), now: () => 1_000 }).increment(
      METRIC.DISPATCH_ATTEMPT,
      { provider: 'acme' },
    );
    const [line] = parsed(lines);

    expect(line).toMatchObject({ provider: 'acme', 'dispatch.attempt': 1 });
    expect(line?._aws).toEqual({
      Timestamp: 1_000,
      CloudWatchMetrics: [
        {
          Namespace: 'TapiDispatcher',
          Dimensions: [['provider']],
          Metrics: [{ Name: 'dispatch.attempt', Unit: 'Count' }],
        },
      ],
    });
  });

  it('emits timings in milliseconds', () => {
    const lines: string[] = [];

    new EmfMetrics({ write: (l) => lines.push(l) }).timing(METRIC.DISPATCH_CALL_DURATION, 12.5);
    expect(parsed(lines)[0]).toMatchObject({ 'dispatch.call_duration': 12.5 });
  });

  it('emits gauges without a unit', () => {
    const lines: string[] = [];

    new EmfMetrics({ write: (l) => lines.push(l) }).gauge(METRIC.PLANNING_LAG_SLOTS, 3);
    const [line] = parsed(lines);

    expect(line).toMatchObject({ 'planning.lag_slots': 3 });
    expect(line?._aws).toMatchObject({
      CloudWatchMetrics: [
        { Dimensions: [[]], Metrics: [{ Name: 'planning.lag_slots', Unit: 'None' }] },
      ],
    });
  });

  it('bounds the number and length of tags', () => {
    const lines: string[] = [];
    const tags = Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [`t${i}`, 'v'.repeat(200)]),
    );

    new EmfMetrics({ write: (l) => lines.push(l) }).increment(METRIC.DISPATCH_ATTEMPT, tags);
    const [line] = parsed(lines);

    expect(Object.keys(line ?? {}).filter((k) => k.startsWith('t'))).toHaveLength(5);
    expect(String(line?.t0)).toHaveLength(64);
  });

  it('turns non-ASCII provider names into ASCII dimension values', () => {
    const lines: string[] = [];
    const metrics = new EmfMetrics({ write: (l) => lines.push(l) });

    metrics.increment(METRIC.DISPATCH_ATTEMPT, { provider: 'Mercado Pago' });
    metrics.increment(METRIC.DISPATCH_ATTEMPT, { provider: 'Pagó Fácil' });
    metrics.increment(METRIC.DISPATCH_ATTEMPT, { provider: '支付宝'.repeat(30) });
    const [plain, accented, long] = parsed(lines);

    expect(plain?.provider).toBe('Mercado Pago');
    expect(accented?.provider).toBe(encodeURIComponent('Pagó Fácil'));
    expect(String(long?.provider)).toMatch(/^[ -~]{1,64}$/);
  });
});

describe('PinoLogger with untrusted ids', () => {
  it('keeps one JSON line per entry whatever the provider name holds', () => {
    const { lines, destination } = capture();

    new PinoLogger({ destination }).info('m', { provider: 'Pagó "Fácil" \\ 支付宝' });
    expect(lines).toHaveLength(1);
    expect(parsed(lines)[0]?.provider).toBe('Pagó "Fácil" \\ 支付宝');
  });
});

clockContract(() => new SystemClock());
randomContract(() => new SystemRandom());
observabilityContract(
  () => new PinoLogger({ destination: capture().destination }),
  () => new EmfMetrics({ write: () => undefined }),
);
