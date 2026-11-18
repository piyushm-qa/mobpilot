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
      ['Existing account; Dev OTP 123456; build 1.0.0 (7).', 'Existing account; Dev OTP [REDACTED]; build 1.0.0 (7).'],
      ['Enter the verification code: 4821', 'Enter the verification code: [REDACTED]'],
      ['PIN is 1234', 'PIN is [REDACTED]'],
      ['Enter the code 123456', 'Enter the [REDACTED]'.replace('[REDACTED]', 'code [REDACTED]')],
      ['Type the reset code: 998877 and submit', 'Type the reset code: [REDACTED] and submit'],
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
    expect(redactSecrets('Server returned error code 50012')).toBe('Server returned error code 50012');
  });
});

describe('redactUrl', () => {
  it('masks token-like query parameters', () => {
    expect(redactUrl('/api/v1/events?token=abc123&x=1')).toBe('/api/v1/events?token=[REDACTED]&x=1');
    expect(redactUrl('/a?x=1&sig=zzz')).toBe('/a?x=1&sig=[REDACTED]');
    expect(redactUrl('/api/v1/projects')).toBe('/api/v1/projects');
  });
});

describe('composeBugTitle', () => {
  it('builds "Module – Platform – Environment – summary" and accepts a [Module] prefix', async () => {
    const { composeBugTitle, platformLabel } = await import('./index');
    expect(composeBugTitle('Farmer Profile Setup', 'Mobile', 'Dev', 'Country and Phone Country Code Synchronization Requires Verification'))
      .toBe('Farmer Profile Setup – Mobile – Dev – Country and Phone Country Code Synchronization Requires Verification');
    expect(composeBugTitle(undefined, 'Web', 'UAT', '[Cart] Total wrong')).toBe('Cart – Web – UAT – Total wrong');
    expect(composeBugTitle(undefined, 'Mobile', 'Dev', 'Total wrong')).toBe('Mobile – Dev – Total wrong');
    // Already in the final format: unchanged (nothing doubled).
    expect(composeBugTitle('Cart', 'Web', 'UAT', 'Cart – Web – UAT – Total wrong')).toBe('Cart – Web – UAT – Total wrong');
    expect(platformLabel({ platform: 'android' })).toBe('Mobile');
    expect(platformLabel({ platform: 'android' }, 'web')).toBe('Web');
    expect(platformLabel({ platform: 'web' })).toBe('Web');
  });
});
