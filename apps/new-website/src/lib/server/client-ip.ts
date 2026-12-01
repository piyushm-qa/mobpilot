import "server-only";
import { isIP } from "node:net";

/**
 * The visitor's IP, for the API's per-IP rate limits and sign-in lockout.
 *
 * `next start` fills X-Forwarded-For with the socket address only when the request has none, and
 * keeps a client-sent header as it is. So the address is taken by position: with `hops` proxies in
 * front of this site, each appending what it saw, the visitor is `hops` entries from the end. With
 * 0 hops (local development only, enforced in env.ts) the last entry is the socket address.
 * Returns null rather than a value that is not an IP.
 */
export function clientIpFrom(forwardedFor: string | null | undefined, hops: number): string | null {
  if (!forwardedFor) return null;
  const parts = forwardedFor
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const index = hops === 0 ? parts.length - 1 : parts.length - hops;
  if (index < 0 || index >= parts.length) return null;
  return normalizeIp(parts[index]);
}

function normalizeIp(raw: string): string | null {
  let ip = raw;
  if (ip.startsWith("[")) {
    // [2001:db8::1]:443
    const end = ip.indexOf("]");
    if (end === -1) return null;
    ip = ip.slice(1, end);
  } else if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    // 203.0.113.9:51234
    ip = ip.slice(0, ip.lastIndexOf(":"));
  }
  if (ip.toLowerCase().startsWith("::ffff:") && isIP(ip.slice(7)) === 4) ip = ip.slice(7);
  return isIP(ip) ? ip : null;
}
