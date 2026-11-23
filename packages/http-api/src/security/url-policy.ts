import { isIP } from 'node:net';
import { HttpError } from '../util';

/**
 * URL checks for places where MobPilot fetches or navigates on someone's behalf
 * (the agent's live browser, webhooks, Jira). Hostname-based; callers that send
 * data out (webhooks) should also check the resolved address with `isBlockedAddress`.
 */

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata', 'instance-data', 'metadata.azure.com']);

/** Classifies an IP literal. */
export function addressKind(ip: string): 'loopback' | 'private' | 'link-local' | 'public' | 'unspecified' {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    if (a === 127) return 'loopback';
    if (a === 0) return 'unspecified';
    if (a === 169 && b === 254) return 'link-local'; // includes 169.254.169.254 (cloud metadata)
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return 'private';
    return 'public';
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === '::1') return 'loopback';
    if (x === '::') return 'unspecified';
    if (/^fe[89ab]/.test(x)) return 'link-local';
    if (/^f[cd]/.test(x)) return 'private';
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(x);
    if (mapped) return addressKind(mapped[1]!);
    return 'public';
  }
  return 'public';
}

function hostKind(hostname: string): 'loopback' | 'private' | 'link-local' | 'metadata' | 'public' | 'unspecified' {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (METADATA_HOSTS.has(h)) return 'metadata';
  if (h === 'localhost' || h.endsWith('.localhost')) return 'loopback';
  if (isIP(h)) return addressKind(h);
  if (h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || !h.includes('.')) return 'private';
  return 'public';
}

/**
 * Where the agent's live browser may go. http(s) only; never metadata or link-local
 * addresses; local/private hosts only when the project itself is served from one
 * (a dev or staging server on the LAN). Public sites stay reachable because real
 * flows pass through third-party login and payment pages.
 */
export function checkNavigationUrl(url: string, projectUrls?: string | string[]): string {
  let u: URL;
  try { u = new URL(url); } catch { throw new HttpError(400, `Not a valid URL: ${url}`); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new HttpError(400, `Only http and https pages can be opened (got ${u.protocol}).`);
  }
  const kind = hostKind(u.hostname);
  if (kind === 'metadata' || kind === 'link-local' || kind === 'unspecified') {
    throw new HttpError(400, `${u.hostname} is not allowed (cloud metadata / link-local addresses are blocked).`);
  }
  if (kind === 'loopback' || kind === 'private') {
    // Local hosts are allowed when one of the project's own URLs is local (e.g. a dev server).
    const hosts = (Array.isArray(projectUrls) ? projectUrls : projectUrls ? [projectUrls] : []).flatMap((p) => {
      try { return [new URL(p).hostname]; } catch { return []; }
    });
    if (!hosts.some((h) => { const k = hostKind(h); return k === 'loopback' || k === 'private'; })) {
      throw new HttpError(400, `${u.hostname} is a local/private address and this project's URL is public; local hosts are only allowed for projects served from one.`);
    }
  }
  return u.toString();
}
