import { MOCK_STATUS } from './constants/http.constants.js';
import { OUTCOME_ORDER } from './constants/profile.constants.js';
import type { Outcome, Profile, ProfilePatch } from './types/profile.types.js';

/** Overlays the fields present in the patch on a profile; the rest keep their value. */
export function applyPatch(base: Profile, patch: ProfilePatch): Profile {
  return {
    stage1Ms: patch.stage1Ms ?? base.stage1Ms,
    stage2Ms: patch.stage2Ms ?? base.stage2Ms,
    p400: patch.p400 ?? base.p400,
    p401: patch.p401 ?? base.p401,
    p429: patch.p429 ?? base.p429,
    p500: patch.p500 ?? base.p500,
    p503: patch.p503 ?? base.p503,
    pHang: patch.pHang ?? base.pHang,
    hangMs: patch.hangMs ?? base.hangMs,
    retryAfterSeconds: patch.retryAfterSeconds ?? base.retryAfterSeconds,
  };
}

/** The probabilities add up to at most 1, otherwise the 200 share would be negative. */
export function probabilityTotal(profile: Profile): number {
  return OUTCOME_ORDER.reduce((sum, [key]) => sum + profile[key], 0);
}

/**
 * Maps a uniform draw in [0, 1) to an outcome by walking the cumulative probabilities in
 * `OUTCOME_ORDER`; a draw past all of them is a 200.
 */
export function pickOutcome(profile: Profile, draw: number): Outcome {
  const edges = OUTCOME_ORDER.reduce<{ edge: number; outcome: Outcome }[]>(
    (acc, [key, outcome]) => [...acc, { edge: (acc.at(-1)?.edge ?? 0) + profile[key], outcome }],
    [],
  );

  return edges.find(({ edge }) => draw < edge)?.outcome ?? MOCK_STATUS.OK;
}
