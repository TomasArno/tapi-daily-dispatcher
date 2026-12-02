import { BEARER_SCHEME, HTTP_HEADER } from '../../../infrastructure/http/index.js';

/** The `WWW-Authenticate` header that tells a caller which scheme the API expects. */
export function bearerChallenge(): Readonly<Record<string, string>> {
  return { [HTTP_HEADER.WWW_AUTHENTICATE]: BEARER_SCHEME };
}

/** Detail of an execution-not-found problem: it names the record and day that were asked for. */
export function executionNotFoundDetail(recordId: string, date: string): string {
  return `no execution of ${recordId} on ${date}`;
}
