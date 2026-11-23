import { describe, expect, it } from 'vitest';
import { addressKind, checkNavigationUrl } from './url-policy';

describe('checkNavigationUrl', () => {
  const PUBLIC = 'https://shop.example.com';
  const LAN = 'http://192.168.1.20:3000';

  it('allows http(s) pages, including third-party login pages', () => {
    expect(checkNavigationUrl('https://shop.example.com/cart', PUBLIC)).toBe('https://shop.example.com/cart');
    expect(checkNavigationUrl('https://accounts.google.com/o/oauth2', PUBLIC)).toContain('accounts.google.com');
  });

  it('rejects other schemes', () => {
    for (const u of ['file:///C:/Windows/win.ini', 'chrome://settings', 'javascript:alert(1)', 'data:text/html,hi', 'ftp://x.example.com']) {
      expect(() => checkNavigationUrl(u, PUBLIC), u).toThrow(/Only http and https/);
    }
  });

  it('always blocks cloud metadata and link-local addresses', () => {
    for (const u of ['http://169.254.169.254/latest/meta-data', 'http://metadata.google.internal/', 'http://[fe80::1]/', 'http://0.0.0.0/']) {
      expect(() => checkNavigationUrl(u, LAN), u).toThrow(/not allowed/);
    }
  });

  it('allows local and private hosts only for projects served from one', () => {
    expect(() => checkNavigationUrl('http://localhost:8686/api/v1/projects', PUBLIC)).toThrow(/local\/private/);
    expect(() => checkNavigationUrl('http://10.0.0.5/admin', PUBLIC)).toThrow(/local\/private/);
    expect(() => checkNavigationUrl('http://localhost:8686/', undefined)).toThrow(/local\/private/);
    expect(checkNavigationUrl('http://192.168.1.20:3000/login', LAN)).toBe('http://192.168.1.20:3000/login');
    expect(checkNavigationUrl('http://localhost:5173/', 'http://localhost:5173')).toBe('http://localhost:5173/');
    // With several project URLs (web version + admin panel), any local one allows local hosts.
    expect(checkNavigationUrl('http://localhost:4000/admin', [PUBLIC, 'http://localhost:4000'])).toBe('http://localhost:4000/admin');
    expect(() => checkNavigationUrl('http://localhost:4000/admin', [PUBLIC, 'https://admin.example.com'])).toThrow(/local\/private/);
  });

  it('rejects malformed URLs', () => {
    expect(() => checkNavigationUrl('not a url', PUBLIC)).toThrow(/Not a valid URL/);
  });
});

describe('addressKind', () => {
  it('classifies IPv4 and IPv6 addresses', () => {
    expect(addressKind('127.0.0.1')).toBe('loopback');
    expect(addressKind('10.1.2.3')).toBe('private');
    expect(addressKind('172.20.0.1')).toBe('private');
    expect(addressKind('172.32.0.1')).toBe('public');
    expect(addressKind('169.254.169.254')).toBe('link-local');
    expect(addressKind('8.8.8.8')).toBe('public');
    expect(addressKind('::1')).toBe('loopback');
    expect(addressKind('fd12::1')).toBe('private');
    expect(addressKind('::ffff:127.0.0.1')).toBe('loopback');
  });
});
