export interface CappedBody {
  readonly text: string;
  /** True when the body was longer than the cap and `text` holds only its first bytes. */
  readonly truncated: boolean;
}
