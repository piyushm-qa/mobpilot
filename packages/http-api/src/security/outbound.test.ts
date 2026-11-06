import { describe, expect, it } from 'vitest';
import { assertResolvesSafely, checkOutboundUrl, makeSafeFetch, type Lookup } from './outbound';

const resolvesTo = (address: string): Lookup => async () => [{ address }];

describe('checkOutboundUrl', () => {
  it('allows https anywhere and http only to this computer', () => {
    expect(checkOutboundUrl('https://acme.atlassian.net').hostname).toBe('acme.atlassian.net');
    expect(checkOutboundUrl('https://10.0.0.5/jira').hostname).toBe('10.0.0.5'); // on-prem over https
    expect(checkOutboundUrl('http://127.0.0.1:9000/hook').port).toBe('9000');
    expect(checkOutboundUrl('http://localhost:9000/hook').hostname).toBe('localhost');
    expect(() => checkOutboundUrl('http://hooks.example.com/x')).toThrow(/https/);
    expect(() => checkOutboundUrl('ftp://x.example.com')).toThrow(/https/);
  });

  it('blocks metadata and link-local targets', () => {
    for (const u of ['https://169.254.169.254/latest', 'https://metadata.google.internal/', 'https://[fe80::1]/', 'https://0.0.0.0/']) {
      expect(() => checkOutboundUrl(u), u).toThrow(/not allowed/);
    }
  });
});

describe('assertResolvesSafely', () => {
  it('refuses hostnames that resolve to a metadata/link-local address (DNS rebinding)', async () => {
    await expect(assertResolvesSafely('evil.example.com', resolvesTo('169.254.169.254'))).rejects.toThrow(/blocked address/);
    await expect(assertResolvesSafely('ok.example.com', resolvesTo('93.184.216.34'))).resolves.toBeUndefined();
    await expect(assertResolvesSafely('nx.example.com', async () => [])).rejects.toThrow(/Could not resolve/);
  });
});

describe('makeSafeFetch', () => {
  it('never sends a request to a blocked target, and sets a timeout and manual redirects otherwise', async () => {
    const seen: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => { seen.push({ url, init }); return new Response('ok'); }) as typeof fetch;
    const safe = makeSafeFetch({ fetchImpl, lookup: resolvesTo('93.184.216.34'), timeoutMs: 50 });
    await expect(safe('http://hooks.example.com/x')).rejects.toThrow(/https/);
    await expect(makeSafeFetch({ fetchImpl, lookup: resolvesTo('169.254.169.254') })('https://rebind.example.com/')).rejects.toThrow(/blocked/);
    expect(seen).toEqual([]);

    await safe('https://api.clickup.com/api/v2/list/1', { headers: { Authorization: 'x' } });
    expect(seen).toHaveLength(1);
    expect(seen[0]!.init?.redirect).toBe('manual');
    expect(seen[0]!.init?.signal).toBeInstanceOf(AbortSignal);
  });
});
