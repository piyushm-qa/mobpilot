import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DeviceEngine, AdbClient } from '@mobpilot/core-engine';
import { fakeRunner, argsInclude } from '@mobpilot/core-engine/src/adb/test-utils';
import { createServer } from './server';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-proj-'));
  await mkdir(join(root, 'smoke'), { recursive: true });
  await writeFile(
    join(root, 'smoke', 'launch.mob'),
    JSON.stringify({
      version: 1,
      name: 'launch',
      steps: [{ action: 'delay', ms: 1 }],
    }),
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function serverWithProjects() {
  // The engine never reaches adb for a delay-only script, but a runner is required.
  const engine = new DeviceEngine(
    new AdbClient(fakeRunner([{ match: argsInclude('devices'), out: '' }])),
  );
  return createServer(engine, { projectsRoot: root });
}

describe('project test runs', () => {
  it('lists the project and its tests', async () => {
    const app = await serverWithProjects();
    const res = await app.inject({ method: 'GET', url: '/api/v1/projects' });
    expect(res.json()).toEqual([{ id: 'smoke', name: 'smoke', tests: ['launch'] }]);
    await app.close();
  });

  it('runs a stored .mob test by project and name', async () => {
    const app = await serverWithProjects();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/smoke/tests/launch/run',
      payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().name).toBe('launch');
    expect(res.json().status).toBe('passed');
    await app.close();
  });

  it('returns 400 for a path-traversal project id', async () => {
    const app = await serverWithProjects();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/..%2Fetc/tests/launch/run',
      payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('returns 404 for a project test that does not exist', async () => {
    const app = await serverWithProjects();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/projects/smoke/tests/missing/run',
      payload: { deviceId: 'EMU1' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });
});
