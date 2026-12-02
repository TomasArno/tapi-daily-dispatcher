/** Resolves after `ms` milliseconds (immediately for a negative value). */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** A value drawn uniformly from `[min, max)` using the next number of the random stream. */
export const between = (random: () => number, [min, max]: readonly [number, number]): number =>
  min + random() * (max - min);
