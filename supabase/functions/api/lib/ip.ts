import { isIP } from "node:net";
import { env } from "./env.ts";
import { sameSecret } from "./crypto.ts";

const normalize = (value: string | undefined): string | null => {
  const v = (value ?? "").trim();
  if (v.startsWith("::ffff:") && isIP(v.slice(7)) === 4) return v.slice(7);
  return isIP(v) ? v : null;
};

/**
 * The client's address, for rate limits, sign-in pauses, sessions and the audit log.
 *
 * - Through the website: Vercel proxies /api/* here (deploy/vercel/deploy.mjs) with the visitor's
 *   address in x-vercel-forwarded-for and the shared secret in x-mobpilot-proxy. The address is
 *   trusted only with the secret, because anyone can call the function directly and send that
 *   header. The last entry counts: if Vercel appends rather than replaces, it is the one Vercel added.
 * - Otherwise cf-connecting-ip, which Supabase's edge sets from the connection itself.
 * - The local stack has no such edge: the last X-Forwarded-For hop, appended by its gateway.
 */
export const clientIp = (header: (name: string) => string | undefined): string => {
  if (env.PROXY_SECRET) {
    const presented = header("x-mobpilot-proxy");
    if (presented && sameSecret(presented, env.PROXY_SECRET)) {
      const hops = (header("x-vercel-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const forwarded = normalize(hops[hops.length - 1]);
      if (forwarded) return forwarded;
    }
  }
  const edge = normalize(header("cf-connecting-ip"));
  if (edge) return edge;
  const hops = (header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return normalize(hops[hops.length - 1]) ?? "unknown";
};

const expandIPv6 = (ip: string): string[] => {
  const [head, tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = ip.includes("::") && tail ? tail.split(":") : [];
  const fill = ip.includes("::") ? new Array(8 - left.length - right.length).fill("0") : [];
  return [...left, ...fill, ...right].map((g) => g.padStart(4, "0").toLowerCase());
};

/**
 * The rate-limit key of an address. IPv6 addresses count per /56 network, so one host cannot
 * rotate through its addresses; IPv4 addresses count on their own.
 */
export const ipKeyGenerator = (ip: string): string => {
  if (isIP(ip) !== 6) return ip;
  const groups = expandIPv6(ip);
  if (groups.length !== 8) return ip;
  return `${groups[0]}:${groups[1]}:${groups[2]}:${groups[3].slice(0, 2)}00::/56`;
};
