import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPATCH_POLICY } from '../../dispatch/index.js';
import { formatConfigProblems, loadConfig } from './load-config.js';

const DB = { DATABASE_URL: 'postgres://u:p@localhost:5432/d' };
const SQS = {
  SQS_REGION: 'us-east-1',
  SQS_QUEUE_URL: 'http://localhost:9324/000000000000/dispatch.fifo',
};

describe('loadConfig', () => {
  it('applies the spec defaults to the dispatch policy', () => {
    const result = loadConfig('reconcile', DB);

    expect(result.ok && result.value.policy).toEqual(DEFAULT_DISPATCH_POLICY);
  });

  it('needs only the database for the reconcile CLI', () => {
    const result = loadConfig('reconcile', DB);

    expect(result.ok).toBe(true);
    if (result.ok) expect('sqs' in result.value).toBe(false);
  });

  it('requires SQS settings and the API URL for the worker', () => {
    const result = loadConfig('worker', DB);

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error).toEqual(
        expect.arrayContaining([
          'SQS_REGION: required',
          'SQS_QUEUE_URL: required',
          'INTERNAL_API_BASE_URL: required',
        ]),
      );
    }
  });

  it('parses worker tuning and derives the queue name from the URL', () => {
    const worker = loadConfig('worker', {
      ...DB,
      ...SQS,
      INTERNAL_API_BASE_URL: 'http://mock:4000',
      WORKER_CONCURRENCY: '7',
    });

    expect(worker.ok && worker.value.worker).toEqual({ concurrency: 7, waitMs: 10_000 });
    expect(worker.ok && worker.value.sqs.queueName).toBe('dispatch.fifo');
  });

  it('runs 16 worker lanes by default and refuses more than 40', () => {
    const env = { ...DB, ...SQS, INTERNAL_API_BASE_URL: 'http://mock:4000' };
    const worker = loadConfig('worker', env);
    const tooMany = loadConfig('worker', { ...env, WORKER_CONCURRENCY: '41' });

    expect(worker.ok && worker.value.worker.concurrency).toBe(16);
    expect(!tooMany.ok && tooMany.error).toEqual([expect.stringMatching(/^WORKER_CONCURRENCY: /)]);
  });

  it('treats empty strings as unset', () => {
    const result = loadConfig('worker', {
      ...DB,
      ...SQS,
      INTERNAL_API_BASE_URL: 'http://mock:4000',
      WORKER_CONCURRENCY: '',
      WORKER_WAIT_MS: '',
    });

    expect(result.ok && result.value.worker).toEqual({ concurrency: 16, waitMs: 10_000 });
  });

  it('lists every invalid variable at once', () => {
    const result = loadConfig('planner', {
      ...SQS,
      DATABASE_URL: '',
      MAX_ATTEMPTS: 'many',
      PLANNER_TICK_MS: '0',
    });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      const names = result.error.map((p) => p.split(':')[0]);

      expect(names).toEqual(
        expect.arrayContaining(['DATABASE_URL', 'MAX_ATTEMPTS', 'PLANNER_TICK_MS']),
      );
    }
  });

  it('rejects a lease shorter than the request timeout plus margin (R22)', () => {
    const result = loadConfig('reconcile', {
      ...DB,
      REQUEST_TIMEOUT_MS: '30000',
      LEASE_TTL_MS: '31000',
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.join('\n')).toContain('LEASE_TTL_MS');
  });

  it('rejects a visibility timeout below the lease TTL', () => {
    const result = loadConfig('reconcile', { ...DB, QUEUE_VISIBILITY_TIMEOUT_MS: '40000' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.join('\n')).toContain('QUEUE_VISIBILITY_TIMEOUT_MS');
  });

  it('rejects a malformed queue URL', () => {
    expect(loadConfig('planner', { ...DB, SQS_REGION: 'x', SQS_QUEUE_URL: 'not a url' }).ok).toBe(
      false,
    );
  });

  it.each(['0x10', '1e1', ' ', ' \t ', '12abc', '1.5', '999.0', 'many', '+5', '1_000'])(
    'rejects %j as an integer with a clear message, never as "required"',
    (raw) => {
      const result = loadConfig('reconcile', { ...DB, MAX_ATTEMPTS: raw });

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toEqual(['MAX_ATTEMPTS: must be an integer']);
    },
  );

  it('accepts plain digits with surrounding whitespace, and negative offsets', () => {
    const result = loadConfig('reconcile', {
      ...DB,
      MAX_ATTEMPTS: ' 7 ',
      BUSINESS_DAY_START_OFFSET_MINUTES: '-180',
    });

    expect(result.ok && result.value.policy.maxAttempts).toBe(7);
    expect(result.ok && result.value.businessDayStartOffsetMinutes).toBe(-180);
  });

  it('still reports range problems for well-formed integers', () => {
    const result = loadConfig('reconcile', { ...DB, MAX_ATTEMPTS: '0' });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toEqual([expect.stringMatching(/^MAX_ATTEMPTS: .*1/)]);
  });

  it('refuses a receive wait so short that an empty queue becomes a hot loop', () => {
    const base = { ...DB, ...SQS, INTERNAL_API_BASE_URL: 'http://mock:4000' };

    expect(loadConfig('worker', { ...base, WORKER_WAIT_MS: '0' }).ok).toBe(false);
    expect(loadConfig('worker', { ...base, WORKER_WAIT_MS: '999' }).ok).toBe(false);
    expect(loadConfig('worker', { ...base, WORKER_WAIT_MS: '1000' }).ok).toBe(true);
    expect(loadConfig('worker', { ...base, WORKER_WAIT_MS: '20001' }).ok).toBe(false);
  });

  describe('production guards', () => {
    const PROD = { NODE_ENV: 'production' };
    const TLS_DB = { DATABASE_URL: 'postgres://u:p@db.internal:5432/d?sslmode=verify-full' };
    const AWS_SQS = {
      SQS_REGION: 'us-east-1',
      SQS_QUEUE_URL: 'https://sqs.us-east-1.amazonaws.com/000000000000/dispatch.fifo',
    };
    const NO_TLS_URLS = [
      'postgres://u:p@h:5432/d',
      'postgres://u:p@h:5432/d?sslmode=disable',
      'postgres://u:p@h:5432/d?sslmode=prefer',
    ];

    it('rejects SQS_ENDPOINT in production and allows it elsewhere', () => {
      const env = { ...TLS_DB, ...AWS_SQS, SQS_ENDPOINT: 'http://localhost:9324' };
      const result = loadConfig('planner', { ...env, ...PROD });

      expect(!result.ok && result.error).toEqual([expect.stringMatching(/^SQS_ENDPOINT: /)]);
      expect(loadConfig('planner', { ...env, NODE_ENV: 'development' }).ok).toBe(true);
    });

    it('lifts the guards for the local Docker demo, which runs the production image', () => {
      const env = {
        DATABASE_URL: 'postgres://u:p@postgres:5432/d',
        ...AWS_SQS,
        SQS_ENDPOINT: 'http://elasticmq:9324',
      };

      expect(loadConfig('planner', { ...env, ...PROD, DEPLOYMENT_ENV: 'local' }).ok).toBe(true);
      expect(loadConfig('reconcile', { ...env, ...PROD, DEPLOYMENT_ENV: 'local' }).ok).toBe(true);
      expect(loadConfig('planner', { ...env, ...PROD, DEPLOYMENT_ENV: 'aws' }).ok).toBe(false);
    });

    it('guards the Lambda processes even without NODE_ENV', () => {
      const env = { DATABASE_URL: 'postgres://u:p@h:5432/d' };
      const result = loadConfig('lambda-reconcile', env);

      expect(!result.ok && result.error).toEqual([expect.stringMatching(/^DATABASE_URL: /)]);
      expect(loadConfig('reconcile', env).ok).toBe(true);
    });

    it.each(NO_TLS_URLS)(
      'rejects a DATABASE_URL without enforced TLS in production (%s)',
      (DATABASE_URL) => {
        const result = loadConfig('reconcile', { DATABASE_URL, ...PROD });

        expect(!result.ok && result.error).toEqual([expect.stringMatching(/^DATABASE_URL: /)]);
        expect(JSON.stringify(!result.ok && result.error)).not.toContain('u:p');
        expect(loadConfig('reconcile', { DATABASE_URL }).ok).toBe(true);
      },
    );

    it.each(['require', 'verify-ca', 'verify-full'])('accepts sslmode=%s in production', (mode) => {
      const url = `postgres://u:p@h:5432/d?sslmode=${mode}`;

      expect(loadConfig('reconcile', { DATABASE_URL: url, ...PROD }).ok).toBe(true);
    });

    it('rejects uselibpqcompat=true in production, which skips the certificate check', () => {
      const url = 'postgres://u:p@h:5432/d?sslmode=require&uselibpqcompat=true';
      const result = loadConfig('reconcile', { DATABASE_URL: url, ...PROD });

      expect(!result.ok && result.error).toEqual([
        expect.stringMatching(/^DATABASE_URL: must not set uselibpqcompat=true/),
      ]);
      expect(JSON.stringify(!result.ok && result.error)).not.toContain('u:p');
      expect(loadConfig('reconcile', { DATABASE_URL: url }).ok).toBe(true);
      expect(
        loadConfig('reconcile', { DATABASE_URL: url.replace('true', 'false'), ...PROD }).ok,
      ).toBe(true);
    });

    it('rejects an internal API over plain HTTP in production', () => {
      const env = { ...TLS_DB, ...AWS_SQS, INTERNAL_API_BASE_URL: 'http://internal.example.com' };
      const result = loadConfig('worker', { ...env, ...PROD });

      expect(!result.ok && result.error).toEqual([
        'INTERNAL_API_BASE_URL: must be https in production',
      ]);
      expect(loadConfig('lambda-worker', env).ok).toBe(false);
      expect(loadConfig('worker', env).ok).toBe(true);
    });

    it('reports a missing internal API URL once', () => {
      const result = loadConfig('worker', { ...TLS_DB, ...AWS_SQS, ...PROD });

      expect(!result.ok && result.error).toEqual(['INTERNAL_API_BASE_URL: required']);
    });

    it('loads a fully valid production configuration', () => {
      const worker = loadConfig('worker', {
        ...PROD,
        ...TLS_DB,
        ...AWS_SQS,
        INTERNAL_API_BASE_URL: 'https://internal.example.com',
      });

      expect(worker.ok).toBe(true);
      expect(loadConfig('reconcile', { ...PROD, ...TLS_DB }).ok).toBe(true);
    });
  });

  it('formats problems for a human', () => {
    expect(formatConfigProblems('worker', ['A: required'])).toContain('  - A: required');
  });
});
