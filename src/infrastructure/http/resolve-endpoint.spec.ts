import { describe, expect, it } from 'vitest';
import { resolveEndpoint } from './resolve-endpoint.js';

const BASE = new URL('https://api.internal.example:8443');

const resolved = (endpoint: string): string | null => {
  const result = resolveEndpoint(endpoint, BASE);

  return result.ok ? result.value.href : null;
};

describe('resolveEndpoint', () => {
  it('resolves an absolute path against the base URL', () => {
    expect(resolved('/v1/q/1')).toBe('https://api.internal.example:8443/v1/q/1');
  });

  it('keeps the query string', () => {
    expect(resolved('/v1/q?a=1&b=2')).toBe('https://api.internal.example:8443/v1/q?a=1&b=2');
  });

  it('accepts an absolute URL on the same origin', () => {
    expect(resolved('https://api.internal.example:8443/v1/q')).toBe(
      'https://api.internal.example:8443/v1/q',
    );
  });

  it('accepts a relative path without a leading slash', () => {
    expect(resolved('v1/q')).toBe('https://api.internal.example:8443/v1/q');
  });

  it.each([
    ['an absolute foreign URL', 'https://evil.example/v1/q'],
    ['a foreign port', 'https://api.internal.example:9999/v1/q'],
    ['a foreign scheme on the same host', 'http://api.internal.example:8443/v1/q'],
    ['a protocol-relative URL', '//evil.example/v1/q'],
    ['a protocol-relative URL with a backslash', '/\\evil.example/v1/q'],
    ['a leading double backslash', '\\\\evil.example\\v1'],
    ['a backslash anywhere', '/v1\\..\\q'],
    [
      'userinfo that makes the real host foreign',
      'https://api.internal.example:8443@evil.example/',
    ],
    ['userinfo on the same origin', 'https://user:pw@api.internal.example:8443/v1/q'],
    ['userinfo with a colon trick', 'https://api.internal.example:8443:pw@evil.example/'],
    ['a javascript scheme', 'javascript:alert(1)'],
    ['a file scheme', 'file:///etc/passwd'],
    ['a data scheme', 'data:text/plain,hi'],
    ['an ftp scheme', 'ftp://api.internal.example/v1'],
    ['an empty string', ''],
    ['whitespace only', '   '],
    ['an embedded space', '/v1/q 1'],
    ['an embedded newline', '/v1/q\nHost: evil.example'],
    ['a tab hiding a scheme separator', 'ht\ttps://evil.example'],
    ['a NUL byte', '/v1/q\u0000'],
    ['an over-long value', `/${'a'.repeat(5_000)}`],
  ])('rejects %s', (_label, endpoint) => {
    expect(resolveEndpoint(endpoint, BASE).ok).toBe(false);
  });

  it('keeps ".." traversal inside the origin, never outside it', () => {
    expect(resolved('/v1/../../admin')).toBe('https://api.internal.example:8443/admin');
    expect(resolved('/../../../etc')).toBe('https://api.internal.example:8443/etc');
  });

  it('does not let encoded slashes or dots change the host', () => {
    expect(resolved('/%2F%2Fevil.example/x')).toBe(
      'https://api.internal.example:8443/%2F%2Fevil.example/x',
    );
    expect(resolved('/%2e%2e/x')).toBe('https://api.internal.example:8443/x');
  });

  it('treats a same-scheme host without slashes as a path on the base origin', () => {
    expect(resolved('https:evil.example/x')).toBe(
      'https://api.internal.example:8443/evil.example/x',
    );
  });

  it('explains why in the error', () => {
    expect(resolveEndpoint('https://evil.example/', BASE)).toEqual({
      ok: false,
      error: 'endpoint outside the allowed origin',
    });
  });
});
