import type { Profile } from './profile.types.js';

/** Starting state of a mock API; everything is optional. */
export interface MockApiOptions {
  /** Seed of the per-provider random streams; the same seed replays the same outcomes. */
  readonly seed?: number;
  /** Behaviour of every provider without a profile of its own. */
  readonly defaultProfile?: Profile;
  /** Profiles of specific providers, by provider id. */
  readonly providers?: Readonly<Record<string, Profile>>;
}
