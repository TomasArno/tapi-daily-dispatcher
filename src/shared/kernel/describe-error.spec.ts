import { describe, expect, it } from 'vitest';
import { AppError } from './app-error.js';
import { ERROR_LOG_LIMIT } from './constants/describe-error.constants.js';
import { ERROR_CODE } from './constants/error-code.constants.js';
import { describeError } from './describe-error.js';

describe('describeError', () => {
  it('keeps the name, the catalog code and the message of an AppError', () => {
    const fields = describeError(new AppError(ERROR_CODE.CLOCK_MOVED_BACKWARDS, { ms: -5 }));

    expect(fields).toMatchObject({
      errorName: 'AppError',
      errorCode: ERROR_CODE.CLOCK_MOVED_BACKWARDS,
      error: 'Cannot move time backwards: -5',
    });
  });

  it('reports the code a library attached', () => {
    const error = Object.assign(new Error('connect refused'), { code: 'ECONNREFUSED' });

    expect(describeError(error).errorCode).toBe('ECONNREFUSED');
  });

  it('describes a thrown non-error without echoing it', () => {
    expect(describeError('token=abc')).toEqual({
      errorName: 'NonError',
      errorCode: null,
      error: 'unknown error',
    });
  });

  it('cuts a long message so a quoted payload cannot reach the logs whole', () => {
    const fields = describeError(new SyntaxError(`bad input ${'x'.repeat(5_000)}`));

    expect(fields.error.length).toBe(ERROR_LOG_LIMIT.MESSAGE_CHARS + 1);
    expect(fields.error.endsWith('…')).toBe(true);
  });

  it('scrubs URL credentials and bearer tokens by value', () => {
    const fields = describeError(
      new Error('cannot reach postgres://app:s3cr3t@db:5432/x with Bearer abc.def-123'),
    );

    expect(fields.error).not.toContain('s3cr3t');
    expect(fields.error).not.toContain('abc.def-123');
    expect(fields.error).toContain('postgres://app:[redacted]@db:5432/x');
  });

  it.each([
    ['postgresql://user:pa@ss@host/db', 'postgresql://user:[redacted]@host/db'],
    ['redis://:secret@cache:6379', 'redis://:[redacted]@cache:6379'],
    ['Authorization: Basic dXNlcjpwYXNz', 'Authorization: Basic [redacted]'],
    ['GET /x?id=1&token=abc123&y=2', 'GET /x?id=1&token=[redacted]&y=2'],
    ['GET /x?apiKey=k1', 'GET /x?apiKey=[redacted]'],
    ['aws_secret_access_key=wJalr/XUtn+FEMI', 'aws_secret_access_key=[redacted]'], // gitleaks:allow
    [
      'POST /token client_id=app&client_secret=s3cr3t',
      'POST /token client_id=app&client_secret=[redacted]',
    ],
    [
      'GET https://bucket.s3.amazonaws.com/k?X-Amz-Credential=AKIA%2F20261202&X-Amz-Signature=9f3a&X-Amz-Expires=60',
      'GET https://bucket.s3.amazonaws.com/k?X-Amz-Credential=[redacted]&X-Amz-Signature=[redacted]&X-Amz-Expires=60',
    ],
    [
      'rejected header x-api-key: k-123 by upstream',
      'rejected header x-api-key: [redacted] by upstream',
    ],
    ['X-Amz-Security-Token: FwoGZXIvYXdz', 'X-Amz-Security-Token: [redacted]'],
    ['cookie: sid=abc; csrf=def', 'cookie: [redacted]'],
    ['bad body {"user":"u","password":"hunter2"}', 'bad body {"user":"u","password":"[redacted]"}'],
    ["config { clientSecret: 'abc', port: 1 }", "config { clientSecret: '[redacted]', port: 1 }"],
    ['password="two words" rejected', 'password="[redacted]" rejected'],
    [
      'fetch https://ghp_Ab12Cd34@git.example/repo failed',
      'fetch https://[redacted]@git.example/repo failed',
    ],
  ])('scrubs %s', (message, expected) => {
    expect(describeError(new Error(message)).error).toBe(expected);
  });

  it.each([
    'invalid token: unexpected end of input',
    'Unexpected token \'a\', "abc" is not valid JSON',
    'see https://docs.example/guide and mail ops@example.com',
    'API_KEY: must be at least 16 characters',
  ])('leaves %s as it is', (message) => {
    expect(describeError(new Error(message)).error).toBe(message);
  });

  // With an earlier, quadratic URL pattern this input took about 100 s. The window keeps any
  // pattern's work bounded: only the first 1,200 characters are scanned.
  it('scrubs only a bounded window of a huge adversarial message', () => {
    const fields = describeError(new Error('//a:'.repeat(200_000)));

    expect(fields.error.length).toBe(ERROR_LOG_LIMIT.MESSAGE_CHARS + 1);
  });

  it('keeps only stack frames, never lines of a multi-line message', () => {
    const fields = describeError(new Error('x\npostgres://u:secret@h/db\ny'));

    expect(fields.stack).not.toContain('secret');
    expect(fields.stack?.split('\n').every((line) => line.startsWith('at '))).toBe(true);
  });

  it('keeps the first stack frames without the message line, and the cause', () => {
    const error = new Error('outer secret-in-message', { cause: new Error('inner') });
    const fields = describeError(error);

    expect(fields.stack).toBeDefined();
    expect(fields.stack).not.toContain('secret-in-message');
    expect(fields.stack?.split('\n').length).toBeLessThanOrEqual(ERROR_LOG_LIMIT.STACK_FRAMES);
    expect(fields.cause).toBe('inner');
  });
});
