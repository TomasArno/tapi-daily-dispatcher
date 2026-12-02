/** The p-th percentile (0..1) of the values, 0 when there are none. */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;

  const sorted = [...values].sort((a, b) => a - b);

  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
}

/** Right-aligns a cell to `width` characters. */
export function pad(text: string | number, width: number): string {
  return String(text).padStart(width);
}

/** Milliseconds as seconds with one decimal, e.g. `2.5s`. */
export function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}
