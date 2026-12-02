import { SeededRandom } from '../../infrastructure/in-memory/index.js';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { UNKNOWN_PROVIDER, ZIPF_SKEW } from './constants/seed-plan.constants.js';
import type { SeedPlan, SeedRow, Skew } from './types/seed-plan.types.js';
import { SKEW_KIND } from '../../shared/kernel/index.js';

/** Parses `--skew`: "uniform" or "zipf:<s>" with s > 0; throws on anything else. */
export function parseSkew(raw: string): Skew {
  if (raw === SKEW_KIND.UNIFORM) return { kind: SKEW_KIND.UNIFORM };

  const match = ZIPF_SKEW.exec(raw);
  const s = match === null ? Number.NaN : Number(match[1]);

  if (!Number.isFinite(s) || s <= 0) {
    throw new AppError(ERROR_CODE.INVALID_SKEW, { raw });
  }

  return { kind: SKEW_KIND.ZIPF, s };
}

/** `provider-01`, `provider-02`...: zero-padded so they sort in creation order. */
export function providerNames(count: number): string[] {
  const width = Math.max(2, String(count).length);

  return Array.from(
    { length: count },
    (_unused, i) => `provider-${String(i + 1).padStart(width, '0')}`,
  );
}

/** Zipf weight of rank r (1-based) is 1/r^s: the first provider is the biggest. */
export function weightsFor(count: number, skew: Skew): number[] {
  return Array.from({ length: count }, (_unused, i) =>
    skew.kind === SKEW_KIND.UNIFORM ? 1 : 1 / (i + 1) ** skew.s,
  );
}

/**
 * The rows to insert, lazily and in order. The same plan always yields the same rows (seeded
 * PRNG), so a demo or a bug report can be replayed exactly.
 */
export function* seedRows(plan: SeedPlan): Generator<SeedRow> {
  if (plan.providers.length === 0 || plan.providers.length !== plan.weights.length) {
    throw new AppError(ERROR_CODE.INVALID_SEED_PLAN, undefined);
  }

  const total = plan.weights.reduce((sum, w) => sum + w, 0);
  const cumulative = plan.weights.reduce<number[]>(
    (edges, weight) => [...edges, (edges.at(-1) ?? 0) + weight / total],
    [],
  );
  const random = new SeededRandom(plan.seed);
  const firstId = plan.firstId ?? 1;

  for (let i = 0; i < plan.records; i++) {
    const draw = random.next();
    const index = cumulative.findIndex((edge) => draw < edge);
    const provider =
      plan.providers[index === -1 ? plan.providers.length - 1 : index] ?? UNKNOWN_PROVIDER;
    const id = firstId + i;

    yield {
      id,
      provider,
      endpoint: `/v1/providers/${provider}/debts`,
      body: JSON.stringify({ debtorId: id, kind: 'debt_lookup' }),
    };
  }
}
