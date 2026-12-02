import type { CALL_OUTCOME_KIND, CallOutcome } from '../../../src/dispatch/index.js';
import type { MIX_KEYS } from '../constants/api.constants.js';
import type { ApiCall } from './observe.types.js';
import type { OutageWindow, ProviderProfile, ThrottleWindow } from './scenario.types.js';

/** A window resolved to absolute virtual time. */
export interface ActiveWindow<W> {
  readonly from: number;
  readonly until: number;
  readonly window: W;
}

/** One provider as the API sees it: its profile, latency multiplier and absolute windows. */
export interface ProviderSetup {
  readonly profile: ProviderProfile;
  readonly latencyScale: number;
  readonly outages: readonly ActiveWindow<OutageWindow>[];
  readonly throttles: readonly ActiveWindow<ThrottleWindow>[];
}

/** What the client will see, and when, for one call the API accepted. */
export interface CallPlan {
  readonly call: ApiCall;
  readonly outcome: CallOutcome;
  /** How long until the client stops waiting (answer or its own timeout). */
  readonly clientDelayMs: number;
}

/** One way the API can answer a call. */
export type Answer = (typeof MIX_KEYS)[number];

/** A call outcome that carries how long the client waited (every kind but a rejected request). */
export type TimedOutcome = Extract<CallOutcome, { readonly durationMs: number }>;

/** The HTTP kind of a call outcome. */
export type HttpOutcome = Extract<CallOutcome, { readonly kind: typeof CALL_OUTCOME_KIND.HTTP }>;
