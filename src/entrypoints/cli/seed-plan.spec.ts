import { describe, expect, it } from 'vitest';
import { parseSkew, providerNames, seedRows, weightsFor } from './seed-plan.js';

const countByProvider = (rows: Iterable<{ provider: string }>): Map<string, number> => {
  const counts = new Map<string, number>();

  for (const row of rows) counts.set(row.provider, (counts.get(row.provider) ?? 0) + 1);

  return counts;
};

describe('parseSkew', () => {
  it('accepts uniform and zipf:<s>', () => {
    expect(parseSkew('uniform')).toEqual({ kind: 'uniform' });
    expect(parseSkew('zipf:1.2')).toEqual({ kind: 'zipf', s: 1.2 });
  });

  it('rejects anything else', () => {
    for (const bad of ['zipf', 'zipf:0', 'zipf:-1', 'normal', 'zipf:x']) {
      expect(() => parseSkew(bad)).toThrow(/--skew/);
    }
  });
});

describe('seedRows', () => {
  const plan = (skew: string, records = 2_000) => {
    const providers = providerNames(5);

    return { records, providers, weights: weightsFor(5, parseSkew(skew)), seed: 7 };
  };

  it('is deterministic for the same seed and differs for another', () => {
    const a = [...seedRows(plan('zipf:1'))];
    const b = [...seedRows(plan('zipf:1'))];
    const c = [...seedRows({ ...plan('zipf:1'), seed: 8 })];

    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
  });

  it('spreads records evenly under uniform skew', () => {
    const counts = countByProvider(seedRows(plan('uniform', 5_000)));

    for (const count of counts.values()) expect(count).toBeGreaterThan(800);
    expect(counts.size).toBe(5);
  });

  it('makes the first provider the largest under zipf', () => {
    const counts = countByProvider(seedRows(plan('zipf:1.5', 5_000)));
    const sizes = providerNames(5).map((name) => counts.get(name) ?? 0);

    expect(sizes[0]).toBeGreaterThan(sizes[1] ?? 0);
    expect(sizes[1]).toBeGreaterThan(sizes[4] ?? 0);
  });

  it('builds provider endpoints and a small JSON body with consecutive ids', () => {
    const [first, second] = [...seedRows({ ...plan('uniform', 2), firstId: 10 })];

    expect(first?.id).toBe(10);
    expect(second?.id).toBe(11);
    expect(first?.endpoint).toBe(`/v1/providers/${first?.provider}/debts`);
    expect(JSON.parse(first?.body ?? '')).toEqual({ debtorId: 10, kind: 'debt_lookup' });
  });
});
