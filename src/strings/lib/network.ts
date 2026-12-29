import { defineStrings } from '@/lib/strings';

export const s = defineStrings('lib/network', {
  noUrl: 'Enter a URL to send the request to.',
  badUrl: 'That URL is not valid.',
  badUrlDetail: 'Enter a full http:// or https:// address.',
  badScheme: (scheme: string) => `Only http:// and https:// URLs are supported (got ${scheme}:).`,
  bodyNotAllowed: (method: string) => `${method} requests cannot include a body.`,
  invalidHeader: (name: string) => `The header “${name}” could not be sent.`,
  timedOut: (seconds: number) => `The request timed out after ${seconds} s.`,
  cspBlocked: 'This page’s Content Security Policy blocked the request.',
  cspBlockedDetail:
    'Reload the HTTP Client page directly so its network policy takes effect, then send the request again.',
  corsOrNetwork: 'The browser could not complete this request.',
  corsOrNetworkDetail:
    'The server may be unreachable, using an untrusted certificate, or blocking cross-origin browser requests (CORS). Export as cURL to run it outside the browser.',
});
