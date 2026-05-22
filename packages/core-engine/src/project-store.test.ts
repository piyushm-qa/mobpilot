import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectStore } from './project-store';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mobpilot-test-'));
  await mkdir(join(root, 'checkout'), { recursive: true });
  await writeFile(join(root, 'checkout', 'login.mob'), '{"version":1,"name":"login","steps":[]}');
  await writeFile(join(root, 'checkout', 'notes.txt'), 'ignore me');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('ProjectStore', () => {
  it('lists project directories and their .mob test names', async () => {
    const store = new ProjectStore(root);
    const projects = await store.listProjects();
    expect(projects).toEqual([{ id: 'checkout', name: 'checkout', tests: ['login'] }]);
  });

  it('returns an empty list when the root does not exist', async () => {
    const store = new ProjectStore(join(root, 'does-not-exist'));
    expect(await store.listProjects()).toEqual([]);
  });

  it('reads and JSON-parses a .mob file', async () => {
    const store = new ProjectStore(root);
    const script = await store.readScript('checkout', 'login');
    expect(script).toEqual({ version: 1, name: 'login', steps: [] });
  });

  it('rejects path-traversal in the project id or test name', async () => {
    const store = new ProjectStore(root);
    await expect(store.readScript('../etc', 'login')).rejects.toThrow('invalid');
    await expect(store.readScript('checkout', '../../secret')).rejects.toThrow('invalid');
  });

  it('rejects a bare "." segment that would bypass the project subdir', async () => {
    const store = new ProjectStore(root);
    await expect(store.readScript('.', 'login')).rejects.toThrow('invalid');
    await expect(store.readScript('checkout', '.')).rejects.toThrow('invalid');
  });
});
