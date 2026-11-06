import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { HttpError } from '../util';
import { addressKind } from './url-policy';

/**
 * Requests MobPilot sends out on the user's behalf (webhooks, Jira, ClickUp).
 * https anywhere, plain http only to this machine, and never to link-local or
 * cloud-metadata addresses, checked again after DNS resolution so a hostname
 * that resolves to 169.254.169.254 is refused too. Every request has a timeout.
 */

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata.azure.com', 'instance-data']);

export type Lookup = (host: string) => Promise<{ address: string }[]>;
const defaultLookup: Lookup = (host) => dnsLookup(host, { all: true, verbatim: true });

export function checkOutboundUrl(raw: string): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new HttpError(400, `Not a valid URL: ${raw}`); }
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (METADATA_HOSTS.has(host)) throw new HttpError(400, `${host} is not allowed (cloud metadata).`);
  const loopback = host === 'localhost' || (isIP(host) > 0 && addressKind(host) === 'loopback');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) {
    throw new HttpError(400, 'Use an https:// URL (plain http is only allowed to this computer).');
  }
  if (isIP(host)) {
    const kind = addressKind(host);
    if (kind === 'link-local' || kind === 'unspecified') throw new HttpError(400, `${host} is not allowed (link-local / metadata address).`);
  }
  return u;
}

export async function assertResolvesSafely(host: string, lookup: Lookup = defaultLookup): Promise<void> {
  const h = host.replace(/^\[|\]$/g, '');
  const addrs = isIP(h) ? [{ address: h }] : await lookup(h).catch(() => [] as { address: string }[]);
  if (!addrs.length) throw new HttpError(400, `Could not resolve ${host}.`);
  for (const { address } of addrs) {
    const kind = addressKind(address);
    if (kind === 'link-local' || kind === 'unspecified') throw new HttpError(400, `${host} resolves to a blocked address (${address}).`);
  }
}

export interface SafeFetchOptions {
  timeoutMs?: number;
  lookup?: Lookup;
  fetchImpl?: typeof fetch;
}

/** A `fetch` with the outbound rules above and a timeout; drop-in for the integrations' `doFetch`. */
export function makeSafeFetch(opts: SafeFetchOptions = {}): typeof fetch {
  const { timeoutMs = 15_000, lookup = defaultLookup, fetchImpl = fetch } = opts;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const u = checkOutboundUrl(url);
    await assertResolvesSafely(u.hostname, lookup);
    const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    // Redirects could lead anywhere; outbound calls don't follow them.
    return fetchImpl(input, { ...init, signal, redirect: 'manual' });
  }) as typeof fetch;
}
