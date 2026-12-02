import { describe, expect, it } from 'vitest';
import { CapturingLogger } from '../../infrastructure/in-memory/index.js';
import { exitOnFatalErrors } from './fatal-errors.js';

/** A fake process that records listeners and exit codes. */
function fakeProcess() {
  const listeners = new Map<string, (error: unknown) => void>();
  const exits: number[] = [];

  return {
    listeners,
    exits,
    on: (event: string, listener: (error: unknown) => void) => listeners.set(event, listener),
    exit: (code: number) => {
      exits.push(code);
    },
  };
}

describe('exitOnFatalErrors', () => {
  it.each(['unhandledRejection', 'uncaughtException'])(
    'logs %s as one structured line and exits with 1',
    (event) => {
      const logger = new CapturingLogger();
      const target = fakeProcess();

      exitOnFatalErrors(logger, target);

      target.listeners.get(event)?.(new Error('pool exploded'));

      expect(target.exits).toEqual([1]);
      expect(logger.find('fatal error, exiting')).toMatchObject({
        level: 'error',
        fields: { event, errorName: 'Error', error: 'pool exploded' },
      });
    },
  );

  it('does not echo a thrown non-error value', () => {
    const logger = new CapturingLogger();
    const target = fakeProcess();

    exitOnFatalErrors(logger, target);
    target.listeners.get('unhandledRejection')?.('token=abc');
    expect(JSON.stringify(logger.entries)).not.toContain('token=abc');
  });
});
