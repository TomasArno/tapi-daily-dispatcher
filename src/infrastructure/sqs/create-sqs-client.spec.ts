import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { ListQueuesCommand } from '@aws-sdk/client-sqs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SQS_CONNECTION_TIMEOUT_MS,
  SQS_MAX_ATTEMPTS,
  SQS_REQUEST_TIMEOUT_MS,
} from './constants/create-sqs-client.constants.js';
import { createSqsClient } from './create-sqs-client.js';
import { SQS_MAX_WAIT_SECONDS } from './constants/sqs-execution-inbox.constants.js';

describe('createSqsClient timeouts (R22)', () => {
  const sockets: Socket[] = [];
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    for (const socket of sockets) socket.destroy();
    await close?.();
  });

  it('keeps the request timeout safely above the longest long poll, and retries bounded', () => {
    expect(SQS_REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(SQS_MAX_WAIT_SECONDS * 1_000 + 5_000);
    expect(SQS_CONNECTION_TIMEOUT_MS).toBeGreaterThan(0);
    expect(SQS_CONNECTION_TIMEOUT_MS).toBeLessThan(SQS_REQUEST_TIMEOUT_MS);
    expect(SQS_MAX_ATTEMPTS).toBeGreaterThanOrEqual(1);
    expect(SQS_MAX_ATTEMPTS).toBeLessThanOrEqual(5);
  });

  it('gives up on an endpoint that accepts the connection but never answers', async () => {
    let connections = 0;
    const server = createServer((socket) => {
      connections += 1;
      sockets.push(socket);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    close = () => new Promise((resolve) => server.close(() => resolve()));
    const { port } = server.address() as AddressInfo;

    const client = createSqsClient({
      region: 'elasticmq',
      endpoint: `http://127.0.0.1:${port}`,
      requestTimeoutMs: 300,
      maxAttempts: 2,
    });
    const started = performance.now();

    await expect(client.send(new ListQueuesCommand({}))).rejects.toThrow();
    client.destroy();
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(connections).toBe(2);
  });
});
