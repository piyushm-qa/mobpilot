const JSON_HEADERS = { 'content-type': 'application/json' };

/** Thin typed HTTP client of the MobPilot API on 127.0.0.1:8686. */
export class ApiClient {
  constructor(private readonly baseUrl: string) {}

  private async req(path: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(`${this.baseUrl}/api/v1${path}`, init);
    if (!res.ok) {
      throw new Error(`API ${res.status}: ${(await res.text()).slice(0, 500)}`);
    }
    return res;
  }

  private async json(path: string, init?: RequestInit): Promise<unknown> {
    return (await this.req(path, init)).json();
  }

  private post(path: string, body: unknown): Promise<unknown> {
    return this.json(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
  }

  listDevices(): Promise<unknown> {
    return this.json('/devices');
  }
  getDevice(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}`);
  }
  startBridge(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'POST' });
  }
  stopBridge(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/bridge`, { method: 'DELETE' });
  }
  async screenshot(id: string): Promise<Buffer> {
    const res = await this.req(`/devices/${encodeURIComponent(id)}/screenshot`);
    return Buffer.from(await res.arrayBuffer());
  }
  listApps(id: string): Promise<unknown> {
    return this.json(`/devices/${encodeURIComponent(id)}/apps`);
  }
  installApp(id: string, apkPath: string): Promise<unknown> {
    return this.post(`/devices/${encodeURIComponent(id)}/apps`, { apkPath });
  }
  uninstallApp(id: string, pkg: string): Promise<unknown> {
    return this.json(
      `/devices/${encodeURIComponent(id)}/apps/${encodeURIComponent(pkg)}`,
      { method: 'DELETE' },
    );
  }
  executeDsl(deviceId: string, script: unknown): Promise<unknown> {
    return this.post('/dsl/execute', { deviceId, script });
  }
  visualDiff(
    deviceId: string,
    reference: { kind: 'figma'; fileKey: string; nodeId: string } | { kind: 'base64'; data: string },
  ): Promise<unknown> {
    return this.post('/visual-diff', { deviceId, reference });
  }
  // ─── Script tab (Maestro YAML / Playwright JS) ──────────────────────────
  writeScript(
    projectId: string,
    sessionId: string,
    content: string,
    language: 'yaml' | 'javascript',
  ): Promise<unknown> {
    return this.post(
      `/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}`,
      { content, language },
    );
  }
  runScript(
    projectId: string,
    sessionId: string,
    args: { platform: 'Mob' | 'Web'; deviceId?: string; startUrl?: string },
  ): Promise<unknown> {
    return this.post(
      `/scripts/${encodeURIComponent(projectId)}/${encodeURIComponent(sessionId)}/run`,
      args,
    );
  }
  listProjects(): Promise<unknown> {
    return this.json('/projects');
  }
  runTest(projectId: string, name: string, deviceId: string): Promise<unknown> {
    return this.post(
      `/projects/${encodeURIComponent(projectId)}/tests/${encodeURIComponent(name)}/run`,
      { deviceId },
    );
  }
  listEmulators(): Promise<unknown> {
    return this.json('/emulators');
  }
  startEmulator(name: string): Promise<unknown> {
    return this.post('/emulators', { name });
  }
}
