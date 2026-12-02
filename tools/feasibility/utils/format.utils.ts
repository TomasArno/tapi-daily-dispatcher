/** Right-aligns a value in a column of the given width. */
export const pad = (value: string | number, width: number): string => String(value).padStart(width);

/** Rounds to an integer with thousands separators; infinity prints as ∞. */
export const int = (value: number): string =>
  Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '∞';

/** Fixed-point text with the given number of decimals. */
export const fixed = (value: number, digits: number): string => value.toFixed(digits);
