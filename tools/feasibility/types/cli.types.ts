import type { COMMAND_KIND, SOURCE_KIND } from '../constants/cli.constants.js';
import type { CapacityOptions, ProviderLoad } from './capacity.types.js';

/** What to assess and how to present it, as resolved from the command line. */
export interface Plan {
  readonly source:
    | { readonly kind: typeof SOURCE_KIND.FILE; readonly file: string }
    | { readonly kind: typeof SOURCE_KIND.GENERATED; readonly loads: ProviderLoad[] };
  readonly options: CapacityOptions;
  readonly scale: number | null;
  readonly top: number | null;
  readonly json: boolean;
}

/** The outcome of reading the arguments: print help, run a plan, or report a mistake. */
export type Command =
  | { readonly kind: typeof COMMAND_KIND.HELP }
  | { readonly kind: typeof COMMAND_KIND.RUN; readonly plan: Plan }
  | { readonly kind: typeof COMMAND_KIND.ERROR; readonly message: string };
