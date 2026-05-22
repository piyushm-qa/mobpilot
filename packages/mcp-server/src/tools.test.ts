import { describe, it, expect } from 'vitest';
import { buildTools } from './tools.js';
import type { ApiClient } from './api-client.js';

// A fake ApiClient that records calls and returns canned values.
function fakeApi(): { api: ApiClient; calls: string[] } {
  const calls: string[] = [];
  const api = {
    listDevices: async () => { calls.push('listDevices'); return [{ id: 'EMU1' }]; },
    executeDsl: async (d: string) => { calls.push(`executeDsl:${d}`); return { status: 'passed' }; },
    screenshot: async () => { calls.push('screenshot'); return Buffer.from([1, 2, 3]); },
  } as unknown as ApiClient;
  return { api, calls };
}

describe('buildTools', () => {
  it('exposes the expected tool names', () => {
    const names = buildTools(fakeApi().api).map((t) => t.name);
    expect(names).toContain('list_devices');
    expect(names).toContain('execute_dsl');
    expect(names).toContain('get_screenshot');
    expect(names).toContain('test_run');
    expect(names.length).toBe(13);
  });

  it('list_devices handler returns the API result as JSON text', async () => {
    const { api, calls } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'list_devices')!;
    const result = await tool.handler({});
    expect(calls).toContain('listDevices');
    expect(result.content[0]).toEqual({ type: 'text', text: JSON.stringify([{ id: 'EMU1' }]) });
  });

  it('get_screenshot handler returns an image content block', async () => {
    const { api } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'get_screenshot')!;
    const result = await tool.handler({ deviceId: 'EMU1' });
    expect(result.content[0]).toEqual({
      type: 'image', data: Buffer.from([1, 2, 3]).toString('base64'), mimeType: 'image/png',
    });
  });

  it('execute_dsl handler forwards deviceId and script', async () => {
    const { api, calls } = fakeApi();
    const tool = buildTools(api).find((t) => t.name === 'execute_dsl')!;
    const result = await tool.handler({ deviceId: 'EMU1', script: { version: 1 } });
    expect(calls).toContain('executeDsl:EMU1');
    expect(result.content[0]!.type).toBe('text');
  });
});
