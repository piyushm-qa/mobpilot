import { describe, expect, it } from 'vitest';
import { redactSecrets, redactUrl } from './redact';

describe('redactSecrets', () => {
  it('masks values the caller knows are secret, longest first', () => {
    expect(redactSecrets('login as qa@shop.test with Hunter2!pw and Hunter2', ['Hunter2', 'Hunter2!pw'])).toBe('login as qa@shop.test with [REDACTED] and [REDACTED]');
  });

  it('masks common credential formats', () => {
    const cases: [string, string][] = [
      ['Authorization: Bearer abcdef1234567890xyz', 'Authorization: Bearer [REDACTED]'],
      ['password=Secret123&user=a', 'password=[REDACTED]&user=a'],
      ['{"password": "Secret123", "user": "a"}', '{"password": "[REDACTED]", "user": "a"}'],
      ["api_key: 'k-123456'", "api_key: '[REDACTED]'"],
      ['otp=482913', 'otp=[REDACTED]'],
      ['key AKIAIOSFODNN7EXAMPLE end', 'key [REDACTED] end'],
      ['sk_live_51HabcdefGHIJKLmnop', '[REDACTED]'],
      ['token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'token [REDACTED]'],
      ['card 4111 1111 1111 1111 ok', 'card [REDACTED] ok'],
    ];
    for (const [input, expected] of cases) expect(redactSecrets(input), input).toBe(expected);
  });

  it('leaves ordinary text and non-card numbers alone', () => {
    expect(redactSecrets('Order 1234567890123 total 42')).toBe('Order 1234567890123 total 42');
    expect(redactSecrets('Tap the Login button')).toBe('Tap the Login button');
  });
});

describe('redactUrl', () => {
  it('masks token-like query parameters', () => {
    expect(redactUrl('/api/v1/events?token=abc123&x=1')).toBe('/api/v1/events?token=[REDACTED]&x=1');
    expect(redactUrl('/a?x=1&sig=zzz')).toBe('/a?x=1&sig=[REDACTED]');
    expect(redactUrl('/api/v1/projects')).toBe('/api/v1/projects');
  });
});
