import { randomUUID } from 'node:crypto';
import { CreateQueueCommand, DeleteQueueCommand } from '@aws-sdk/client-sqs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresDependencyCheck, createPool } from '../../src/infrastructure/postgres/index.js';
import { SqsQueueCheck } from '../../src/infrastructure/sqs/index.js';
import type { TestSchema } from '../support/postgres.js';
import { DATABASE_URL, connectPostgres, createTestSchema } from '../support/postgres.js';
import type { TestQueues } from '../support/sqs.js';
import { connectSqs, createTestQueues } from '../support/sqs.js';

const admin = await connectPostgres();
const sqs = await connectSqs();

/** The same database URL with another password: the server answers, but refuses the login. */
function withWrongPassword(url: string): string {
  const parsed = new URL(url);

  parsed.password = 'not-the-password';

  return parsed.toString();
}

describe.skipIf(admin === null)('PostgresDependencyCheck', () => {
  let testSchema: TestSchema;

  beforeAll(async () => {
    if (admin) testSchema = await createTestSchema(admin);
  });
  afterAll(async () => {
    await testSchema.drop();
    await admin?.end();
  });

  it('is up against a database migrated to this release', async () => {
    if (!admin) return;

    const check = new PostgresDependencyCheck(admin, { schema: testSchema.schema });

    expect(await check.check()).toEqual({ status: 'up' });
  });

  it('reports a schema the migrator never ran against as permanently behind', async () => {
    if (!admin) return;

    const check = new PostgresDependencyCheck(admin, { schema: 'never_migrated' });

    expect(await check.check()).toEqual({
      status: 'down',
      problem: 'schema_behind',
      permanent: true,
    });
  });

  it('reports rejected credentials as permanent, not as a reason to keep retrying', async () => {
    const pool = createPool({ connectionString: withWrongPassword(DATABASE_URL), max: 1 });

    try {
      expect(await new PostgresDependencyCheck(pool).check()).toEqual({
        status: 'down',
        problem: 'access_denied',
        permanent: true,
      });
    } finally {
      await pool.end();
    }
  });

  it('reports a server that refuses the connection as unreachable and transient', async () => {
    const closedPort = new URL(DATABASE_URL);

    closedPort.port = '1';
    const pool = createPool({ connectionString: closedPort.toString(), max: 1 });

    try {
      expect(await new PostgresDependencyCheck(pool).check()).toEqual({
        status: 'down',
        problem: 'unreachable',
        permanent: false,
      });
    } finally {
      await pool.end();
    }
  });

  it('names its sessions after the process, so pg_stat_activity shows who holds them', async () => {
    const pool = createPool({ connectionString: DATABASE_URL, applicationName: 'worker', max: 1 });

    try {
      const result = await pool.query<{ name: string }>(
        "SELECT current_setting('application_name') AS name",
      );

      expect(result.rows).toEqual([{ name: 'tapi-dispatcher:worker' }]);
    } finally {
      await pool.end();
    }
  });
});

describe.skipIf(sqs === null)('SqsQueueCheck', () => {
  let queues: TestQueues;

  beforeAll(async () => {
    if (sqs)
      queues = await createTestQueues(sqs, { visibilityTimeoutSeconds: 30, maxReceiveCount: 5 });
  });
  afterAll(async () => {
    await queues.drop();
    sqs?.destroy();
  });

  it('is up against an existing FIFO queue', async () => {
    if (!sqs) return;

    expect(await new SqsQueueCheck(sqs, queues.queueUrl).check()).toEqual({ status: 'up' });
  });

  it('reports a queue that does not exist as permanent', async () => {
    if (!sqs) return;

    const missing = queues.queueUrl.replace(/[^/]+$/, `missing-${randomUUID()}.fifo`);

    expect(await new SqsQueueCheck(sqs, missing).check()).toEqual({
      status: 'down',
      problem: 'queue_not_found',
      permanent: true,
    });
  });

  it('refuses a standard queue', async () => {
    if (!sqs) return;

    const created = await sqs.send(
      new CreateQueueCommand({ QueueName: `t-standard-${randomUUID().slice(0, 8)}` }),
    );
    const queueUrl = created.QueueUrl ?? '';

    try {
      expect(await new SqsQueueCheck(sqs, queueUrl).check()).toEqual({
        status: 'down',
        problem: 'queue_not_fifo',
        permanent: true,
      });
    } finally {
      await sqs.send(new DeleteQueueCommand({ QueueUrl: queueUrl }));
    }
  });
});
