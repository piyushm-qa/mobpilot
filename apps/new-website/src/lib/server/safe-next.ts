import "server-only";

/**
 * Where to go after signing in. Only relative paths inside the signed-in area are accepted, so a
 * `?next=` value can never send the visitor to another site (auth-and-security.md:174-176).
 */
const ALLOWED_PREFIXES = ["/account"];
export const DEFAULT_AFTER_SIGN_IN = "/account";

export function safeNext(value: unknown, fallback: string = DEFAULT_AFTER_SIGN_IN): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  // Reject protocol-relative (//host), backslash tricks (/\host) and control characters.
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  let url: URL;
  try {
    url = new URL(value, "http://same.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://same.invalid") return fallback;
  const allowed = ALLOWED_PREFIXES.some((prefix) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
  return allowed ? `${url.pathname}${url.search}` : fallback;
}
