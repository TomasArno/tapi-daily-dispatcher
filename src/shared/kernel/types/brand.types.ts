import type { brandTag, INVALID_VALUE_KIND } from '../constants/brand.constants.js';

/** Nominal typing: a branded string can only be produced by its parse/guard functions. */
export type Brand<T, Name extends string> = T & { readonly [brandTag]: Name };

/** Why a raw value was rejected by a parser: the type it was meant to be, the input and the reason. */
export interface InvalidValue {
  readonly kind: typeof INVALID_VALUE_KIND;
  readonly type: string;
  readonly raw: string;
  readonly reason: string;
}
