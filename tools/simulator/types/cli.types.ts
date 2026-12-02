import type { COMMAND_KIND, FLAG_NAMES } from '../constants/cli.constants.js';
import type { Scenario } from './scenario.types.js';

/** What the command line asked for, already parsed and validated. */
export type Command =
  | { readonly kind: typeof COMMAND_KIND.HELP }
  | { readonly kind: typeof COMMAND_KIND.LIST }
  | {
      readonly kind: typeof COMMAND_KIND.RUN;
      readonly scenarios: readonly Scenario[];
      readonly json: boolean;
    }
  | { readonly kind: typeof COMMAND_KIND.ERROR; readonly message: string };

/** Name of an integer flag that overrides a scenario field. */
export type FlagName = (typeof FLAG_NAMES)[number];
