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

  it.each([
    ['/v1/../../admin', 'dot segment in the endpoint path'],
    ['/../../../etc', 'dot segment in the endpoint path'],
    ['/v1/./q', 'dot segment in the endpoint path'],
    ['v1/..', 'dot segment in the endpoint path'],
    ['https://api.internal.example:8443/v1/../admin', 'dot segment in the endpoint path'],
    ['/a/%2e%2e/admin', 'encoded dot, slash or backslash in the endpoint path'],
    ['/a/%2E./admin', 'encoded dot, slash or backslash in the endpoint path'],
    ['/%2F%2Fevil.example/x', 'encoded dot, slash or backslash in the endpoint path'],
    ['/a%5c..%5cadmin', 'encoded dot, slash or backslash in the endpoint path'],
    ['/v1/q#section', 'fragment not allowed'],
    ['/v1/q?a=1#b', 'fragment not allowed'],
  ])('rejects %s', (endpoint, reason) => {
    expect(resolveEndpoint(endpoint, BASE)).toEqual({ ok: false, error: reason });
  });

  it('accepts dots that are part of a segment name', () => {
    expect(resolved('/v1/report.json')).toBe('https://api.internal.example:8443/v1/report.json');
    expect(resolved('/v1/..hidden/q')).toBe('https://api.internal.example:8443/v1/..hidden/q');
  });

  it('leaves encoded separators in the query alone', () => {
    expect(resolved('/v1/q?next=%2Fv2%2F..%2Fq')).toBe(
      'https://api.internal.example:8443/v1/q?next=%2Fv2%2F..%2Fq',
    );
  });

  it('reads a scheme without slashes as a URL of its own, which is another origin', () => {
    expect(resolveEndpoint('https:evil.example/x', BASE)).toEqual({
      ok: false,
      error: 'endpoint outside the allowed origin',
    });
  });

  it('keeps a first segment with a colon as a path', () => {
    expect(resolved('/v1:batch')).toBe('https://api.internal.example:8443/v1:batch');
  });

  it('reads a bare first segment with a colon as a scheme and refuses it', () => {
    expect(resolveEndpoint('v1:batch', BASE)).toEqual({
      ok: false,
      error: 'unsupported scheme',
    });
  });

  describe('with a base URL that has a path', () => {
    const STAGE = new URL('https://gateway.example/prod/');

    const under = (endpoint: string, base = STAGE): string | null => {
      const result = resolveEndpoint(endpoint, base);

      return result.ok ? result.value.href : null;
    };

    it('resolves an endpoint with a leading slash under the base path', () => {
      expect(under('/v1/q')).toBe('https://gateway.example/prod/v1/q');
    });

    it('resolves a relative endpoint and a query under the base path', () => {
      expect(under('v1/q?a=1')).toBe('https://gateway.example/prod/v1/q?a=1');
    });

    it('treats a base path without a trailing slash as a directory', () => {
      expect(under('/v1/q', new URL('https://gateway.example/prod'))).toBe(
        'https://gateway.example/prod/v1/q',
      );
    });

    it('ignores the query of the base URL', () => {
      expect(under('/v1/q', new URL('https://gateway.example/prod/?debug=1'))).toBe(
        'https://gateway.example/prod/v1/q',
      );
    });

    it('accepts an absolute URL under the base path', () => {
      expect(under('https://gateway.example/prod/v1/q')).toBe('https://gateway.example/prod/v1/q');
    });

    it.each(['https://gateway.example/admin', 'https://gateway.example/production/v1/q'])(
      'rejects %s as outside the base path',
      (endpoint) => {
        expect(resolveEndpoint(endpoint, STAGE)).toEqual({
          ok: false,
          error: 'endpoint outside the base path',
        });
      },
    );

    it('rejects an encoded climb out of the base path', () => {
      expect(under('/a/%2e%2e/admin')).toBeNull();
    });
  });

  it('explains why in the error', () => {
    expect(resolveEndpoint('https://evil.example/', BASE)).toEqual({
      ok: false,
      error: 'endpoint outside the allowed origin',
    });
  });
});
