/**
 * Removes secrets from text before it is logged, stored or exported.
 *
 * Two layers: exact values the caller knows are secret (tokens, test-account
 * passwords) and patterns for common credential formats. Patterns are a safety
 * net, not a guarantee, so known values should always be passed in.
 */

const MASK = '[REDACTED]';

const PATTERNS: [RegExp, (m: string, ...g: string[]) => string][] = [
  // Authorization headers and bearer tokens.
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, (_m, scheme) => `${scheme} ${MASK}`],
  // JSON Web Tokens.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, () => MASK],
  // key=value / "key": "value" for secret-sounding keys.
  [/(["']?\b(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|client[_-]?secret|otp|pin)\b["']?\s*[:=]\s*)(["']?)([^"'\s&,;}]{1,200})\2/gi,
    (_m, k, q) => `${k}${q}${MASK}${q}`],
  // "OTP 123456", "Enter the code 123456", "verification code: 4821", "PIN is 1234".
  // Plain "error code 500" is left alone: error codes matter in bug reports.
  [/\b(OTP|one[- ]time (?:password|passcode|code)|(?:the|verification|otp|reset|security|sms|login|confirmation|access) code|PIN)(\s*(?:is|:|=|of)?\s*)(\d{4,8})\b/gi,
    (_m, label, sep) => `${label}${sep}${MASK}`],
  // Provider key formats.
  [/\bAKIA[0-9A-Z]{16}\b/g, () => MASK],                       // AWS access key id
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, () => MASK], // Stripe
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, () => MASK],              // GitHub
  [/\bAIza[0-9A-Za-z_-]{35}\b/g, () => MASK],                   // Google API key
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, () => MASK],           // Slack
];

/** Luhn check, so only plausible card numbers are masked (not every long number). */
function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function redactSecrets(text: string, knownSecrets: Iterable<string> = []): string {
  let out = text;
  // Longest first, so a secret that contains another is masked whole.
  const known = [...knownSecrets].filter((s) => s && s.length >= 4).sort((a, b) => b.length - a.length);
  for (const s of known) out = out.split(s).join(MASK);
  for (const [re, fn] of PATTERNS) out = out.replace(re, fn as (m: string) => string);
  out = out.replace(/\b\d(?:[ -]?\d){12,18}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhn(digits) ? MASK : m;
  });
  return out;
}

/** Masks token-like query parameters in a URL or path (for request logs). */
export function redactUrl(url: string): string {
  return url.replace(/([?&](?:token|sig|signature|api[_-]?key|access_token|password)=)[^&#]*/gi, `$1${MASK}`);
}
