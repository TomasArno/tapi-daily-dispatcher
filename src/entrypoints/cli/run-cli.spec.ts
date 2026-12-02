import { describe, expect, it } from 'vitest';
import type { CliRuntime } from './types/run-cli.types.js';
import { ERROR_CODE } from '../../shared/kernel/index.js';
import { UsageError, parseCliArgs, runCli } from './run-cli.js';

function fakeRuntime(env: Record<string, string> = {}) {
  const lines: string[] = [];
  const codes: number[] = [];
  const runtime: CliRuntime = {
    exit: (code) => void codes.push(code),
    stderr: (line) => void lines.push(line),
    env,
  };

  return { runtime, lines, codes };
}

describe('runCli', () => {
  it('exits 0 and closes resources in reverse order on success', async () => {
    const { runtime, lines, codes } = fakeRuntime();
    const closed: string[] = [];

    await runCli(
      'USAGE',
      (cli) => {
        cli.onClose(() => void closed.push('first'));
        cli.onClose(() => void closed.push('second'));

        return Promise.resolve();
      },
      runtime,
    );
    expect(codes).toEqual([0]);
    expect(lines).toEqual([]);
    expect(closed).toEqual(['second', 'first']);
  });

  it('exits 2 with the message and the usage on a UsageError, closing resources', async () => {
    const { runtime, lines, codes } = fakeRuntime();
    let closed = false;

    await runCli(
      'USAGE',
      (cli) => {
        cli.onClose(() => void (closed = true));

        return Promise.reject(new UsageError(ERROR_CODE.CLI_USAGE, { detail: 'bad flag' }));
      },
      runtime,
    );
    expect(codes).toEqual([2]);
    expect(lines).toEqual(['bad flag', 'USAGE']);
    expect(closed).toBe(true);
  });

  it('exits 3 with one line and no stack on any other error, closing resources', async () => {
    const { runtime, lines, codes } = fakeRuntime();
    let closed = false;

    await runCli(
      'USAGE',
      (cli) => {
        cli.onClose(() => void (closed = true));

        return Promise.reject(new Error('connection refused'));
      },
      runtime,
    );
    expect(codes).toEqual([3]);
    expect(lines).toEqual(['failed: connection refused']);
    expect(closed).toBe(true);
  });

  it('prints the stack only with LOG_LEVEL=debug', async () => {
    const { runtime, lines } = fakeRuntime({ LOG_LEVEL: 'debug' });

    await runCli('USAGE', () => Promise.reject(new Error('boom')), runtime);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('failed: boom');
    expect(lines[1]).toMatch(/^at /);
  });

  it('still closes the other resources and exits 3 when one fails to close', async () => {
    const { runtime, lines, codes } = fakeRuntime();
    let secondClosed = false;

    await runCli(
      'USAGE',
      (cli) => {
        cli.onClose(() => void (secondClosed = true));
        cli.onClose(() => Promise.reject(new Error('pool stuck')));

        return Promise.resolve();
      },
      runtime,
    );
    expect(secondClosed).toBe(true);
    expect(codes).toEqual([3]);
    expect(lines).toEqual(['failed to close a resource: pool stuck']);
  });

  it('keeps the usage code when a resource also fails to close', async () => {
    const { runtime, codes } = fakeRuntime();

    await runCli(
      'USAGE',
      (cli) => {
        cli.onClose(() => Promise.reject(new Error('x')));

        return Promise.reject(new UsageError(ERROR_CODE.CLI_USAGE, { detail: 'bad' }));
      },
      runtime,
    );
    expect(codes).toEqual([2]);
  });
});

describe('parseCliArgs', () => {
  const options = { json: { type: 'boolean' as const, default: false } };

  it('parses known flags', () => {
    expect(parseCliArgs({ options, args: ['--json'] }).values.json).toBe(true);
  });

  it('turns an unknown flag into a UsageError', () => {
    expect(() => parseCliArgs({ options, args: ['--nope'] })).toThrow(UsageError);
  });
});
