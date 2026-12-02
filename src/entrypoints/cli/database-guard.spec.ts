import { describe, expect, it } from 'vitest';
import { checkLocalOnly, isLocalDatabase } from './database-guard.js';

describe('isLocalDatabase', () => {
  it.each([
    'postgres://u:p@localhost:5432/d',
    'postgres://u:p@LOCALHOST/d',
    'postgres://u:p@127.0.0.1:5433/d',
    'postgres://u:p@127.0.1.1/d',
    'postgres://u:p@[::1]:5432/d',
    'postgres://u:p@db.localhost/d',
    'postgres://postgres:postgres@postgres:5432/dispatcher',
    'postgres:///dispatcher',
    'postgres://u@localhost/d?host=/var/run/postgresql',
  ])('treats %s as local', (url) => {
    expect(isLocalDatabase(url)).toBe(true);
  });

  it.each([
    'postgres://u:p@prod-db.internal.example.com:5432/d',
    'postgres://u:p@10.0.3.4/d',
    'postgres://u:p@mydb.abc123.us-east-1.rds.amazonaws.com/d',
    'postgres://u:p@localhost.evil.example/d',
    'postgres://u@localhost/d?host=prod-db.example.com',
    'not a url',
  ])('treats %s as remote', (url) => {
    expect(isLocalDatabase(url)).toBe(false);
  });
});

describe('checkLocalOnly', () => {
  const remote = 'postgres://u:p@prod-db.example.com/d';

  it('refuses a remote database with a message naming the switch and the host', () => {
    const result = checkLocalOnly(remote, '--truncate');

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.error.message).toContain('--truncate');
      expect(result.error.message).toContain('prod-db.example.com');
      expect(result.error.message).not.toContain('--force');
      // Never echo credentials.
      expect(result.error.message).not.toContain('u:p');
    }
  });

  it('allows a local database', () => {
    expect(checkLocalOnly('postgres://u:p@localhost/d', '--truncate').ok).toBe(true);
  });
});
