import type {
  HEALTH_EFFECT_KIND,
  OUTCOME_SCOPE,
  VERDICT,
} from '../constants/outcome-class.constants.js';

/** What an outcome means for the execution: done, done for good with an error, or try again. */
export type Verdict = (typeof VERDICT)[keyof typeof VERDICT];

/** Whether an outcome speaks about this record only or about the whole provider. */
export type OutcomeScope = (typeof OUTCOME_SCOPE)[keyof typeof OUTCOME_SCOPE];

/** How one outcome changes the provider's health (spec §6, ProviderHealth). */
export type HealthEffect =
  | { readonly kind: typeof HEALTH_EFFECT_KIND.RESET }
  | { readonly kind: typeof HEALTH_EFFECT_KIND.NONE }
  | { readonly kind: typeof HEALTH_EFFECT_KIND.RECORD_FAILURE; readonly cooldown: boolean }
  | {
      readonly kind: typeof HEALTH_EFFECT_KIND.PROVIDER_PAUSE;
      readonly retryAfterMs: number | null;
    };

/** The full reading of one outcome: verdict, scope and the effect it has on provider health. */
export interface OutcomeClass {
  readonly verdict: Verdict;
  readonly scope: OutcomeScope;
  readonly healthEffect: HealthEffect;
}
