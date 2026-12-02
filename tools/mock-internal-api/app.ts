import type { FastifyInstance, FastifyReply } from 'fastify';
import Fastify from 'fastify';

import { MOCK_HEADER, MOCK_STATUS } from './constants/http.constants.js';
import { MOCK_ERROR } from './constants/app.constants.js';
import type { MockApiOptions } from './types/app.types.js';
import { between, sleep } from './utils/app.utils.js';
import { applyPatch, pickOutcome, probabilityTotal } from './profile.js';
import { DEFAULT_PROFILE, HANG_OUTCOME } from './constants/profile.constants.js';
import { profilesRequestSchema } from './schemas/profile.schemas.js';
import type { Outcome, Profile } from './types/profile.types.js';
import { hashString, mulberry32 } from './rng.js';
import { InFlightTracker } from './tracker.js';

/**
 * The internal API of the challenge, simulated (spec §12): `POST /*` with the provider in the
 * `X-Provider` header, two-stage latency per provider, and a tracker that records every moment
 * two calls to the same provider overlap. It is the oracle for invariant I1 in the E2E test and
 * the demo.
 */
export function buildMockApi(options: MockApiOptions = {}): FastifyInstance {
  const seed = options.seed ?? 1;
  let defaultProfile = options.defaultProfile ?? DEFAULT_PROFILE;
  const profiles = new Map<string, Profile>(Object.entries(options.providers ?? {}));
  const streams = new Map<string, () => number>();
  const tracker = new InFlightTracker();

  /** The profile in force for a provider: its own, or the default. */
  const profileOf = (provider: string): Profile => profiles.get(provider) ?? defaultProfile;

  /**
   * The random stream of a provider, created on its first call: its outcome sequence does not
   * depend on how calls of other providers interleave with it.
   */
  const draw = (provider: string): (() => number) => {
    const existing = streams.get(provider);

    if (existing !== undefined) return existing;

    const created = mulberry32(seed ^ hashString(provider));

    streams.set(provider, created);

    return created;
  };

  const app = Fastify({ logger: false, bodyLimit: 1_048_576 });

  // Any content type is accepted, since the mock does not care what the body is.
  app.addContentTypeParser('*', { parseAs: 'string' }, (_request, body, done) => done(null, body));

  app.get('/health', () => ({ status: 'ok' }));
  app.get('/__admin/stats', () => tracker.snapshot());
  app.get('/__admin/profiles', () => ({
    default: defaultProfile,
    providers: Object.fromEntries(profiles),
  }));

  app.post('/__admin/profiles', (request, reply) => {
    const parsed = profilesRequestSchema.safeParse(request.body ?? {});

    if (!parsed.success) {
      return reply
        .status(MOCK_STATUS.BAD_REQUEST)
        .send({ error: MOCK_ERROR.INVALID_PROFILES, issues: parsed.error.issues });
    }

    const nextDefault =
      parsed.data.default === undefined
        ? defaultProfile
        : applyPatch(defaultProfile, parsed.data.default);
    const next = new Map<string, Profile>(
      Object.entries(parsed.data.providers ?? {}).map(([provider, patch]) => [
        provider,
        applyPatch(profiles.get(provider) ?? nextDefault, patch),
      ]),
    );
    const tooLikely = [nextDefault, ...next.values()].some((p) => probabilityTotal(p) > 1);

    if (tooLikely) {
      return reply
        .status(MOCK_STATUS.BAD_REQUEST)
        .send({ error: MOCK_ERROR.PROBABILITIES_TOO_HIGH });
    }

    defaultProfile = nextDefault;
    for (const [provider, profile] of next) profiles.set(provider, profile);

    return { default: defaultProfile, providers: Object.fromEntries(profiles) };
  });

  app.post('/__admin/reset', (request) => {
    tracker.reset();
    streams.clear();
    const body = request.body;
    const alsoProfiles =
      typeof body === 'object' && body !== null && 'profiles' in body && body.profiles === true;

    if (alsoProfiles) {
      profiles.clear();
      defaultProfile = options.defaultProfile ?? DEFAULT_PROFILE;
    }

    return { reset: true, profiles: alsoProfiles };
  });

  app.post('/*', async (request, reply) => {
    const header = request.headers[MOCK_HEADER.PROVIDER];
    const provider = typeof header === 'string' && header.length > 0 ? header : null;

    if (provider === null)
      return reply
        .status(MOCK_STATUS.BAD_REQUEST)
        .send({ error: MOCK_ERROR.MISSING_PROVIDER_HEADER });

    const key = request.headers[MOCK_HEADER.IDEMPOTENCY_KEY];
    const profile = profileOf(provider);
    const random = draw(provider);
    const outcome = pickOutcome(profile, random());
    const stage1 = between(random, profile.stage1Ms);
    const stage2 = between(random, profile.stage2Ms);

    tracker.begin(provider, typeof key === 'string' ? key : null);

    try {
      if (outcome === HANG_OUTCOME) {
        // The caller may give up, but the work downstream goes on and stays in flight until hangMs.
        await sleep(profile.hangMs);
      } else {
        await sleep(stage1);
        await sleep(stage2);
      }
    } finally {
      // The downstream work is over before the answer leaves, so the next call never overlaps it.
      tracker.end(provider, String(outcome));
    }

    if (outcome === HANG_OUTCOME) {
      return reply
        .status(MOCK_STATUS.GATEWAY_TIMEOUT)
        .send({ error: MOCK_ERROR.UPSTREAM_TIMED_OUT });
    }

    return respond(reply, outcome, profile, provider);
  });

  return app;
}

/** Writes the response of a finished call: the body and headers that go with its outcome. */
function respond(reply: FastifyReply, outcome: Outcome, profile: Profile, provider: string) {
  switch (outcome) {
    case MOCK_STATUS.OK:
      return reply.status(MOCK_STATUS.OK).send({ ok: true, provider, result: { balance: 0 } });
    case MOCK_STATUS.BAD_REQUEST:
      return reply.status(MOCK_STATUS.BAD_REQUEST).send({ error: MOCK_ERROR.BAD_REQUEST });
    case MOCK_STATUS.UNAUTHORIZED:
      return reply.status(MOCK_STATUS.UNAUTHORIZED).send({ error: MOCK_ERROR.UNAUTHORIZED });
    case MOCK_STATUS.TOO_MANY_REQUESTS:
      return reply
        .status(MOCK_STATUS.TOO_MANY_REQUESTS)
        .header(MOCK_HEADER.RETRY_AFTER, String(profile.retryAfterSeconds))
        .send({ error: MOCK_ERROR.TOO_MANY_REQUESTS });
    case MOCK_STATUS.INTERNAL_SERVER_ERROR:
      return reply
        .status(MOCK_STATUS.INTERNAL_SERVER_ERROR)
        .send({ error: MOCK_ERROR.INTERNAL_ERROR });
    case MOCK_STATUS.SERVICE_UNAVAILABLE:
      return reply
        .status(MOCK_STATUS.SERVICE_UNAVAILABLE)
        .header(MOCK_HEADER.RETRY_AFTER, String(profile.retryAfterSeconds))
        .send({ error: MOCK_ERROR.UNAVAILABLE });
    case HANG_OUTCOME:
      return reply
        .status(MOCK_STATUS.GATEWAY_TIMEOUT)
        .send({ error: MOCK_ERROR.UPSTREAM_TIMED_OUT });
  }
}
